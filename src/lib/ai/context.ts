import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'

interface DbMessage {
  id?: string
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: string
  content_text: string | null
  media_url?: string | null
  media_type?: string | null
}

// PontuAll: media the customer sends (a photo of the power bill, a PDF,
// a voice note) is shown to the model as a short placeholder so the bot
// can acknowledge it instead of ignoring it.
const MEDIA_LABELS: Record<string, string> = {
  image: '[O cliente enviou uma imagem]',
  document: '[O cliente enviou um documento/PDF]',
  audio: '[O cliente enviou um áudio]',
  video: '[O cliente enviou um vídeo]',
}

function toText(m: DbMessage): string {
  const text = (m.content_text ?? '').trim()
  const label = MEDIA_LABELS[m.content_type]
  if (!label) return text
  if (m.content_type === 'audio' && text) {
    return `${label} (transcrição): ${text.replace(/^🎤\s*/, '')}`
  }
  return text ? `${label} ${text}` : label
}

/**
 * Fetch the last N text messages of a conversation and map them to the
 * provider-neutral chat shape. Customer messages become `user`; agent
 * and bot messages become `assistant`. Non-text messages (media,
 * templates, interactive) are excluded — they carry no text to model.
 *
 * Ordered oldest-first (chronological) so the transcript reads
 * naturally and the most recent customer message lands last.
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from('messages')
    .select('id, sender_type, content_type, content_text, media_url, media_type')
    .eq('conversation_id', conversationId)
    // PontuAll: modelos (retomada) e respostas de botão entram no histórico
    // para a IA saber o que foi mandado e o que o cliente tocou.
    .in('content_type', ['text', 'image', 'document', 'audio', 'video', 'template', 'interactive'])
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error

  const rows = ((data ?? []) as DbMessage[]).reverse()
  return rows
    .map((m) => ({ m, text: toText(m) }))
    .filter(({ text }) => text.length > 0)
    .map(({ m, text }): ChatMessage => {
      const msg: ChatMessage = {
        role: m.sender_type === 'customer' ? 'user' : 'assistant',
        content: text,
      }
      // Reference the customer's photo / PDF so the reply path can
      // download it and let the model actually read it.
      if (
        m.sender_type === 'customer' &&
        m.media_url &&
        (m.content_type === 'image' || m.content_type === 'document')
      ) {
        msg.attachments = [
          { mimeType: (m.media_type ?? '').split(';')[0].trim(), url: m.media_url },
        ]
      }
      // Voice notes not transcribed yet (no text): reference them so the
      // reply path can transcribe once and save the text on the message.
      if (
        m.sender_type === 'customer' &&
        m.media_url &&
        m.content_type === 'audio' &&
        !(m.content_text ?? '').trim()
      ) {
        msg.attachments = [
          {
            mimeType: (m.media_type ?? 'audio/ogg').split(';')[0].trim(),
            url: m.media_url,
            messageId: m.id ?? null,
          },
        ]
      }
      return msg
    })
}
