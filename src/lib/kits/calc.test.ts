import { describe, expect, it } from "vitest";
import { computeKitCosts, normalizeItems, priceForMargin } from "./calc";

// Valores fictícios (o repositório é público: custos reais ficam só no banco).
const kit400 = {
  items: [
    { label: "Kit do fornecedor", amount: 5000, kind: "kit" as const },
    { label: "Frete + seguro", amount: 500, kind: "kit" as const },
    { label: "Tubulação", amount: 300, kind: "material" as const },
    { label: "String box CA", amount: 200, kind: "material" as const },
    { label: "Cabo CA", amount: 100, kind: "material" as const },
  ],
  project_cost: 400,
  labor_days: 2,
  labor_day_cost: 300,
  tax_rate: 0.06,
};

describe("computeKitCosts", () => {
  it("calcula imposto só sobre a nota (preço 10.000)", () => {
    const c = computeKitCosts({ ...kit400, sale_price: 10000 });
    expect(c.supplierTotal).toBe(5500);
    expect(c.ownItemsTotal).toBe(600);
    expect(c.invoiceBase).toBe(4500);
    expect(c.tax).toBe(270);
    expect(c.margin).toBe(2630);
    expect(c.marginPerDay).toBe(1315);
  });

  it("calcula com outro preço (9.000)", () => {
    const c = computeKitCosts({ ...kit400, sale_price: 9000 });
    expect(c.tax).toBe(210);
    expect(c.total).toBe(7310);
    expect(c.margin).toBe(1690);
  });

  it("sem preço de venda mostra só o custo antes do imposto", () => {
    const c = computeKitCosts({ ...kit400, sale_price: null });
    expect(c.costBeforeTax).toBe(7100);
    expect(c.margin).toBeNull();
    expect(c.total).toBeNull();
  });

  it("sem itens não inventa margem", () => {
    const c = computeKitCosts({ ...kit400, items: [], sale_price: 20000 });
    expect(c.hasCosts).toBe(false);
    expect(c.margin).toBeNull();
  });
});

describe("priceForMargin", () => {
  it("devolve o preço que fecha a margem pedida", () => {
    const p = priceForMargin(kit400, 0.19)!;
    const c = computeKitCosts({ ...kit400, sale_price: p });
    expect(c.marginPct!).toBeCloseTo(0.19, 3);
  });
});

describe("normalizeItems", () => {
  it("ignora lixo e converte números", () => {
    expect(normalizeItems([{ label: " a ", amount: "10.5", kind: "x" }, null])).toEqual([
      { label: "a", amount: 10.5, kind: "outro" },
    ]);
    expect(normalizeItems("nope")).toEqual([]);
  });
});
