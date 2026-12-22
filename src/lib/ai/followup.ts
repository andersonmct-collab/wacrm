import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { buildSystemPrompt } from './defaults'
import { generateReply } from './generate'
import { logAiUsage } from './usage'
import { engineSendText } from '@/lib/flows/meta-send'
import { loadOptedOutContactIds } from '@/lib/contacts/automation-opt-out'

// ============================================================
// PontuAll: AI follow-ups ("e aí, o que achou do orçamento?").
//
// Run on a schedule (see /api/ai/followups). For every open
// conversation where the bot spoke last and the customer went quiet,
// send up to four short follow-ups, always inside WhatsApp's 24h
// customer-service window (free-form messages are not allowed after
// it; that would need an approved template).
//
//   follow-up 1: AI_FOLLOWUP_1_HOURS after the bot's last message (default 1)
//   follow-up 2: AI_FOLLOWUP_2_HOURS after follow-up 1 (default 3)
//   follow-up 3: AI_FOLLOWUP_3_HOURS after follow-up 2 (default 10, i.e. next morning)
//   follow-up 4: AI_FOLLOWUP_4_HOURS after follow-up 3 (default 4), if still inside 24h
//
// No schema change: the stage is derived from the messages after the
// customer's last one. The "reply" can come from the bot OR from a
// person on the team (e.g. Anderson pasting a quote by hand). An
// assigned agent is just the person responsible; only a paused bot
// (ai_autoreply_disabled) leaves the conversation alone. Follow-ups only go out between 8h and 20h
// (America/Sao_Paulo); one that falls due at night waits for 8h. The model may answer [[SKIP]] when there is
// nothing pending (the customer closed the conversation politely).
// ============================================================

const SKIP = '[[SKIP]]'
const WINDOW_MS = 23.5 * 60 * 60 * 1000
const MAX_CONVERSATIONS = 50

function hours(envName: string, fallback: number): number {
  const raw = Number(process.env[envName])
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

type Stage = 1 | 2 | 3 | 4
const LAST_STAGE: Stage = 4

const STYLE =
  'Escreva como uma pessoa no WhatsApp: UMA mensagem curta (1 a 3 linhas), leve e simpática, com no máximo um emoji por linha. ' +
  'Sem lista, sem rodapé, sem asterisco de aviso, sem "Passando pra..." e sem pedir pra responder número de faixa. Não pressione. '

const STAGE_INSTRUCTIONS: Record<Stage, string> = {
  1:
    'ACOMPANHAMENTO 1: o cliente não respondeu à sua última mensagem. ' + STYLE +
    'Só confira se ele conseguiu ver e se ficou alguma dúvida (ex.: "E aí, conseguiu dar uma olhada? 😊 Ficou alguma dúvida?"). ' +
    'Não repita o orçamento nem o pedido da conta.',
  2:
    'ACOMPANHAMENTO 2: o cliente ainda não respondeu. ' + STYLE +
    'Ofereça algo novo. Se ainda não houve estimativa (ele não disse o valor da conta), dê o exemplo mais comum da região, em 2 ou 3 linhas: ' +
    '"Só pra tu ter uma ideia: pra uma conta de uns R$ 500, o sistema fica em *R$ 13.390* ☀️, ou 60x a partir de R$ 340 💳, conforme a aprovação do banco. Tua conta é parecida?" ' +
    'Se você já mandou uma estimativa, pergunte se os valores fizeram sentido pra ele, sem repetir o orçamento inteiro.',
  3:
    'ACOMPANHAMENTO 3: o cliente ainda não respondeu. ' + STYLE +
    'Ofereça contato humano: o nosso especialista pode ligar rapidinho e tirar as dúvidas, sem compromisso; pergunte qual o melhor horário. ' +
    'Não use [[HANDOFF]] nesta mensagem.',
  4:
    'ACOMPANHAMENTO 4 (último): o cliente ainda não respondeu. ' + STYLE +
    'Despedida leve, sem cobrança: diga que deixa o orçamento guardado e que é só chamar quando quiser retomar ' +
    '(ex.: "Vou deixar teu orçamento guardado aqui 😉 Quando quiser retomar, é só me chamar!"). Não faça pergunta.',
}

const SKIP_RULE =
  `Se a conversa já terminou naturalmente (o cliente agradeceu e encerrou, disse que não tem interesse, ou não há nada pendente), ` +
  `responda exatamente ${SKIP} e nada mais.`

export interface Msg {
  id: string
  sender_type: 'customer' | 'agent' | 'bot'
  ai_generated: boolean | null
  created_at: string
}

/** PontuAll: acompanhamento só entre 8h e 20h (horário de Brasília). */
function brasiliaHour(now: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(now),
  )
}

export function isFollowUpHours(now: Date): boolean {
  const hour = brasiliaHour(now)
  return hour >= 8 && hour < 20
}

/** Saudação certa pra hora de Brasília (o modelo não sabe que horas são). */
export function greetingHint(now: Date): string {
  const hour = brasiliaHour(now)
  const g = hour < 12 ? 'bom dia' : hour < 18 ? 'boa tarde' : 'boa noite'
  return `Agora são ${hour}h em Brasília: se for cumprimentar, use "${g}".`
}

