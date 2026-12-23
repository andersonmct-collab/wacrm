import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * PontuAll: fila durável das mensagens recebidas (migration 073).
 *
 * A Meta considera a mensagem entregue assim que respondemos 200. Se o
 * servidor reiniciar (deploy, falta de memória) ou o banco falhar depois
 * disso, a mensagem do cliente sumiria sem ninguém saber. Por isso o
 * evento é gravado ANTES do 200, apagado quando o processamento termina e
 * reprocessado pelo cron se tiver ficado para trás.
 */

const TABLE = 'webhook_events'
export const MAX_ATTEMPTS = 6
/** Tempo para a primeira tentativa terminar antes de o cron pegar a linha. */
export const REPLAY_AFTER_MS = 5 * 60_000
const BATCH = 20

/** O formato mínimo que a fila precisa enxergar do corpo da Meta. */
interface WebhookBody {
  entry?: { changes?: { value?: unknown }[] }[]
}

export type StoreResult =
  | { kind: 'stored'; id: string }
  /** Nada que valha guardar (só status de entrega) ou tabela ainda não criada. */
  | { kind: 'skipped' }
  /** O banco não respondeu: devolva 5xx para a Meta reenviar. */
  | { kind: 'unavailable' }

export function carriesInboundMessage(body: WebhookBody): boolean {
  return (body.entry ?? []).some((entry) =>
    (entry.changes ?? []).some((change) => {
      const messages = (change.value as { messages?: unknown[] } | undefined)?.messages
      return Array.isArray(messages) && messages.length > 0
    }),
  )
}

/** Tabela inexistente: o código foi publicado antes da migration. */
function isMissingTable(error: { code?: string }): boolean {
  return error.code === '42P01' || error.code === 'PGRST205'
}

export async function storeWebhookEvent(
  db: SupabaseClient,
  body: WebhookBody,
): Promise<StoreResult> {
  if (!carriesInboundMessage(body)) return { kind: 'skipped' }
  try {
    const { data, error } = await db
      .from(TABLE)
      .insert({ payload: body })
      .select('id')
      .single()
    if (error) {
      console.error('[webhook-queue] could not store event:', error.message)
      return isMissingTable(error) ? { kind: 'skipped' } : { kind: 'unavailable' }
    }
    return { kind: 'stored', id: data.id as string }
  } catch (err) {
    console.error('[webhook-queue] could not store event:', err)
    return { kind: 'unavailable' }
  }
}

/** Processa e apaga a linha; em caso de erro deixa para o cron. */
export async function settleWebhookEvent(
  db: SupabaseClient,
  id: string,
  work: () => Promise<void>,
): Promise<boolean> {
  try {
    await work()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[webhook-queue] processing failed, will retry:', id, message)
    const { error } = await db
      .from(TABLE)
      .update({ last_error: message.slice(0, 1000) })
      .eq('id', id)
    if (error) console.error('[webhook-queue] could not record failure:', error.message)
    return false
  }
  const { error } = await db.from(TABLE).delete().eq('id', id)
  // A linha que sobrar é reprocessada; a gravação da mensagem é idempotente.
  if (error) console.error('[webhook-queue] could not clear event:', error.message)
  return true
}

export async function replayWebhookEvents<T extends WebhookBody>(
  db: SupabaseClient,
  process: (body: T) => Promise<void>,
  now: Date = new Date(),
): Promise<{ replayed: number; failed: number; gaveUp: number }> {
  const result = { replayed: 0, failed: 0, gaveUp: 0 }
  const cutoff = new Date(now.getTime() - REPLAY_AFTER_MS).toISOString()
  const { data, error } = await db
    .from(TABLE)
    .select('id, payload, attempts')
    .lt('claimed_at', cutoff)
    .lt('attempts', MAX_ATTEMPTS)
    .order('received_at', { ascending: true })
    .limit(BATCH)
  if (error) throw new Error(`webhook_events: ${error.message}`)

  for (const row of (data ?? []) as { id: string; payload: T; attempts: number }[]) {
    // Trava otimista: duas execuções do cron nunca pegam a mesma linha.
    const attempts = row.attempts + 1
    const { data: claimed, error: claimError } = await db
      .from(TABLE)
      .update({ attempts, claimed_at: now.toISOString() })
      .eq('id', row.id)
      .eq('attempts', row.attempts)
      .select('id')
    if (claimError || !claimed?.length) continue

    if (await settleWebhookEvent(db, row.id, () => process(row.payload))) {
      result.replayed++
    } else if (attempts >= MAX_ATTEMPTS) {
      result.gaveUp++
      console.error('[webhook-queue] giving up on event', row.id)
    } else {
      result.failed++
    }
  }
  return result
}
