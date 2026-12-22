import { supabaseAdmin } from './admin-client'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { loadOptedOutContactIds } from '@/lib/contacts/automation-opt-out'

// ============================================================
// PontuAll: retomada de clientes parados (fora da janela de 24h).
//
// Depois de 24h sem o cliente escrever, o WhatsApp só deixa mandar
// modelo aprovado. Duas retomadas, com modelos de marketing:
//
//   7 dias  sem resposta → REENGAGE_7D_TEMPLATE  (padrão retomada_7_dias)
//   30 dias sem resposta → REENGAGE_30D_TEMPLATE (padrão retomada_30_dias),
//                          só se a de 7 dias foi enviada e ninguém
//                          escreveu depois dela.
//
// Sem mudança de banco: o estágio sai das mensagens (template_name das
// mensagens enviadas depois da última mensagem do cliente).
//
// Nunca mexe em conversa que um humano assumiu (agente atribuído ou IA
// pausada), conversa fechada, ou cliente que disse que não tem interesse.
// Só envia de segunda a sábado, das 9h às 19h (horário de Brasília).
// ============================================================

const DAY = 24 * 60 * 60 * 1000
const MAX_PER_RUN = 20

export const REENGAGE_7D_TEMPLATE =
  process.env.REENGAGE_7D_TEMPLATE || 'retomada_7_dias'
export const REENGAGE_30D_TEMPLATE =
  process.env.REENGAGE_30D_TEMPLATE || 'retomada_30_dias'
const LANGUAGE = 'pt_BR'

/** Cliente pediu para parar / não tem interesse / já resolveu. */
const OPT_OUT_RE =
  /\b(agora n[aã]o|sem interesse|n[aã]o tenho (mais )?interesse|n[aã]o quero|parar|pare( de)?|sair|descadastr|n[aã]o me (mande|chame)|j[aá] (fiz|instalei|fechei|tenho))\b/i

export interface ReengageMsg {
  sender_type: 'customer' | 'agent' | 'bot'
  content_text: string | null
  template_name: string | null
  created_at: string
}

/**
 * Decide qual modelo (se algum) mandar agora. `msgs` em ordem do mais
 * novo para o mais antigo. Exportado para teste.
 */
export function pickReengageStage(
  msgs: ReengageMsg[],
  now: number,
): '7d' | '30d' | null {
  if (msgs.length === 0) return null
  const lastCustomerIdx = msgs.findIndex((m) => m.sender_type === 'customer')
  if (lastCustomerIdx < 0) return null // cliente nunca escreveu
  const lastCustomer = msgs[lastCustomerIdx]
  if (OPT_OUT_RE.test(lastCustomer.content_text ?? '')) return null

  const customerAge = now - new Date(lastCustomer.created_at).getTime()
  const lastAny = now - new Date(msgs[0].created_at).getTime()
  const after = msgs.slice(0, lastCustomerIdx) // enviadas depois do cliente

  const sent30 = after.some((m) => m.template_name === REENGAGE_30D_TEMPLATE)
  if (sent30) return null
  const idx7 = after.findIndex((m) => m.template_name === REENGAGE_7D_TEMPLATE)

  if (idx7 < 0) {
    // Estágio 1: 7 a 14 dias sem o cliente, e nada nosso nos últimos 7 dias.
    if (customerAge >= 7 * DAY && customerAge < 14 * DAY && lastAny >= 7 * DAY) {
      return '7d'
    }
    return null
  }

  // Estágio 2: a de 7 dias foi a última coisa enviada e já tem 23+ dias
  // (≈ 30 dias desde o cliente), sem passar de 45 dias.
  if (idx7 !== 0) return null // alguém escreveu depois da retomada
  const sevenAge = now - new Date(after[0].created_at).getTime()
  if (sevenAge >= 23 * DAY && customerAge < 45 * DAY) return '30d'
  return null
}

/** Segunda a sábado, 9h às 19h em America/Sao_Paulo. */
export function isSendingHours(now: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'short',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(now)
  const wd = parts.find((p) => p.type === 'weekday')?.value
  const hour = Number(parts.find((p) => p.type === 'hour')?.value)
  if (wd === 'Sun') return false
  return hour >= 9 && hour < 19
}

export async function runReengagement(now: Date = new Date()): Promise<{
  checked: number
  sent: number
  skipped?: string
}> {
  if (process.env.REENGAGE_ENABLED === 'false') {
    return { checked: 0, sent: 0, skipped: 'disabled' }
  }
  if (!isSendingHours(now)) return { checked: 0, sent: 0, skipped: 'hours' }

  const db = supabaseAdmin()
  let checked = 0
  let sent = 0

  const { data: accounts } = await db
    .from('ai_configs')
    .select('account_id')
    .eq('is_active', true)
    .eq('auto_reply_enabled', true)

  for (const acc of (accounts ?? []) as { account_id: string }[]) {
    const accountId = acc.account_id
    try {
      const { data: wa } = await db
        .from('whatsapp_config')
        .select('user_id')
        .eq('account_id', accountId)
        .maybeSingle()
      const ownerId = (wa as { user_id?: string } | null)?.user_id
      if (!ownerId) continue

      const { data: convs } = await db
        .from('conversations')
        .select('id, contact_id')
        .eq('account_id', accountId)
        .neq('status', 'closed')
        .eq('ai_autoreply_disabled', false)
        .gte('last_message_at', new Date(now.getTime() - 45 * DAY).toISOString())
        .lte('last_message_at', new Date(now.getTime() - 7 * DAY).toISOString())
        .order('last_message_at', { ascending: true })
        .limit(200)

      // PontuAll: contatos fora das automações não recebem retomada.
      const optedOut = await loadOptedOutContactIds(db, accountId)

      for (const conv of (convs ?? []) as { id: string; contact_id: string }[]) {
        if (sent >= MAX_PER_RUN) break
        if (optedOut.has(conv.contact_id)) continue
        checked++
        const { data: recent } = await db
          .from('messages')
          .select('sender_type, content_text, template_name, created_at')
          .eq('conversation_id', conv.id)
          .order('created_at', { ascending: false })
          .limit(30)
        const stage = pickReengageStage((recent ?? []) as ReengageMsg[], now.getTime())
        if (!stage) continue

        const templateName =
          stage === '7d' ? REENGAGE_7D_TEMPLATE : REENGAGE_30D_TEMPLATE
        try {
          const { whatsapp_message_id } = await engineSendTemplate({
            accountId,
            userId: ownerId,
            conversationId: conv.id,
            contactId: conv.contact_id,
            templateName,
            language: LANGUAGE,
          })
          // Marca como automática (não é humano atendendo) e libera a IA
          // para responder de novo quando o cliente voltar.
          await db
            .from('messages')
            .update({ ai_generated: true })
            .eq('conversation_id', conv.id)
            .eq('message_id', whatsapp_message_id)
          await db
            .from('conversations')
            .update({ ai_reply_count: 0 })
            .eq('id', conv.id)
          sent++
        } catch (err) {
          console.error('[reengage] envio falhou:', conv.id, templateName, err)
        }
      }
    } catch (err) {
      console.error('[reengage] conta falhou:', accountId, err)
    }
  }
  return { checked, sent }
}
