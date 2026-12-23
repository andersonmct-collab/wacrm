import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { hydrateAttachments } from './media'
import { retrieveKnowledge } from './knowledge'
import { generateReply } from './generate'
import { buildSystemPrompt, aiHandoffQuietHours } from './defaults'
import { buildHandoffSummary } from './handoff'
import { sendOwnerAlert } from './owner-alert'
import { logAiUsage } from './usage'
import { latestUserMessage } from './query'
import { extractKitMarkers, kitImageUrl } from './kit-images'
import { BILL_RANGE_BUTTONS, extractBillRangeMarker } from './bill-range-buttons'
import {
  engineSendInteractiveButtons,
  engineSendMedia,
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import {
  AutomationOptOutError,
  isContactOptedOut,
} from '@/lib/contacts/automation-opt-out'
import { AiError } from './types'

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** Meta's wamid of the customer message we're replying to. When set,
   *  a typing indicator (which also marks it read) is shown while the
   *  reply is generated. Optional so older callers keep working. */
  inboundMessageId?: string
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (prior handoff)
 *   - the per-conversation reply cap is reached
 *   - there's nothing to reply to
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
  } = args

  try {
    const db = supabaseAdmin()

    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled) return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1)
    if (autoResponders && autoResponders.length > 0) return

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count, ai_handoff_summary, last_ad_headline, last_ad_at')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr || !conv) return
    // PontuAll: contato fora das automações — a IA não responde.
    if (await isContactOptedOut(db, contactId)) return
    // PontuAll: o responsável atribuído (assigned_agent_id) é só quem
    // acompanha a conversa; a IA continua atendendo. Só a pausa
    // (ai_autoreply_disabled, botão "Pausar IA") faz a IA parar.

    // PontuAll: volta automática depois de uma passagem para humano.
    // Só vale para pausas feitas pela própria IA (têm ai_handoff_summary);
    // uma pausa manual ("Assumir") continua respeitada. Se o Anderson
    // respondeu o cliente nas últimas horas, a IA fica quieta; se não, a IA
    // volta e responde a nova mensagem, avisando que a dúvida anterior
    // continua com o Anderson.
    let resumeNote = ''
    if (conv.ai_autoreply_disabled) {
      if (!conv.ai_handoff_summary) return // pausa manual
      const quietMs = aiHandoffQuietHours() * 3600_000
      const { data: lastHuman } = await db
        .from('messages')
        .select('created_at')
        .eq('conversation_id', conversationId)
        .neq('sender_type', 'customer')
        .eq('ai_generated', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (
        lastHuman?.created_at &&
        Date.now() - new Date(lastHuman.created_at).getTime() < quietMs
      ) {
        return // o Anderson está atendendo esta conversa
      }
      await db
        .from('conversations')
        .update({ ai_autoreply_disabled: false })
        .eq('id', conversationId)
      resumeNote =
        '\n\nSITUAÇÃO DESTA CONVERSA (importante)\n' +
        'Antes, você passou uma dúvida deste cliente para o Anderson (para o cliente: "nosso especialista"), e ele ainda não respondeu. ' +
        `Resumo da passagem: ${conv.ai_handoff_summary}\n` +
        '- Se a nova mensagem for uma dúvida que você consegue responder (preço, financiamento, prazos, etapas, garantias, marcas, como funciona), responda normalmente.\n' +
        '- Se fizer sentido, diga numa frase curta que, sobre a dúvida anterior, você já chamou nosso especialista de novo e ele responde assim que estiver disponível.\n' +
        '- Se o cliente só estiver cobrando a resposta do especialista, peça desculpa pela demora, diga que já chamou ele de novo e termine com [[HANDOFF]].'
      // Avisa o dono de novo: o cliente voltou a escrever enquanto esperava.
      void sendOwnerAlert(db, {
        accountId,
        conversationId,
        contactId,
        reason: 'o cliente escreveu de novo enquanto esperava sua resposta',
        lastMessage: conv.ai_handoff_summary,
      })
    }
    // Cheap early-out; the authoritative cap check is the atomic claim
    // below (this read can race a concurrent inbound).
    if (conv.ai_reply_count >= config.autoReplyMaxPerConversation) {
      // PontuAll: sem aviso, o cliente ficaria falando sozinho.
      await alertUnanswered(args, 'a IA chegou ao limite de respostas nesta conversa')
      return
    }

    const messages = await buildConversationContext(db, conversationId)
    if (messages.length === 0) return

    // PontuAll: download the customer's recent photos / PDFs so the model
    // can read the power bill itself. Best effort, never throws.
    const { unheardAudio } = await hydrateAttachments(db, accountId, messages, config)

    // Account-wide throttle on the shared BYO key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    )
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      )
      await alertUnanswered(args, 'muitas mensagens ao mesmo tempo e a IA não respondeu esta')
      return
    }

    // Humanising pause + debounce (PontuAll). Wait a few seconds before
    // answering so the reply doesn't feel instant, and so a customer who
    // sends their question in several bubbles gets ONE answer to all of
    // them: if a newer inbound lands during the pause, this dispatch
    // stands down and the newer message's dispatch answers with the full
    // context. Configure with AI_REPLY_DELAY_MS (default 0 = off).
    const delayMs = aiReplyDelayMs()
    if (delayMs > 0 && inboundMessageId) {
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (await hasNewerInbound(db, conversationId, inboundMessageId)) return
    }

    // Every gate has passed — we're committed to attempting a reply, so
    // show the customer "typing…" (and mark their message read) while the
    // retrieval + LLM round trips run. Meta clears the indicator after
    // 25 s or when our reply lands, whichever is first, so there's
    // nothing to undo on the handoff / no-text path. Strictly
    // best-effort: a failed indicator must never cost us the reply.
    if (inboundMessageId) {
      await showTypingIndicator(db, accountId, inboundMessageId)
    }

    // Ground the reply in the account's knowledge base (best-effort).
    const knowledge = await retrieveKnowledge(
      db,
      accountId,
      config,
      latestUserMessage(messages),
    )

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt + resumeNote + adNote(conv),
      mode: 'auto_reply',
      knowledge,
    })

    const { text: rawText, handoff, usage } = await generateWithRetry({
      config,
      systemPrompt,
      messages,
    })

    // Record token spend on the account's BYO key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage,
    })

    // PontuAll: marcadores [[KIT:600]] viram cartões de kit (imagens).
    // e [[FAIXAS]] vira os botões da faixa da conta de luz.
    const marked = extractKitMarkers(rawText ?? '')
    const kits = marked.kits
    const { text, showButtons } = extractBillRangeMarker(marked.text)

    if (handoff || (!text && kits.length === 0)) {
      // The model can't (or shouldn't) answer — stop auto-replying on
      // this thread and hand it to a human. We (a) pause the bot here
      // (sticky until re-enabled), (b) route the conversation to the
      // configured handoff agent — null leaves it in the shared queue —
      // and (c) leave a short internal note so whoever picks it up has
      // context. Assigning fires the `on_conversation_assigned` trigger,
      // which notifies the agent.
      const summary = buildHandoffSummary({
        messages,
        replyCount: conv.ai_reply_count ?? 0,
      })
      await db
        .from('conversations')
        .update({ ai_autoreply_disabled: true, ai_handoff_summary: summary })
        .eq('id', conversationId)
      // Only set the assignee when a target is configured AND the thread
      // isn't already owned — never stomp an existing human assignment.
      if (config.handoffAgentId) {
        await db
          .from('conversations')
          .update({ assigned_agent_id: config.handoffAgentId })
          .eq('id', conversationId)
          .is('assigned_agent_id', null)
      }
      // PontuAll: the model may write a last message before handing off
      // ("o Anderson vai preparar um orçamento personalizado…"). Send it
      // so the customer knows a human is taking over, instead of silence.
      // If the model handed off WITHOUT writing anything, send a short
      // default message so the customer is never left in silence.
      const handoffText =
        text ||
        'Certo! Já avisei nosso especialista e ele te responde por aqui assim que puder 😊'
      if (
        !(inboundMessageId && (await hasNewerInbound(db, conversationId, inboundMessageId)))
      ) {
        await engineSendText({
          accountId,
          userId: configOwnerUserId,
          conversationId,
          contactId,
          text: handoffText,
          aiGenerated: true,
        })
      }
      // PontuAll: avisa o dono no WhatsApp pessoal (modelo aprovado na Meta).
      const lastCustomer = [...messages]
        .reverse()
        .find((m) => m.role === 'user' && m.content.trim())
      await sendOwnerAlert(db, {
        accountId,
        conversationId,
        contactId,
        reason: text
          ? 'a IA passou a conversa para você'
          : 'a IA não soube responder e passou a conversa para você',
        lastMessage: lastCustomer?.content ?? '',
      })
      return
    }

    if (
      inboundMessageId &&
      (await hasNewerInbound(db, conversationId, inboundMessageId))
    ) {
      return
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and we
    // skip the send. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_ai_reply_slot',
      {
        conversation_id: conversationId,
        max_replies: config.autoReplyMaxPerConversation,
      },
    )
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
      return
    }
    if (claimed !== true) return

    if (text && showButtons) {
      await engineSendInteractiveButtons({
        accountId,
        userId: configOwnerUserId,
        conversationId,
        contactId,
        bodyText: text,
        buttons: BILL_RANGE_BUTTONS,
        aiGenerated: true,
      })
    } else if (text) {
      await engineSendText({
        accountId,
        userId: configOwnerUserId,
        conversationId,
        contactId,
        text,
        aiGenerated: true,
      })
    }
    for (const size of kits) {
      try {
        await engineSendMedia({
          accountId,
          userId: configOwnerUserId,
          conversationId,
          contactId,
          kind: 'image',
          link: kitImageUrl(size),
          aiGenerated: true,
        })
      } catch (err) {
        console.warn(`[ai auto-reply] kit image ${size} failed (continuing):`, err)
      }
    }
    if (unheardAudio) {
      await alertUnanswered(args, 'chegou um áudio que a IA não conseguiu ouvir')
    }
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err)
    // Contato fora das automações: ficar quieto é o esperado.
    if (err instanceof AutomationOptOutError) return
    await alertUnanswered(args, 'a IA deu erro e não respondeu o cliente')
  }
}

