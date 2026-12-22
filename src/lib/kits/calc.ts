// ============================================================
// Kits solares — custo total e margem. Puro, sem I/O, testável.
//
// Regra (combinada com o dono em 06/12/2026):
//   - itens 'kit' são faturados direto pelo fornecedor ao cliente,
//     então ficam fora da NF da empresa e fora do imposto;
//   - imposto = tax_rate × (preço de venda − itens 'kit');
//   - custo total = soma dos itens + projeto + dias × custo do dia + imposto;
//   - margem = preço de venda − custo total.
// ============================================================

export type KitItemKind = "kit" | "material" | "outro";

/** on_grid = kit comum ligado à rede; hybrid = kit solar híbrido (com bateria). */
export type KitCategory = "on_grid" | "hybrid";
export const KIT_CATEGORIES: KitCategory[] = ["on_grid", "hybrid"];

export interface KitItem {
  label: string;
  amount: number;
  kind: KitItemKind;
}

export interface SolarKit {
  id: string;
  account_id: string;
  name: string;
  category: KitCategory;
  generation_kwh: number | null;
  power_kwp: number | null;
  inverter: string | null;
  inverter_kw: number | null;
  modules: string | null;
  module_count: number | null;
  module_watts: number | null;
  structure: string | null;
  supplier: string | null;
  quoted_at: string | null;
  items: KitItem[];
  project_cost: number;
  labor_days: number;
  labor_day_cost: number;
  tax_rate: number;
  sale_price: number | null;
  installment_60x: number | null;
  active: boolean;
  archived_at: string | null;
  position: number;
  notes: string | null;
  /** Texto próprio do orçamento para o WhatsApp. Null = texto padrão. */
  quote_message?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface KitCosts {
  /** Itens faturados direto pelo fornecedor. */
  supplierTotal: number;
  /** Materiais e outros custos comprados pela empresa. */
  ownItemsTotal: number;
  itemsTotal: number;
  laborTotal: number;
  projectCost: number;
  /** Valor que entra na NF da empresa. Null sem preço de venda. */
  invoiceBase: number | null;
  tax: number | null;
  /** Custo sem o imposto (o imposto depende do preço). */
  costBeforeTax: number;
  total: number | null;
  margin: number | null;
  /** Margem sobre o preço de venda, de 0 a 1. */
  marginPct: number | null;
  marginPerDay: number | null;
  hasCosts: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function normalizeItems(raw: unknown): KitItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      label: String(r.label ?? "").trim(),
      amount: num(r.amount),
      kind: (r.kind === "kit" || r.kind === "material" ? r.kind : "outro") as KitItemKind,
    }));
}

export function computeKitCosts(
  kit: Pick<
    SolarKit,
    "items" | "project_cost" | "labor_days" | "labor_day_cost" | "tax_rate" | "sale_price"
  >,
): KitCosts {
  const items = normalizeItems(kit.items);
  const supplierTotal = round2(
    items.filter((i) => i.kind === "kit").reduce((s, i) => s + i.amount, 0),
  );
  const ownItemsTotal = round2(
    items.filter((i) => i.kind !== "kit").reduce((s, i) => s + i.amount, 0),
  );
  const itemsTotal = round2(supplierTotal + ownItemsTotal);
  const laborDays = num(kit.labor_days);
  const laborTotal = round2(laborDays * num(kit.labor_day_cost));
  const projectCost = round2(num(kit.project_cost));
  const costBeforeTax = round2(itemsTotal + laborTotal + projectCost);
  const hasCosts = items.length > 0;

  const price = kit.sale_price == null ? null : num(kit.sale_price);
  if (price == null || price <= 0) {
    return {
      supplierTotal,
      ownItemsTotal,
      itemsTotal,
      laborTotal,
      projectCost,
      invoiceBase: null,
      tax: null,
      costBeforeTax,
      total: null,
      margin: null,
      marginPct: null,
      marginPerDay: null,
      hasCosts,
    };
  }

  const invoiceBase = round2(Math.max(0, price - supplierTotal));
  const tax = round2(invoiceBase * num(kit.tax_rate));
  const total = round2(costBeforeTax + tax);
  const margin = round2(price - total);
  return {
    supplierTotal,
    ownItemsTotal,
    itemsTotal,
    laborTotal,
    projectCost,
    invoiceBase,
    tax,
    costBeforeTax,
    total,
    margin: hasCosts ? margin : null,
    marginPct: hasCosts ? margin / price : null,
    marginPerDay: hasCosts && laborDays > 0 ? round2(margin / laborDays) : null,
    hasCosts,
  };
}

/** Preço que dá a margem pedida (0 a 1) com estes custos. */
export function priceForMargin(
  kit: Pick<SolarKit, "items" | "project_cost" | "labor_days" | "labor_day_cost" | "tax_rate">,
  targetPct: number,
): number | null {
  const c = computeKitCosts({ ...kit, sale_price: null });
  if (!c.hasCosts) return null;
  const t = num(kit.tax_rate);
  // price − (costBeforeTax + t·(price − supplier)) = target·price
  const denom = 1 - t - targetPct;
  if (denom <= 0) return null;
  return round2((c.costBeforeTax - t * c.supplierTotal) / denom);
}

export function formatBRL(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
