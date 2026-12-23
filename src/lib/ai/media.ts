import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiConfig, ChatMessage } from './types'
import { loadAccountMetaCredentials } from '@/lib/flows/meta-send'
import { downloadMedia, getMediaUrl } from '@/lib/whatsapp/meta-api'

// ============================================================
// PontuAll: let the AI actually READ what the customer sends.
//
// `buildConversationContext` leaves a reference (url + MIME) on customer
// turns that carried a photo or PDF. Before generating an auto-reply we
// download the most recent few into base64 so the provider (Gemini,
// Claude, OpenAI) can see the power bill and pull consumption, value,
// connection type etc. straight from it.
//
// Best effort: anything that fails (too big, unsupported type, Meta or
// storage error) is simply dropped and the turn keeps its text label.
// ============================================================

const SUPPORTED = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
])

const MAX_FILES = 3
const MAX_BYTES = 8 * 1024 * 1024

const ATTACHED_NOTE = ' (arquivo anexado — leia o conteúdo)'
const FAILED_NOTE = ' (não foi possível abrir o arquivo)'

async function fetchBytes(
  db: SupabaseClient,
  accountId: string,
  url: string,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  // Mirrored into Supabase storage: a durable public URL.
  if (/^https?:\/\//i.test(url)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return null
    return {
      buffer: Buffer.from(await res.arrayBuffer()),
      contentType: res.headers.get('content-type') ?? '',
    }
  }
  // Not mirrored: the CRM's own proxy path → fetch from Meta directly.
  const match = url.match(/\/api\/whatsapp\/media\/([^/?#]+)/)
  if (!match) return null
  const { accessToken } = await loadAccountMetaCredentials(db, accountId)
  const info = await getMediaUrl({ mediaId: match[1], accessToken })
  return downloadMedia({ downloadUrl: info.url, accessToken })
}

const MAX_AUDIO_BYTES = 15 * 1024 * 1024
const AUDIO_LABEL = '[O cliente enviou um áudio]'
const TRANSCRIBE_PROMPT =
  'Transcreva fielmente este áudio de WhatsApp em português do Brasil. ' +
  'Responda somente com a transcrição, sem comentários. Se não houver fala, responda: (áudio sem fala)'

const GEMINI_HOST = 'generativelanguage.googleapis.com'

/**
 * Turn a voice note into text. Uses Gemini (the account key when the
 * agent runs on Gemini, or GEMINI_API_KEY) or OpenAI's transcription
 * endpoint when the agent runs on OpenAI. Returns null when no
 * transcription route is available or it fails.
 */
async function transcribeAudio(
  config: AiConfig,
  buffer: Buffer,
  mimeType: string,
): Promise<string | null> {
  const usesGemini = !!config.baseUrl && config.baseUrl.includes(GEMINI_HOST)
  const geminiKey = usesGemini ? config.apiKey : process.env.GEMINI_API_KEY
  if (geminiKey) {
    const model = usesGemini
      ? config.model
      : process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.6-flash'
    const res = await fetch(
      `https://${GEMINI_HOST}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { inline_data: { mime_type: mimeType, data: buffer.toString('base64') } },
                { text: TRANSCRIBE_PROMPT },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(40_000),
      },
    )
    if (!res.ok) {
      console.warn('[ai media] Gemini transcription failed:', res.status, await res.text().catch(() => ''))
      return null
    }
    const data = (await res.json().catch(() => null)) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[]
    } | null
    const text = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim()
    return text || null
  }
  // Conta no OpenRouter (Claude não ouve áudio): transcreve com um modelo do
  // Gemini pela mesma chave. OPENROUTER_TRANSCRIBE_MODEL troca o modelo.
  if (config.baseUrl?.includes('openrouter.ai')) {
    const format = mimeType.includes('mpeg') ? 'mp3' : mimeType.includes('mp4') ? 'm4a' : 'ogg'
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TRANSCRIBE_MODEL || 'google/gemini-3.1-flash-lite',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: TRANSCRIBE_PROMPT },
              { type: 'input_audio', input_audio: { data: buffer.toString('base64'), format } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(40_000),
    })
    if (!res.ok) {
      console.warn('[ai media] OpenRouter transcription failed:', res.status, await res.text().catch(() => ''))
      return null
    }
    const data = (await res.json().catch(() => null)) as {
      choices?: { message?: { content?: string } }[]
    } | null
    return data?.choices?.[0]?.message?.content?.trim() || null
  }
  if (config.provider === 'openai') {
    const form = new FormData()
    const ext = mimeType.includes('mpeg') ? 'mp3' : mimeType.includes('mp4') ? 'm4a' : 'ogg'
    form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), `audio.${ext}`)
    form.append('model', process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1')
    form.append('language', 'pt')
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(40_000),
    })
    if (!res.ok) return null
    const data = (await res.json().catch(() => null)) as { text?: string } | null
    return data?.text?.trim() || null
  }
  return null
}

/**
 * Download the newest customer photos / PDFs (up to MAX_FILES) into
 * base64 on the messages, in place. Older references are discarded so
 * only recent files are sent to the model.
 */
export async function hydrateAttachments(
  db: SupabaseClient,
  accountId: string,
  messages: ChatMessage[],
  config?: AiConfig,
): Promise<void> {
  let budget = MAX_FILES
  let audioBudget = MAX_FILES
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!m.attachments?.length) continue

    // Voice note: transcribe once, save the text on the message (so the
    // inbox shows it and we never pay to transcribe it again).
    const audio = m.attachments[0]
    if (audio.mimeType.startsWith('audio/')) {
      delete m.attachments
      if (!config || audioBudget <= 0 || !audio.url) continue
      audioBudget--
      try {
        const got = await fetchBytes(db, accountId, audio.url)
        if (!got || got.buffer.length > MAX_AUDIO_BYTES) continue
        const mime = (audio.mimeType || got.contentType || 'audio/ogg').split(';')[0].trim()
        const transcript = await transcribeAudio(config, got.buffer, mime)
        if (!transcript) continue
        m.content = `${AUDIO_LABEL} (transcrição): ${transcript}`
        if (audio.messageId) {
          await db
            .from('messages')
            .update({ content_text: `🎤 ${transcript}` })
            .eq('id', audio.messageId)
        }
      } catch (err) {
        console.warn('[ai media] could not transcribe audio (continuing):', err)
      }
      continue
    }
    if (budget <= 0) {
      delete m.attachments
      continue
    }
    const ready = []
    for (const a of m.attachments) {
      if (budget <= 0 || !a.url) continue
      try {
        const got = await fetchBytes(db, accountId, a.url)
        const mime = (a.mimeType || got?.contentType || '').split(';')[0].trim().toLowerCase()
        if (!got || !SUPPORTED.has(mime) || got.buffer.length > MAX_BYTES) continue
        ready.push({ mimeType: mime, data: got.buffer.toString('base64') })
        budget--
      } catch (err) {
        console.warn('[ai media] could not load attachment (continuing):', err)
      }
    }
    if (ready.length) {
      m.attachments = ready
      m.content = `${m.content}${ATTACHED_NOTE}`
    } else {
      delete m.attachments
      m.content = `${m.content}${FAILED_NOTE}`
    }
  }
}

/** Copy of the transcript with every attachment removed (fallback path). */
export function stripAttachments(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content.replace(ATTACHED_NOTE, FAILED_NOTE),
  }))
}
