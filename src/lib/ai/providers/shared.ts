import { AiError, type AiAttachment, type AiUsage, type ChatMessage } from '../types'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

// ============================================================
// Bits shared by the OpenAI + Anthropic adapters.
// ============================================================

export interface ProviderArgs {
  apiKey: string
  model: string
  systemPrompt: string
  messages: ChatMessage[]
  timeoutMs: number
  /** Custom OpenAI-compatible base URL; omitted for native providers. */
  baseUrl?: string | null
}

/**
 * Coerce a provider's usage block into our normalized `AiUsage`, tolerant
 * of missing/partial fields (providers differ and older API versions may
 * omit counts). Returns null when there's nothing usable, so logging can
 * distinguish "no usage reported" from "zero tokens". `total` falls back
 * to prompt + completion when the provider doesn't send it (Anthropic).
 */
export function normalizeUsage(raw: {
  prompt?: unknown
  completion?: unknown
  total?: unknown
}): AiUsage | null {
  const num = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0
  const promptTokens = num(raw.prompt)
  const completionTokens = num(raw.completion)
  const total = num(raw.total)
  const totalTokens = total > 0 ? total : promptTokens + completionTokens
  if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) {
    return null
  }
  return { promptTokens, completionTokens, totalTokens }
}

/** Map a fetch rejection (timeout / DNS / offline) to a typed AiError. */
export function toNetworkError(err: unknown): AiError {
  if (err instanceof DOMException && err.name === 'TimeoutError') {
    return new AiError(t('ai.timeout'), {
      code: 'timeout',
      status: 504,
    })
  }
  const msg = err instanceof Error ? err.message : String(err)
  return new AiError(t('ai.unreachable', { message: msg }), {
    code: 'network_error',
    status: 502,
  })
}

/** Build a typed AiError from a non-2xx provider response, pulling the
 *  provider's own error message out of the JSON body when present. */
export async function providerHttpError(
  provider: string,
  res: Response,
): Promise<AiError> {
  let detail = ''
  try {
    const body = (await res.json()) as { error?: { message?: string } | string }
    detail =
      typeof body?.error === 'string'
        ? body.error
        : (body?.error?.message ?? '')
  } catch {
    // Non-JSON error body — fall back to the status line.
  }

  const { status } = res
  const code =
    status === 401 || status === 403
      ? 'invalid_key'
      : status === 429
        ? 'rate_limited'
        : 'provider_error'
  const base =
    code === 'invalid_key'
      ? t('ai.invalidKey', { provider })
      : code === 'rate_limited'
        ? t('ai.rateLimited', { provider })
        : t('ai.apiError', { provider, status: String(status) })

  return new AiError(detail ? `${base}: ${detail}` : base, {
    code,
    // Surface an auth failure as 401 so the settings "Test key" button
    // can show "invalid key"; everything else is an upstream 502.
    status: code === 'invalid_key' ? 401 : 502,
  })
}

/**
 * Collapse consecutive same-role turns into one (joined with blank
 * lines). Anthropic requires strictly alternating roles; merging is
 * also harmless for OpenAI and keeps the transcript compact.
 */
export function mergeConsecutive(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const m of messages) {
    const last = out[out.length - 1]
    const files = readyAttachments(m)
    if (last && last.role === m.role) {
      last.content = `${last.content}\n\n${m.content}`
      if (files.length) last.attachments = [...(last.attachments ?? []), ...files]
    } else {
      out.push({
        role: m.role,
        content: m.content,
        ...(files.length ? { attachments: files } : {}),
      })
    }
  }
  return out
}

/** Attachments that were downloaded and can be sent to a provider. */
export function readyAttachments(m: ChatMessage): AiAttachment[] {
  return (m.attachments ?? []).filter((a) => !!a.data && !!a.mimeType)
}

/**
 * OpenAI-style message (also used by OpenAI-compatible providers such
 * as Gemini): plain string content, or a parts array when the turn
 * carries images / PDFs (sent as base64 data URIs).
 */
export function toOpenAiMessage(m: ChatMessage): {
  role: 'user' | 'assistant'
  content: string | Record<string, unknown>[]
} {
  const files = readyAttachments(m)
  if (!files.length || m.role !== 'user') return { role: m.role, content: m.content }
  return {
    role: m.role,
    content: [
      { type: 'text', text: m.content },
      ...files.map((f) =>
        // PontuAll: PDF vai como "file" (formato da OpenAI, aceito pelo
        // OpenRouter/Claude). Mandado como image_url, o OpenRouter recusa
        // e a IA respondia "o arquivo não abriu".
        f.mimeType === 'application/pdf'
          ? {
              type: 'file',
              file: {
                filename: 'documento.pdf',
                file_data: `data:application/pdf;base64,${f.data}`,
              },
            }
          : {
              type: 'image_url',
              image_url: { url: `data:${f.mimeType};base64,${f.data}` },
            },
      ),
    ],
  }
}
