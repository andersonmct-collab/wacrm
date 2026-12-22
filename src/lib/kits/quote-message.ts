// ============================================================
// Kits solares — texto pronto do orçamento para mandar no WhatsApp.
// Puro, sem I/O, testável.
//
// O botão "Orçamento de kit" da conversa coloca este texto na caixa
// de mensagem para o atendente revisar e enviar. Se o kit tiver um
// texto próprio (solar_kits.quote_message), ele vale; senão, o texto
// padrão abaixo é montado com os dados do kit, então muda sozinho
// quando o preço ou a configuração mudam.
//
// Tom combinado com o dono: acolhedor, frases curtas, um emoji leve
// por linha, nunca "tá saindo" / "sai por".
// ============================================================

import type { KitCategory } from "./calc";

/** Só o que o texto usa. Nada de custo ou margem. */
export interface QuoteKit {
  name: string;
  category: KitCategory;
  generation_kwh: number | null;
  power_kwp: number | null;
  inverter: string | null;
  inverter_kw: number | null;
  module_count: number | null;
  module_watts: number | null;
  structure: string | null;
  sale_price: number | null;
  installment_60x: number | null;
  quote_message?: string | null;
}

const fmtNum = (n: number, max = 2) =>
  n.toLocaleString("pt-BR", { maximumFractionDigits: max });

const fmtMoney = (n: number) =>
  `R$ ${n.toLocaleString("pt-BR", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

const pos = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

/** "GoodWe GW3600-ES ..." → "GoodWe"; "2× GoodWe ..." → "GoodWe". */
function inverterBrand(inverter: string | null): string | null {
  if (!inverter) return null;
  const words = inverter.trim().split(/\s+/).filter((w) => !/^\d+\s*[×x]$/i.test(w));
  const w = words[0];
  return w && /^[A-Za-zÀ-ÿ]/.test(w) ? w : null;
}

/** Capacidade da bateria escrita no modelo do inversor ("... 5 kWh LFP"). */
function batteryKwh(inverter: string | null): number | null {
  const m = inverter?.match(/(\d+(?:[.,]\d+)?)\s*kWh/i);
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** "Fibrocimento (parafuso estrutural)" → "fibrocimento". */
function roofType(structure: string | null): string | null {
  const s = structure?.split("(")[0].trim();
  return s ? s.toLowerCase() : null;
}

/** Texto padrão, montado só com os dados do kit. */
export function buildDefaultQuoteMessage(kit: QuoteKit): string {
  const hybrid = kit.category === "hybrid";
  const gen = pos(kit.generation_kwh) ? kit.generation_kwh : null;

  const what = hybrid
    ? "sistema solar híbrido, com bateria"
    : "sistema de energia solar";
  const title = gen ? `${what}, de ${fmtNum(gen, 0)} kWh por mês` : what;

  const lines: string[] = [];
  lines.push(`Segue o orçamento do *${title}* ☀️`);

  const about: string[] = [];
  if (gen) {
    about.push(
      hybrid
        ? `⚡ Gera uns ${fmtNum(gen, 0)} kWh por mês e funciona igual ao convencional, gerando crédito na tua conta`
        : `⚡ Gera uns ${fmtNum(gen, 0)} kWh por mês, aí tua conta cai pra só a taxa mínima`,
    );
  }
  if (hybrid) {
    about.push("🔋 Quando falta luz, a bateria assume e mantém a casa funcionando");
  }

  const specs: string[] = [];
  if (pos(kit.power_kwp)) specs.push(`${fmtNum(kit.power_kwp)} kWp`);
  if (pos(kit.module_count)) {
    specs.push(
      pos(kit.module_watts)
        ? `${kit.module_count} painéis de ${fmtNum(kit.module_watts, 0)} W`
        : `${kit.module_count} painéis`,
    );
  }
  const brand = inverterBrand(kit.inverter);
  if (pos(kit.inverter_kw) || brand) {
    const parts = [hybrid ? "inversor híbrido" : "inversor"];
    if (brand) parts.push(brand);
    if (pos(kit.inverter_kw)) parts.push(`de ${fmtNum(kit.inverter_kw)} kW`);
    specs.push(parts.join(" "));
  }
  const bat = hybrid ? batteryKwh(kit.inverter) : null;
  if (bat) specs.push(`bateria de lítio de ${fmtNum(bat)} kWh`);
  if (specs.length) {
    const last = specs.pop() as string;
    about.push(`🔆 ${specs.length ? `${specs.join(", ")} e ${last}` : last}`);
  }
  if (about.length) lines.push(about.join("\n"));

  const money: string[] = [];
  if (pos(kit.sale_price)) money.push(`💰 Investimento: *${fmtMoney(kit.sale_price)}* à vista`);
  if (pos(kit.installment_60x)) {
    money.push(
      `💳 ${money.length ? "Ou" : "Dá pra fazer"} em até 60x a partir de *${fmtMoney(kit.installment_60x)}* por mês, conforme a aprovação do banco`,
    );
  }
  if (money.length) lines.push(money.join("\n"));

  const roof = roofType(kit.structure);
  lines.push(
    `${roof ? `Valor pra telhado de ${roof}, com` : "Com"} instalação e projeto inclusos. O valor certinho sai com a conta de luz e a visita técnica 🏠`,
  );

  lines.push("Ficou alguma dúvida? 😊");
  return lines.join("\n\n");
}

/** Texto que vai para a caixa de mensagem: o próprio do kit, ou o padrão. */
export function quoteMessageFor(kit: QuoteKit): string {
  const own = kit.quote_message?.trim();
  return own ? own : buildDefaultQuoteMessage(kit);
}

/** Linha curta para a lista: "R$ 23.990 · 60x R$ 600". */
export function quoteSummary(kit: QuoteKit): string {
  const parts: string[] = [];
  if (pos(kit.sale_price)) parts.push(fmtMoney(kit.sale_price));
  if (pos(kit.installment_60x)) parts.push(`60x ${fmtMoney(kit.installment_60x)}`);
  return parts.join(" · ");
}
