import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiConfig, ChatMessage } from './types'

vi.mock('@/lib/flows/meta-send', () => ({ loadAccountMetaCredentials: vi.fn() }))
vi.mock('@/lib/whatsapp/meta-api', () => ({ downloadMedia: vi.fn(), getMediaUrl: vi.fn() }))

import { hydrateAttachments } from './media'

const AUDIO_URL = 'https://proj.supabase.co/storage/v1/object/public/chat-media/a.ogg'
const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions'
const STT_URL = 'https://openrouter.ai/api/v1/audio/transcriptions'
const isStt = (url: string) => url === CHAT_URL || url === STT_URL
const chatText = (content: string) => Response.json({ choices: [{ message: { content } }] })

const config: AiConfig = {
  provider: 'openai_compatible',
  model: 'anthropic/claude-haiku-5.5',
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: 'test-key',
  systemPrompt: null,
  isActive: true,
  autoReplyEnabled: true,
  autoReplyMaxPerConversation: 20,
  handoffAgentId: null,
  embeddingsApiKey: null,
}

const audioTurn = (messageId = 'm1'): ChatMessage => ({
  role: 'user',
  content: '[O cliente enviou um áudio]',
  attachments: [{ mimeType: 'audio/ogg', url: AUDIO_URL, messageId }],
})

let saved: { patch: unknown; id: string }[]
const db = {
  from: () => ({
    update: (patch: unknown) => ({
      eq: (_c: string, id: string) => {
        saved.push({ patch, id })
        return Promise.resolve({ error: null })
      },
    }),
  }),
} as unknown as SupabaseClient

const fetchMock = vi.fn()
/** One response per transcription attempt, in order. */
function transcriptions(...responses: Response[]) {
  fetchMock.mockImplementation(async (url: string) =>
    isStt(url)
      ? responses.shift()!
      : new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/ogg' } }),
  )
}
const sttCalls = () =>
  fetchMock.mock.calls
    .filter(([url]) => isStt(url))
    .map(([url, init]) => ({ url, headers: init.headers, body: JSON.parse(init.body) }))

beforeEach(() => {
  saved = []
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('GEMINI_API_KEY', '')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('hydrateAttachments — voice notes on OpenRouter', () => {
  it('transcribes with the agent key and saves the text on the message', async () => {
    transcriptions(chatText(' Minha conta vem 600 reais '))
    const messages = [audioTurn()]
    const result = await hydrateAttachments(db, 'acc', messages, config)

    expect(messages[0].content).toBe(
      '[O cliente enviou um áudio] (transcrição): Minha conta vem 600 reais',
    )
    expect(saved).toEqual([{ patch: { content_text: '🎤 Minha conta vem 600 reais' }, id: 'm1' }])
    expect(result).toEqual({ unheardAudio: false })
    const [call] = sttCalls()
    expect(call.headers.Authorization).toBe('Bearer test-key')
    expect(call.url).toBe(CHAT_URL)
    expect(call.body.model).toBe('google/gemini-3.1-flash-lite')
    expect(call.body.messages[0].content[1]).toEqual({
      type: 'input_audio',
      input_audio: { data: 'AQID', format: 'ogg' },
    })
  })

  it('falls back to Whisper', async () => {
    transcriptions(new Response('busy', { status: 503 }), Response.json({ text: 'oi' }))
    const result = await hydrateAttachments(db, 'acc', [audioTurn()], config)
    const [, second] = sttCalls()
    expect(second.url).toBe(STT_URL)
    expect(second.body).toEqual({
      model: 'openai/whisper-1',
      input_audio: { data: 'AQID', format: 'ogg' },
      language: 'pt',
    })
    expect(result.unheardAudio).toBe(false)
  })

  it('reports an unanswered voice note nobody could transcribe', async () => {
    transcriptions(new Response('', { status: 500 }), new Response('', { status: 500 }))
    const messages = [audioTurn()]
    expect(await hydrateAttachments(db, 'acc', messages, config)).toEqual({ unheardAudio: true })
    expect(messages[0].attachments).toBeUndefined()
    expect(saved).toEqual([])
  })

  it('does not report an old voice note we already replied to', async () => {
    transcriptions(new Response('', { status: 500 }), new Response('', { status: 500 }))
    const messages: ChatMessage[] = [
      audioTurn(),
      { role: 'assistant', content: 'Respondido.' },
      { role: 'user', content: 'Obrigado' },
    ]
    expect(await hydrateAttachments(db, 'acc', messages, config)).toEqual({ unheardAudio: false })
  })
})