// A follow-up is an AI message sent at least this long after the message
// before it. The bot's immediate reply (and kit images) come within
// seconds of the customer, and a person's manual reply is not AI.
const FOLLOWUP_GAP_MS = 60 * 60 * 1000

/**
 * Given the messages after the customer's last one (newest first),
 * returns which follow-up is next: 1 to 4, or null (none left / nothing
 * to follow up).
 */
export function nextFollowUpStage(after: Msg[], customerAt: number): Stage | null {
  if (after.length === 0) return null
  const chrono = [...after].reverse()
  let followUps = 0
  let prevAt = customerAt
  for (const m of chrono) {
    const at = new Date(m.created_at).getTime()
    if (m.sender_type === 'bot' && m.ai_generated && at - prevAt >= FOLLOWUP_GAP_MS) followUps++
    prevAt = at
  }
  if (followUps >= LAST_STAGE) return null
  return (followUps + 1) as Stage
}

export async function runAiFollowUps(now: Date = new Date()): Promise<{
  checked: number
  sent: number
}> {
  if (!isFollowUpHours(now)) return { checked: 0, sent: 0 }
  const db = supabaseAdmin()
  const due: Record<Stage, number> = {
    1: hours('AI_FOLLOWUP_1_HOURS', 1) * 3_600_000,
    2: hours('AI_FOLLOWUP_2_HOURS', 3) * 3_600_000,
    3: hours('AI_FOLLOWUP_3_HOURS', 10) * 3_600_000,
    4: hours('AI_FOLLOWUP_4_HOURS', 4) * 3_600_000,
  }
  const minDue = Math.min(...Object.values(due))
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
      const config = await loadAiConfig(db, accountId)
      if (!config || !config.autoReplyEnabled) continue

      const { data: wa } = await db
        .from('whatsapp_config')
        .select('user_id')
        .eq('account_id', accountId)
        .maybeSingle()
      const ownerId = (wa as { user_id?: string } | null)?.user_id
      if (!ownerId) continue

      const since = new Date(now.getTime() - WINDOW_MS).toISOString()
      const until = new Date(now.getTime() - minDue).toISOString()
      const { data: convs } = await db
        .from('conversations')
        .select('id, contact_id, assigned_agent_id, ai_autoreply_disabled, status')
        .eq('account_id', accountId)
        .neq('status', 'closed')
        .eq('ai_autoreply_disabled', false)
        .gte('last_message_at', since)
        .lte('last_message_at', until)
        .order('last_message_at', { ascending: true })
        .limit(MAX_CONVERSATIONS)

      // PontuAll: contatos fora das automações não recebem acompanhamento.
      const optedOut = await loadOptedOutContactIds(db, accountId)

      for (const conv of (convs ?? []) as {
        id: string
        contact_id: string
      }[]) {
        if (optedOut.has(conv.contact_id)) continue
        checked++
        const { data: recent } = await db
          .from('messages')
          .select('id, sender_type, ai_generated, created_at')
          .eq('conversation_id', conv.id)
          .order('created_at', { ascending: false })
          .limit(10)
        const msgs = (recent ?? []) as Msg[]
        const lastCustomer = msgs.findIndex((m) => m.sender_type === 'customer')
        if (lastCustomer <= 0) continue // customer spoke last, or no customer message
        const after = msgs.slice(0, lastCustomer)
        const customerAt = new Date(msgs[lastCustomer].created_at).getTime()
        if (now.getTime() - customerAt > WINDOW_MS) continue // outside 24h window

        // The reply may be the bot's or a person's (not assigned, bot
        // not paused — filtered above): either way, follow up.
        const stage = nextFollowUpStage(after, customerAt)
        if (stage === null) continue
        const lastOutboundAt = new Date(after[0].created_at).getTime()
        if (now.getTime() - lastOutboundAt < due[stage]) continue

        const messages = await buildConversationContext(db, conv.id)
        if (messages.length === 0) continue
        const systemPrompt = buildSystemPrompt({
          userPrompt: `${config.systemPrompt ?? ''}\n\n${STAGE_INSTRUCTIONS[stage]}\n${greetingHint(now)}\n${SKIP_RULE}`,
          mode: 'draft',
        })
        const { text, usage } = await generateReply({
          config,
          systemPrompt,
          messages: [
            ...messages,
            { role: 'user', content: '(o cliente ainda não respondeu)' },
          ],
        })
        void logAiUsage(db, {
          accountId,
          conversationId: conv.id,
          mode: 'auto_reply',
          provider: config.provider,
          model: config.model,
          usage,
        })
        if (!text || text.includes(SKIP)) continue

        // Re-check right before sending: did anything arrive meanwhile?
        const { data: newest } = await db
          .from('messages')
          .select('id')
          .eq('conversation_id', conv.id)
          .order('created_at', { ascending: false })
          .limit(1)
        if ((newest?.[0] as { id?: string } | undefined)?.id !== msgs[0].id) continue

        await engineSendText({
          accountId,
          userId: ownerId,
          conversationId: conv.id,
          contactId: conv.contact_id,
          text,
          aiGenerated: true,
        })
        sent++
      }
    } catch (err) {
      console.error('[ai follow-up] account failed:', accountId, err)
    }
  }
  return { checked, sent }
}
