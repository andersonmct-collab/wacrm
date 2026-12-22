import type { SupabaseClient } from '@supabase/supabase-js'

// ------------------------------------------------------------
// PontuAll: contato fora das automações (migration 071).
//
// `contacts.automations_opt_out = true` → nada automático vai para o
// contato: resposta da IA, acompanhamentos, retomadas, fluxos,
// automações e disparos em massa. A equipe continua respondendo à mão
// pela conversa (rota /api/whatsapp/send, que não passa por aqui).
//
// Os envios automáticos passam pelos "engine senders"
// (lib/flows/meta-send.ts e lib/automations/meta-send.ts), que chamam
// `assertContactAcceptsAutomations` como última barreira. Os pontos de
// entrada (webhook, IA, cron de acompanhamento, retomada, automações,
// disparos) também checam antes, para nem começar o trabalho.
// ------------------------------------------------------------

/** Mensagem gravada em logs / destinatários de disparo pulados. */
export const OPT_OUT_REASON = 'Contato fora das automações (pediu para não receber mensagens)'

export class AutomationOptOutError extends Error {
  readonly code = 'contact_opted_out'
  constructor(contactId: string) {
    super(`${OPT_OUT_REASON} [${contactId}]`)
    this.name = 'AutomationOptOutError'
  }
}

export function isAutomationOptOutError(err: unknown): err is AutomationOptOutError {
  return (
    err instanceof AutomationOptOutError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'contact_opted_out')
  )
}

/** Valor da coluna lido de uma linha de contato (ausente = false). */
export function contactOptedOut(
  contact: { automations_opt_out?: boolean | null } | null | undefined,
): boolean {
  return contact?.automations_opt_out === true
}

/**
 * True quando o contato pediu para não receber automações. Em erro de
 * leitura devolve true (falha fechada): melhor pular uma mensagem
 * automática do que mandar para quem pediu para parar.
 */
export async function isContactOptedOut(
  db: SupabaseClient,
  contactId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('contacts')
    .select('automations_opt_out')
    .eq('id', contactId)
    .maybeSingle()
  if (error) {
    console.error('[opt-out] leitura do contato falhou:', error.message)
    return true
  }
  return contactOptedOut(data as { automations_opt_out?: boolean | null } | null)
}

/** Lança AutomationOptOutError se o contato está fora das automações. */
export async function assertContactAcceptsAutomations(
  db: SupabaseClient,
  contactId: string,
): Promise<void> {
  if (await isContactOptedOut(db, contactId)) {
    throw new AutomationOptOutError(contactId)
  }
}

/**
 * Ids dos contatos da conta que estão fora das automações. Usado pelos
 * crons (acompanhamento, retomada) para filtrar em lote.
 */
export async function loadOptedOutContactIds(
  db: SupabaseClient,
  accountId: string,
): Promise<Set<string>> {
  const { data, error } = await db
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('automations_opt_out', true)
  if (error) {
    throw new Error(`[opt-out] falha ao listar contatos fora das automações: ${error.message}`)
  }
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id))
}

/**
 * Telefones (só dígitos) dos contatos fora das automações — para o
 * disparo em massa, que recebe números e não ids.
 */
export async function loadOptedOutPhoneDigits(
  db: SupabaseClient,
  accountId: string,
): Promise<Set<string>> {
  const { data, error } = await db
    .from('contacts')
    .select('phone, phone_normalized')
    .eq('account_id', accountId)
    .eq('automations_opt_out', true)
  if (error) {
    throw new Error(`[opt-out] falha ao listar telefones fora das automações: ${error.message}`)
  }
  const out = new Set<string>()
  for (const row of (data ?? []) as { phone?: string | null; phone_normalized?: string | null }[]) {
    const digits = (row.phone_normalized || row.phone || '').replace(/\D/g, '')
    if (digits) out.add(digits)
  }
  return out
}

/**
 * Um número de disparo bate com algum contato fora das automações?
 * Compara por DDD + 8 últimos dígitos, cobrindo variações com e sem
 * +55 e com e sem o 9 extra do celular.
 */
export function phoneMatchesOptOut(phone: string, optedOut: Set<string>): boolean {
  if (optedOut.size === 0) return false
  const digits = phone.replace(/\D/g, '')
  if (!digits) return false
  if (optedOut.has(digits)) return true
  const key = (d: string) => {
    // Normaliza o número brasileiro para DDD + 8 últimos dígitos, assim
    // "5551999998888", "51999998888" e "5199998888" casam entre si.
    const local = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d
    const ddd = local.slice(0, 2)
    const last8 = local.slice(-8)
    return `${ddd}:${last8}`
  }
  const k = key(digits)
  for (const o of optedOut) {
    if (key(o) === k) return true
  }
  return false
}
