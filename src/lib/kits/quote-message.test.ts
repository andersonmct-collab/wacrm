import { describe, expect, it } from "vitest";
import { buildDefaultQuoteMessage, quoteMessageFor, quoteSummary, type QuoteKit } from "./quote-message";

const hybrid400: QuoteKit = {
  name: "Kit Híbrido 400 kWh (bateria 5 kWh)",
  category: "hybrid",
  generation_kwh: 400,
  power_kwp: 3.6,
  inverter: "GoodWe GW3600-ES-BR20 3,6 kW híbrido mono 220V + bateria GoodWe Lynx A LX A5.0-30 5 kWh LFP",
  inverter_kw: 3.6,
  module_count: 6,
  module_watts: 600,
  structure: "Fibrocimento (parafuso estrutural)",
  sale_price: 23990,
  installment_60x: 600,
};

const onGrid1000: QuoteKit = {
  name: "Kit 1.000 kWh",
  category: "on_grid",
  generation_kwh: 1000,
  power_kwp: 9,
  inverter: "GoodWe GW7.5K-MS-G41 7,5 kW mono",
  inverter_kw: 7.5,
  module_count: 15,
  module_watts: 600,
  structure: "Fibrocimento (parafuso estrutural)",
  sale_price: 22890,
  installment_60x: 580,
};

describe("buildDefaultQuoteMessage", () => {
  it("monta o texto do híbrido com bateria e preços", () => {
    const msg = buildDefaultQuoteMessage(hybrid400);
    expect(msg).toContain("sistema solar híbrido, com bateria, de 400 kWh por mês");
    expect(msg).toContain("bateria de lítio de 5 kWh");
    expect(msg).toContain("inversor híbrido GoodWe de 3,6 kW");
    expect(msg).toContain("*R$ 23.990* à vista");
    expect(msg).toContain("*R$ 600* por mês");
    expect(msg).toContain("telhado de fibrocimento");
    expect(msg).not.toMatch(/t[áa] saindo|sai por/i);
  });

  it("monta o texto do convencional sem falar de bateria", () => {
    const msg = buildDefaultQuoteMessage(onGrid1000);
    expect(msg).toContain("sistema de energia solar, de 1.000 kWh por mês");
    expect(msg).toContain("15 painéis de 600 W");
    expect(msg).toContain("inversor GoodWe de 7,5 kW");
    expect(msg).not.toContain("bateria");
  });

  it("não quebra com kit sem especificações", () => {
    const msg = buildDefaultQuoteMessage({
      ...onGrid1000,
      power_kwp: null,
      inverter: null,
      inverter_kw: null,
      module_count: null,
      module_watts: null,
      structure: null,
    });
    expect(msg).toContain("*R$ 22.890*");
    expect(msg).not.toContain("undefined");
    expect(msg).not.toContain("null");
  });
});

describe("quoteMessageFor", () => {
  it("usa o texto próprio do kit quando existe", () => {
    expect(quoteMessageFor({ ...hybrid400, quote_message: "  Meu texto  " })).toBe("Meu texto");
  });
  it("cai no padrão quando o texto próprio está vazio", () => {
    expect(quoteMessageFor({ ...hybrid400, quote_message: "  " })).toBe(buildDefaultQuoteMessage(hybrid400));
  });
});

describe("quoteSummary", () => {
  it("resume preço e parcela", () => {
    expect(quoteSummary(hybrid400)).toBe("R$ 23.990 · 60x R$ 600");
  });
});
