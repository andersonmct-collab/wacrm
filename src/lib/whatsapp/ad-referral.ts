import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * PontuAll: o objeto `referral` que a Meta anexa à primeira mensagem de
 * quem chegou por um anúncio Click-to-WhatsApp (ou por um post).
 *
 * `ctwa_clid` é o código do clique — é ele que a API de Conversões
 * exige para atribuir um evento (orçamento, venda) ao anúncio. Vem
 * omitido quando o anúncio foi visto no Status do WhatsApp.
 */
export interface WhatsAppReferral {
  source_url?: string
  source_id?: string
  source_type?: string
  headline?: string
  body?: string
  media_type?: string
  image_url?: string
  video_url?: string
  thumbnail_url?: string
  ctwa_clid?: string
  welcome_message?: { text?: string }
}

const clip = (v: unknown, max = 2000): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null

/** Monta a linha de `ad_referrals` (migration 062). Puro — testável. */
export function buildAdReferralRow(args: {
  accountId: string
  conversationId: string
  contactId: string | null
  waMessageId: string
  referral: WhatsAppReferral
}) {
  const r = args.referral
  return {
    account_id: args.accountId,
    conversation_id: args.conversationId,
    contact_id: args.contactId,
    wa_message_id: args.waMessageId,
    ctwa_clid: clip(r.ctwa_clid, 1000),
    source_id: clip(r.source_id, 200),
    source_type: clip(r.source_type, 50),
    source_url: clip(r.source_url, 2000),
    headline: clip(r.headline, 500),
    body: clip(r.body, 4000),
    media_type: clip(r.media_type, 50),
    raw: r as Record<string, unknown>,
  }
}

/**
 * Grava de qual anúncio veio a mensagem e atualiza o atalho na conversa.
 * Nunca lança: uma falha aqui não pode derrubar o recebimento da mensagem.
 */
export async function recordAdReferral(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    contactId: string | null
    waMessageId: string
    referral: WhatsAppReferral
    receivedAt: string
  }
): Promise<void> {
  try {
    const row = buildAdReferralRow(args)
    const { error } = await db
      .from('ad_referrals')
      .upsert(row, { onConflict: 'account_id,wa_message_id', ignoreDuplicates: true })
    if (error) {
      console.error('[webhook] ad referral insert failed:', error.message)
      return
    }
    const { error: convError } = await db
      .from('conversations')
      .update({
        last_ad_source_id: row.source_id,
        last_ad_headline: row.headline,
        last_ad_at: args.receivedAt,
      })
      .eq('id', args.conversationId)
    if (convError) {
      console.error('[webhook] ad referral conversation update failed:', convError.message)
    }
  } catch (e) {
    console.error('[webhook] ad referral error:', e instanceof Error ? e.message : e)
  }
}
