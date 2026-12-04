import {
  AiError,
  type AiConfig,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
} from './types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateOpenAi } from './providers/openai'
import { generateOpenAiCompatible } from './providers/openai-compatible'
import { generateAnthropic } from './providers/anthropic'
import { stripAttachments } from './media'

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
}

/**
 * Generate the next reply from the account's configured provider.
 * Dispatches to the right adapter, then parses the handoff sentinel out
 * of the raw text. Throws `AiError` on any provider/network failure.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages } = args
  const timeoutMs = aiRequestTimeoutMs()
  const providerArgs = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs,
    baseUrl: config.baseUrl,
  }

  const call = (msgs: ChatMessage[]) => {
    const a = { ...providerArgs, messages: msgs }
    switch (config.provider) {
      case 'openai':
        return generateOpenAi(a)
      case 'openai_compatible':
        return generateOpenAiCompatible(a)
      case 'anthropic':
        return generateAnthropic(a)
      default:
        throw new AiError(`Unsupported AI provider: ${config.provider}`, {
          code: 'unsupported_provider',
          status: 400,
        })
    }
  }

  let result: { text: string; usage: AiUsage | null }
  try {
    result = await call(messages)
  } catch (err) {
    // PontuAll: if the model/provider refuses the photo or PDF, answer
    // anyway from the text alone rather than leaving the customer hanging.
    const hasFiles = messages.some((m) => m.attachments?.some((f) => f.data))
    if (!hasFiles || (err instanceof AiError && err.code === 'invalid_key')) throw err
    console.warn('[ai] provider rejected attachments, retrying text-only:', err)
    result = await call(stripAttachments(messages))
  }

  return parseGeneration(result.text, result.usage)
}

/**
 * Split the raw model output into `{ text, handoff, usage }`. The
 * sentinel can appear alone or trailing a partial reply; either way we
 * treat the turn as a handoff and strip the marker from any remaining
 * text. `usage` is passed straight through (null when the provider
 * didn't report it).
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
): GenerateResult {
  const handoff = raw.includes(HANDOFF_SENTINEL)
  const text = raw.split(HANDOFF_SENTINEL).join('').trim()
  return { text, handoff, usage }
}
