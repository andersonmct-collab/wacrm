import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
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

/**
 * Download the newest customer photos / PDFs (up to MAX_FILES) into
 * base64 on the messages, in place. Older references are discarded so
 * only recent files are sent to the model.
 */
export async function hydrateAttachments(
  db: SupabaseClient,
  accountId: string,
  messages: ChatMessage[],
): Promise<void> {
  let budget = MAX_FILES
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (!m.attachments?.length) continue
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
