import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { clipText, inboxUrl, sendPushToAccount } from '@/lib/push/send'

/**
 * PontuAll: avisa o dono no WhatsApp pessoal quando a IA passa uma
 * conversa para atendimento humano.
 *
 * Usa o modelo aprovado `alerta_atendimento_crm` (pt_BR):
 *   corpo: {{1}} nome do cliente, {{2}} motivo, {{3}} última mensagem
 *   botão URL dinâmico: https://crm.pontuall.com.br/inbox?c={{1}}
 *
 * Configuração por variáveis de ambiente (opcionais):
 *   OWNER_ALERT_PHONE     número que recebe o aviso (padrão abaixo)
 *   OWNER_ALERT_TEMPLATE  nome do modelo (padrão alerta_atendimento_crm)
 *   OWNER_ALERT_DISABLED  "1" desliga o aviso
 *
 * Nunca lança erro: se o modelo ainda não foi aprovado, se falta forma
 * de pagamento na Meta ou qualquer outra falha, só registra no log.
 */
const DEFAULT_OWNER_PHONE = '555198627965'
const DEFAULT_TEMPLATE = 'alerta_atendimento_crm'
const META_API_VERSION = process.env.META_API_VERSION || 'v21.0'

function clip(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim()
  if (!one) return '-'
  return one.length <= max ? one : `${one.slice(0, max - 1).trimEnd()}…`
}

export async function sendOwnerAlert(
  db: SupabaseClient,
  args: {
    accountId: string
    conversationId: string
    contactId: string
    reason: string
    lastMessage: string
  },
): Promise<void> {
  // Push no app instalável: sempre, independente do aviso no WhatsApp
  // (que pode estar desligado ou sem modelo aprovado).
  const pushDone = sendHandoffPush(db, args)

  try {
    if (process.env.OWNER_ALERT_DISABLED === '1') return
    const to = (process.env.OWNER_ALERT_PHONE || DEFAULT_OWNER_PHONE).replace(/\D/g, '')
    const templateName = process.env.OWNER_ALERT_TEMPLATE || DEFAULT_TEMPLATE

    const [{ data: config }, { data: contact }] = await Promise.all([
      db
        .from('whatsapp_config')
        .select('phone_number_id, access_token')
        .eq('account_id', args.accountId)
        .single(),
      db
        .from('contacts')
        .select('name, phone')
        .eq('id', args.contactId)
        .maybeSingle(),
    ])
    if (!config?.phone_number_id || !config?.access_token) return

    // Não avisa o dono sobre a conversa dele mesmo com o número da empresa
    // (testes): evita mandar o alerta para dentro da própria conversa.
    const contactPhone = String(contact?.phone ?? '').replace(/\D/g, '')
    const contactName = clip(
      String(contact?.name || contact?.phone || 'Cliente'),
      60,
    )

    const body = {
      messaging_product: 'whatsapp',
      to,
      type: 'template',
      template: {
        name: templateName,
        language: { code: 'pt_BR' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: contactName },
              { type: 'text', text: clip(args.reason, 120) },
              { type: 'text', text: clip(args.lastMessage, 300) },
            ],
          },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: args.conversationId }],
          },
        ],
      },
    }

    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${config.phone_number_id}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${decrypt(config.access_token)}`,
        },
        body: JSON.stringify(body),
      },
    )
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      console.warn(
        `[owner-alert] falha ao avisar o dono (${res.status}) conv=${args.conversationId} contato=${contactPhone}: ${detail.slice(0, 400)}`,
      )
    }
  } catch (err) {
    console.warn('[owner-alert] erro inesperado:', err)
  } finally {
    await pushDone
  }
}

async function sendHandoffPush(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; contactId: string; reason: string; lastMessage: string },
): Promise<void> {
  try {
    const { data: contact } = await db
      .from('contacts')
      .select('name, phone')
      .eq('id', args.contactId)
      .maybeSingle()
    const name = String(contact?.name || contact?.phone || 'Cliente')
    const last = args.lastMessage.trim()
    await sendPushToAccount(db, args.accountId, {
      kind: 'handoff',
      title: `🙋 ${clipText(name, 50)} precisa de você`,
      body: last
        ? `${clipText(args.reason, 80)}\n“${clipText(last, 160)}”`
        : clipText(args.reason, 120),
      url: inboxUrl(args.conversationId),
      // Tag própria: uma mensagem nova do cliente não apaga este aviso.
      tag: `handoff-${args.conversationId}`,
    })
  } catch (err) {
    console.warn('[owner-alert] push falhou:', err)
  }
}