const RETRY_DELAY_MS = 2_000
const RETRYABLE_CODES = new Set(['network_error', 'rate_limited', 'provider_error'])

/** Uma segunda tentativa quando a falha do provedor costuma ser passageira. */
async function generateWithRetry(
  args: Parameters<typeof generateReply>[0],
): ReturnType<typeof generateReply> {
  try {
    return await generateReply(args)
  } catch (err) {
    if (!(err instanceof AiError) || !RETRYABLE_CODES.has(err.code)) throw err
    console.warn('[ai auto-reply] provider failed, trying once more:', err.message)
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
    return generateReply(args)
  }
}

/**
 * PontuAll: avisa o dono quando o cliente ficou sem resposta da IA. No
 * máximo um aviso por conversa a cada meia hora. Nunca lança erro.
 */
async function alertUnanswered(args: DispatchArgs, reason: string): Promise<void> {
  try {
    const limit = checkRateLimit(`ai-unanswered:${args.conversationId}`, {
      limit: 1,
      windowMs: 30 * 60_000,
    })
    if (!limit.success) return
    const db = supabaseAdmin()
    const { data } = await db
      .from('messages')
      .select('content_text, content_type')
      .eq('conversation_id', args.conversationId)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
    const last = data?.[0] as { content_text?: string | null; content_type?: string } | undefined
    await sendOwnerAlert(db, {
      accountId: args.accountId,
      conversationId: args.conversationId,
      contactId: args.contactId,
      reason,
      lastMessage: last?.content_text || (last?.content_type === 'audio' ? '[áudio]' : ''),
    })
  } catch (err) {
    console.warn('[ai auto-reply] could not alert the owner:', err)
  }
}

