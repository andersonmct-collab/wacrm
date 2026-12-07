/**
 * PontuAll: cartões de kits solares (imagens prontas, sem preço) que a IA
 * pode mandar no meio da conversa. O modelo escreve um marcador como
 * `[[KIT:600]]` na resposta; aqui o marcador é retirado do texto e vira
 * uma imagem enviada logo depois da mensagem.
 */

export const KIT_SIZES = [400, 600, 1000, 2000, 5000, 10000] as const
export type KitSize = (typeof KIT_SIZES)[number]

const KIT_BASE_URL =
  process.env.AI_KIT_IMAGE_BASE_URL?.replace(/\/+$/, '') ||
  'https://pontuall.com.br/kits'

/** Até quantas imagens uma única resposta pode disparar. */
export const MAX_KIT_IMAGES_PER_REPLY = 6

const MARKER_RE = /\[\[\s*KITS?\s*[:=]\s*([\d.\s,]+)\]\]/gi

export function kitImageUrl(size: KitSize): string {
  return `${KIT_BASE_URL}/kit_${size}.jpg`
}

/**
 * Separa os marcadores de kit do texto. Aceita `[[KIT:600]]`,
 * `[[KIT:1.000]]` e `[[KITS:400,600]]`. Tamanhos desconhecidos são
 * ignorados; repetidos saem uma vez só, na ordem em que apareceram.
 */
export function extractKitMarkers(text: string): { text: string; kits: KitSize[] } {
  const kits: KitSize[] = []
  const cleaned = text.replace(MARKER_RE, (_m, list: string) => {
    for (const raw of list.split(/[,\s]+/)) {
      const n = Number(raw.replace(/\./g, ''))
      if ((KIT_SIZES as readonly number[]).includes(n) && !kits.includes(n as KitSize)) {
        kits.push(n as KitSize)
      }
    }
    return ''
  })
  return {
    text: cleaned
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
    kits: kits.slice(0, MAX_KIT_IMAGES_PER_REPLY),
  }
}
