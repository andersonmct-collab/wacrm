/**
 * PontuAll: botões da faixa da conta de luz. A IA escreve o marcador
 * `[[FAIXAS]]` no fim da pergunta sobre a conta; aqui ele sai do texto e a
 * mensagem vai com três botões. O toque volta para a IA como texto normal.
 */

export const BILL_RANGE_PREFIX = 'faixa_conta_'

/** Títulos com até 20 caracteres (limite da Meta). */
export const BILL_RANGE_BUTTONS = [
  { id: `${BILL_RANGE_PREFIX}ate_400`, title: 'Até R$ 400' },
  { id: `${BILL_RANGE_PREFIX}400_1000`, title: 'R$ 400 a R$ 1.000' },
  { id: `${BILL_RANGE_PREFIX}mais_1000`, title: 'Mais de R$ 1.000' },
]

/** Limite do corpo de uma mensagem com botões. */
const BODY_MAX = 1024

const MARKER_RE = /\[\[\s*FAIXAS\s*\]\]/gi

/** Separa o marcador do texto. Texto vazio ou longo demais vai sem botões. */
export function extractBillRangeMarker(text: string): { text: string; showButtons: boolean } {
  const cleaned = text
    .replace(MARKER_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const asked = cleaned !== text.trim() && /\[\[\s*FAIXAS\s*\]\]/i.test(text)
  return { text: cleaned, showButtons: asked && cleaned.length > 0 && cleaned.length <= BODY_MAX }
}

/** Toque num botão de faixa: a IA responde (os demais botões são de Fluxos). */
export function isBillRangeReply(replyId: string | null | undefined): boolean {
  return !!replyId && replyId.startsWith(BILL_RANGE_PREFIX)
}
