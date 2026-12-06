import type { SupabaseClient } from '@supabase/supabase-js'
import webpush from 'web-push'

/**
 * PontuAll: notificações push para o app instalável (PWA).
 *
 * As chaves VAPID vêm de VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY se
 * existirem; senão são geradas uma única vez e guardadas na tabela
 * `push_vapid_keys` (só o service role lê). Assim não é preciso
 * configurar nada na Hostinger para o push funcionar.
 *
 * Nada aqui lança erro para quem chama: push é um extra, nunca pode
 * derrubar o webhook nem a IA.
 */

export type PushKind = 'message' | 'handoff' | 'test'

export interface PushPayload {
  kind: PushKind
  title: string
  body: string
  url: string
  tag: string
}

interface VapidKeys {
  publicKey: string
  privateKey: string
}

const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'https://crm.pontuall.com.br'

let cachedKeys: VapidKeys | null = null

export async function getVapidKeys(db: SupabaseClient): Promise<VapidKeys> {
  if (cachedKeys) return cachedKeys
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    cachedKeys = {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    }
    return cachedKeys
  }

  const { data } = await db
    .from('push_vapid_keys')
    .select('public_key, private_key')
    .eq('id', 1)
    .maybeSingle()
  if (data?.public_key && data?.private_key) {
    cachedKeys = { publicKey: data.public_key, privateKey: data.private_key }
    return cachedKeys
  }

  // Primeiro uso: gera e grava. `ignoreDuplicates` + releitura cobre
  // duas instâncias gerando ao mesmo tempo — fica valendo a primeira.
  const fresh = webpush.generateVAPIDKeys()
  await db
    .from('push_vapid_keys')
    .upsert(
      { id: 1, public_key: fresh.publicKey, private_key: fresh.privateKey },
      { onConflict: 'id', ignoreDuplicates: true },
    )
  const { data: stored, error } = await db
    .from('push_vapid_keys')
    .select('public_key, private_key')
    .eq('id', 1)
    .single()
  if (error || !stored) throw new Error(`push_vapid_keys: ${error?.message ?? 'sem chave'}`)
  cachedKeys = { publicKey: stored.public_key, privateKey: stored.private_key }
  return cachedKeys
}

interface SubscriptionRow {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

async function deliver(
  db: SupabaseClient,
  rows: SubscriptionRow[],
  payload: PushPayload,
): Promise<number> {
  if (rows.length === 0) return 0
  const keys = await getVapidKeys(db)
  const body = JSON.stringify(payload)
  let sent = 0
  const gone: string[] = []
  const used: string[] = []

  await Promise.all(
    rows.map(async (row) => {
      try {
        await webpush.sendNotification(
          { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
          body,
          {
            vapidDetails: {
              subject: VAPID_SUBJECT,
              publicKey: keys.publicKey,
              privateKey: keys.privateKey,
            },
            TTL: payload.kind === 'handoff' ? 24 * 3600 : 3600,
            urgency: payload.kind === 'handoff' ? 'high' : 'normal',
            // Mensagens pendentes da mesma conversa (aparelho offline) se
            // substituem; o chamado da IA nunca é substituído.
            topic:
              payload.kind === 'message'
                ? payload.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined
                : undefined,
            timeout: 8000,
          },
        )
        sent++
        used.push(row.id)
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        // 404/410: o aparelho desinstalou o app ou revogou a permissão.
        if (status === 404 || status === 410) gone.push(row.id)
        else console.warn(`[push] falha ao enviar (${status ?? '?'}):`, (err as Error).message)
      }
    }),
  )

  if (gone.length) await db.from('push_subscriptions').delete().in('id', gone)
  if (used.length) {
    await db
      .from('push_subscriptions')
      .update({ last_used_at: new Date().toISOString() })
      .in('id', used)
  }
  return sent
}

/** Envia para todos os aparelhos inscritos da conta. */
export async function sendPushToAccount(
  db: SupabaseClient,
  accountId: string,
  payload: PushPayload,
): Promise<number> {
  try {
    let query = db
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('account_id', accountId)
    // Mensagem comum só vai para quem pediu "todas as mensagens";
    // o chamado da IA vai para todo mundo.
    if (payload.kind === 'message') query = query.eq('notify_all', true)
    const { data, error } = await query
    if (error) {
      console.warn('[push] erro ao ler inscrições:', error.message)
      return 0
    }
    return await deliver(db, (data ?? []) as SubscriptionRow[], payload)
  } catch (err) {
    console.warn('[push] erro inesperado:', err)
    return 0
  }
}

/** Envia só para os aparelhos de um usuário (botão de teste). */
export async function sendPushToUser(
  db: SupabaseClient,
  userId: string,
  payload: PushPayload,
): Promise<number> {
  try {
    const { data } = await db
      .from('push_subscriptions')
      .select('id, endpoint, p256dh, auth')
      .eq('user_id', userId)
    return await deliver(db, (data ?? []) as SubscriptionRow[], payload)
  } catch (err) {
    console.warn('[push] erro inesperado:', err)
    return 0
  }
}

export function clipText(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`
}

const MEDIA_LABELS: Record<string, string> = {
  image: '📷 Foto',
  audio: '🎤 Áudio',
  video: '🎬 Vídeo',
  document: '📄 Documento',
  location: '📍 Localização',
  template: '📋 Modelo',
  interactive: '👆 Resposta de botão',
}

/** Texto curto da mensagem para o corpo da notificação. */
export function previewForMessage(contentType: string, contentText: string | null): string {
  const text = (contentText ?? '').trim()
  const label = MEDIA_LABELS[contentType]
  if (label && contentType !== 'interactive') return text ? `${label}: ${clipText(text, 140)}` : label
  return text ? clipText(text, 180) : label ?? 'Nova mensagem'
}

export function inboxUrl(conversationId: string): string {
  return `/inbox?c=${encodeURIComponent(conversationId)}`
}