function aiReplyDelayMs(): number {
  const raw = Number(process.env.AI_REPLY_DELAY_MS)
  return Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 20_000) : 0
}

async function hasNewerInbound(
  db: ReturnType<typeof supabaseAdmin>,
  conversationId: string,
  inboundMessageId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('messages')
    .select('message_id')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error || !data || data.length === 0) return false
  return data[0].message_id !== inboundMessageId
}

/**
 * Best-effort "typing…" for the inbound we're about to answer. Swallows
 * every failure (no WhatsApp config, bad token, Meta 4xx) with a warning
 * — the indicator is cosmetic, the reply is not.
 */
async function showTypingIndicator(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
      db,
      accountId,
    )
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    })
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err)
  }
}

/**
 * PontuAll (migration 062): avisa a IA quando o contato chegou por um
 * anúncio, para ela retomar a oferta que a pessoa viu em vez de começar
 * do zero. Só vale para anúncio recente (até 3 dias).
 */
function adNote(conv: { last_ad_headline?: string | null; last_ad_at?: string | null }): string {
  if (!conv.last_ad_at) return ''
  const ageMs = Date.now() - new Date(conv.last_ad_at).getTime()
  if (!Number.isFinite(ageMs) || ageMs > 3 * 24 * 60 * 60 * 1000) return ''
  const title = conv.last_ad_headline?.trim()
  return (
    '\n\n[Contexto interno] Este cliente chegou clicando num anúncio da PontuAll no Facebook/Instagram' +
    (title ? ` (título do anúncio: "${title.slice(0, 200)}")` : '') +
    '. Considere essa oferta como o assunto de interesse dele, sem mencionar que é um anúncio.'
  )
}
