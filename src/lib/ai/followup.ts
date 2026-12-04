import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { buildSystemPrompt } from './defaults'
import { generateReply } from './generate'
import { logAiUsage } from './usage'
import { engineSendText } from '@/lib/flows/meta-send'

// ============================================================
// PontuAll: AI follow-ups ("e aí, o que achou do orçamento?").
//
// Run on a schedule (see /api/ai/followups). For every open
// conversation where the bot spoke last and the customer went quiet,
// send up to two short follow-ups, always inside WhatsApp's 24h
// customer-service window (free-form messages are not allowed after
// it; that would need an approved template).
//
//   follow-up 1: AI_FOLLOWUP_1_HOURS after the bot's last message (default 3)
//   follow-up 2: AI_FOLLOWUP_2_HOURS after follow-up 1 (default 17)
//
// No schema change: the stage is derived from how many bot messages
// sit after the customer's last message. Conversations a human owns
// (assigned agent, bot paused, or an agent message after the customer)
// are never touched. The model may answer [[SKIP]] when there is
// nothing pending (the customer closed the conversation politely).
// ============================================================

const SKIP = '[[SKIP]]'
const WINDOW_MS = 23.5 * 60 * 60 * 1000
const MAX_CONVERSATIONS = 50

function hours(envName: string, fallback: number): number {
  const raw = Number(process.env[envName])
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

const STAGE_INSTRUCTIONS: Record<number, string> = {
  1:
    'ACOMPANHAMENTO 1: o cliente não respondeu à sua última mensagem. Escreva UMA mensagem curta (1 a 3 linhas), leve e simpática, ' +
    'retomando o assunto da conversa: se você mandou uma estimativa, pergunte o que achou e se os valores fazem sentido pra ele; ' +
    'se você tinha feito uma pergunta, retome de forma natural. Pergunte se ficou alguma dúvida. Não repita o orçamento inteiro e não pressione.',
  2:
    'ACOMPANHAMENTO 2 (último): o cliente ainda não respondeu. Escreva UMA mensagem curta (2 a 3 linhas) que instigue o próximo passo: ' +
    'se houve estimativa, lembre um benefício concreto dela (economia ou retorno do investimento) e pergunte se ele quer seguir — ' +
    'por exemplo marcar a visita técnica, que é gratuita para quem tem interesse — ou se prefere tirar alguma dúvida antes. ' +
    'Diga que fica à disposição. Simpático, sem pressão.',
}

const SKIP_RULE =
  `Se a conversa já terminou naturalmente (o cliente agradeceu e encerrou, disse que não tem interesse, ou não há nada pendente), ` +
  `responda exatamente ${SKIP} e nada mais.`

interface Msg {
  id: string
  sender_type: 'customer' | 'agent' | 'bot'
  ai_generated: boolean | null
  created_at: string
}

export async function runAiFollowUps(now: Date = new Date()): Promise<{
  checked: number
  sent: number
}> {
  const db = supabaseAdmin()
  const h1 = hours('AI_FOLLOWUP_1_HOURS', 3) * 3_600_000
  const h2 = hours('AI_FOLLOWUP_2_HOURS', 17) * 3_600_000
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
      const until = new Date(now.getTime() - Math.min(h1, h2)).toISOString()
      const { data: convs } = await db
        .from('conversations')
        .select('id, contact_id, assigned_agent_id, ai_autoreply_disabled, status')
        .eq('account_id', accountId)
        .neq('status', 'closed')
        .is('assigned_agent_id', null)
        .eq('ai_autoreply_disabled', false)
        .gte('last_message_at', since)
        .lte('last_message_at', until)
        .order('last_message_at', { ascending: true })
        .limit(MAX_CONVERSATIONS)

      for (const conv of (convs ?? []) as {
        id: string
        contact_id: string
      }[]) {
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
        // A human stepped in → leave it alone.
        if (after.some((m) => m.sender_type !== 'bot' || !m.ai_generated)) continue

        const customerAt = new Date(msgs[lastCustomer].created_at).getTime()
        if (now.getTime() - customerAt > WINDOW_MS) continue // outside 24h window

        const stage = after.length // 1 = only our reply so far, 2 = one follow-up sent
        if (stage > 2) continue
        const lastBotAt = new Date(after[0].created_at).getTime()
        const due = stage === 1 ? h1 : h2
        if (now.getTime() - lastBotAt < due) continue

        const messages = await buildConversationContext(db, conv.id)
        if (messages.length === 0) continue
        const systemPrompt = buildSystemPrompt({
          userPrompt: `${config.systemPrompt ?? ''}\n\n${STAGE_INSTRUCTIONS[stage]}\n${SKIP_RULE}`,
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
