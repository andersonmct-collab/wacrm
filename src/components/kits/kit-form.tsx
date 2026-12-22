"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Archive, Plus, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  computeKitCosts,
  formatBRL,
  priceForMargin,
  type KitItem,
  type KitCategory,
  type KitItemKind,
  type SolarKit,
} from "@/lib/kits/calc";
import { buildDefaultQuoteMessage } from "@/lib/kits/quote-message";

interface KitFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kit: SolarKit | null;
  accountId: string | null;
  onSaved: () => void;
}

type ItemDraft = { label: string; amount: string; kind: KitItemKind };

const inputClass = "border-border bg-muted text-foreground";

/** Aceita "1.234,56", "1234,56" e "1234.56". */
function parseNum(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function show(n: number | null | undefined): string {
  return n == null ? "" : String(n).replace(".", ",");
}

export function KitForm({ open, onOpenChange, kit, accountId, onSaved }: KitFormProps) {
  const t = useTranslations("Kits.form");
  const supabase = createClient();

  const [name, setName] = useState("");
  const [category, setCategory] = useState<KitCategory>("on_grid");
  const [generation, setGeneration] = useState("");
  const [power, setPower] = useState("");
  const [inverter, setInverter] = useState("");
  const [modules, setModules] = useState("");
  const [inverterKw, setInverterKw] = useState("");
  const [moduleCount, setModuleCount] = useState("");
  const [moduleWatts, setModuleWatts] = useState("");
  const [structure, setStructure] = useState("");
  const [supplier, setSupplier] = useState("");
  const [quotedAt, setQuotedAt] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([]);
  const [projectCost, setProjectCost] = useState("");
  const [laborDays, setLaborDays] = useState("");
  const [laborDayCost, setLaborDayCost] = useState("");
  const [taxPct, setTaxPct] = useState("");
  const [salePrice, setSalePrice] = useState("");
  const [installment, setInstallment] = useState("");
  const [active, setActive] = useState(true);
  const [notes, setNotes] = useState("");
  const [quoteMessage, setQuoteMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect -- reset do formulário ao abrir */
    setName(kit?.name ?? "");
    setCategory(kit?.category ?? "on_grid");
    setGeneration(show(kit?.generation_kwh));
    setPower(show(kit?.power_kwp));
    setInverter(kit?.inverter ?? "");
    setModules(kit?.modules ?? "");
    setInverterKw(show(kit?.inverter_kw));
    setModuleCount(show(kit?.module_count));
    setModuleWatts(show(kit?.module_watts));
    setStructure(kit?.structure ?? "");
    setSupplier(kit?.supplier ?? "SolFácil");
    setQuotedAt(kit?.quoted_at ?? "");
    setItems(
      (kit?.items ?? []).map((i) => ({ label: i.label, amount: show(i.amount), kind: i.kind })),
    );
    setProjectCost(show(kit?.project_cost ?? 400));
    setLaborDays(show(kit?.labor_days ?? 2));
    setLaborDayCost(show(kit?.labor_day_cost ?? 300));
    setTaxPct(show(kit ? Math.round(kit.tax_rate * 10000) / 100 : 6));
    setSalePrice(show(kit?.sale_price));
    setInstallment(show(kit?.installment_60x));
    setActive(kit?.active ?? true);
    setNotes(kit?.notes ?? "");
    setQuoteMessage(kit?.quote_message ?? "");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, kit]);

  const parsedItems: KitItem[] = useMemo(
    () =>
      items
        .filter((i) => i.label.trim() || parseNum(i.amount) != null)
        .map((i) => ({ label: i.label.trim(), amount: parseNum(i.amount) ?? 0, kind: i.kind })),
    [items],
  );

  const draft = {
    items: parsedItems,
    project_cost: parseNum(projectCost) ?? 0,
    labor_days: parseNum(laborDays) ?? 0,
    labor_day_cost: parseNum(laborDayCost) ?? 0,
    tax_rate: (parseNum(taxPct) ?? 0) / 100,
    sale_price: parseNum(salePrice),
  };
  const costs = computeKitCosts(draft);
  // Texto padrão com o que está no formulário agora (prévia e ponto de partida).
  const defaultQuote = buildDefaultQuoteMessage({
    name,
    category,
    generation_kwh: parseNum(generation),
    power_kwp:
      parseNum(power) ??
      (parseNum(moduleCount) && parseNum(moduleWatts)
        ? Math.round(parseNum(moduleCount)! * parseNum(moduleWatts)!) / 1000
        : null),
    inverter: inverter.trim() || null,
    inverter_kw: parseNum(inverterKw),
    module_count: parseNum(moduleCount),
    module_watts: parseNum(moduleWatts),
    structure: structure.trim() || null,
    sale_price: parseNum(salePrice),
    installment_60x: parseNum(installment),
  });
  const price20 = priceForMargin(draft, 0.2);

  const updateItem = (idx: number, patch: Partial<ItemDraft>) =>
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));

  async function setArchived(archived: boolean) {
    if (!kit) return;
    setSaving(true);
    const { error } = await supabase
      .from("solar_kits")
      .update(
        archived
          ? { archived_at: new Date().toISOString(), active: false }
          : { archived_at: null },
      )
      .eq("id", kit.id);
    setSaving(false);
    setConfirmOpen(false);
    if (error) {
      console.error("solar_kits archive:", error.message);
      toast.error(t("archiveError"));
      return;
    }
    toast.success(archived ? t("archived") : t("restored"));
    onOpenChange(false);
    onSaved();
  }

  async function handleSave() {
    if (!name.trim()) {
      toast.error(t("nameRequired"));
      return;
    }
    if (!accountId) return;
    setSaving(true);
    const payload = {
      account_id: accountId,
      name: name.trim(),
      category,
      generation_kwh: parseNum(generation),
      power_kwp: parseNum(power) ?? (parseNum(moduleCount) && parseNum(moduleWatts)
        ? Math.round(parseNum(moduleCount)! * parseNum(moduleWatts)!) / 1000
        : null),
      inverter_kw: parseNum(inverterKw),
      module_count: parseNum(moduleCount) != null ? Math.round(parseNum(moduleCount)!) : null,
      module_watts: parseNum(moduleWatts) != null ? Math.round(parseNum(moduleWatts)!) : null,
      inverter: inverter.trim() || null,
      modules: modules.trim() || null,
      structure: structure.trim() || null,
      supplier: supplier.trim() || null,
      quoted_at: quotedAt || null,
      items: parsedItems,
      project_cost: draft.project_cost,
      labor_days: draft.labor_days,
      labor_day_cost: draft.labor_day_cost,
      tax_rate: draft.tax_rate,
      sale_price: draft.sale_price,
      installment_60x: parseNum(installment),
      active,
      notes: notes.trim() || null,
      // Vazio = texto padrão, montado com os dados do kit na hora de usar.
      quote_message: quoteMessage.trim() || null,
      position: kit?.position ?? parseNum(generation) ?? 0,
    };
    const { error } = kit
      ? await supabase.from("solar_kits").update(payload).eq("id", kit.id)
      : await supabase.from("solar_kits").insert(payload);
    setSaving(false);
    if (error) {
      toast.error(t("saveError"));
      console.error("solar_kits save:", error.message);
      return;
    }
    toast.success(t("saved"));
    onSaved();
    onOpenChange(false);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="bg-popover border-border text-popover-foreground sm:max-w-2xl w-full p-0"
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-b border-border/50 p-4">
            <SheetTitle className="text-popover-foreground">
              {kit ? t("editTitle") : t("newTitle")}
            </SheetTitle>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto p-4 space-y-6">
            <section className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5 sm:col-span-2">
                <Label className="text-muted-foreground">{t("name")}</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} className={inputClass} />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label className="text-muted-foreground">{t("category")}</Label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as KitCategory)}
                  className="h-9 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary"
                >
                  <option value="on_grid">{t("categoryOnGrid")}</option>
                  <option value="hybrid">{t("categoryHybrid")}</option>
                </select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("generation")}</Label>
                <Input inputMode="numeric" value={generation} onChange={(e) => setGeneration(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("power")}</Label>
                <Input inputMode="decimal" value={power} onChange={(e) => setPower(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("inverterKw")}</Label>
                <Input inputMode="decimal" value={inverterKw} onChange={(e) => setInverterKw(e.target.value)} className={inputClass} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="grid gap-1.5">
                  <Label className="text-muted-foreground">{t("moduleCount")}</Label>
                  <Input inputMode="numeric" value={moduleCount} onChange={(e) => setModuleCount(e.target.value)} className={inputClass} />
                </div>
                <div className="grid gap-1.5">
                  <Label className="text-muted-foreground">{t("moduleWatts")}</Label>
                  <Input inputMode="numeric" value={moduleWatts} onChange={(e) => setModuleWatts(e.target.value)} className={inputClass} />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("inverter")}</Label>
                <Input value={inverter} onChange={(e) => setInverter(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("modules")}</Label>
                <Input value={modules} onChange={(e) => setModules(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("structure")}</Label>
                <Input value={structure} onChange={(e) => setStructure(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("supplier")}</Label>
                <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("quotedAt")}</Label>
                <Input type="date" value={quotedAt} onChange={(e) => setQuotedAt(e.target.value)} className={inputClass} />
              </div>
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-foreground">{t("itemsTitle")}</h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setItems((p) => [...p, { label: "", amount: "", kind: "material" }])}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  {t("addItem")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t("itemsHint")}</p>
              {items.length === 0 && (
                <p className="text-sm text-muted-foreground">{t("noItems")}</p>
              )}
              {items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_9rem_auto] gap-2 border-b border-border/40 pb-2 sm:grid-cols-[1fr_7rem_8rem_auto] sm:border-0 sm:pb-0">
                  <Input value={it.label} onChange={(e) => updateItem(idx, { label: e.target.value })} placeholder={t("itemLabel")} className={`${inputClass} col-span-3 sm:col-span-1`} />
                  <Input inputMode="decimal" value={it.amount} onChange={(e) => updateItem(idx, { amount: e.target.value })} placeholder="0,00" className={inputClass} />
                  <select
                    value={it.kind}
                    onChange={(e) => updateItem(idx, { kind: e.target.value as KitItemKind })}
                    className="h-9 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary"
                  >
                    <option value="kit">{t("kindKit")}</option>
                    <option value="material">{t("kindMaterial")}</option>
                    <option value="outro">{t("kindOther")}</option>
                  </select>
                  <Button type="button" variant="ghost" size="icon" aria-label={t("removeItem")} onClick={() => setItems((p) => p.filter((_, i) => i !== idx))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </section>

            <section className="grid gap-3 sm:grid-cols-4">
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("projectCost")}</Label>
                <Input inputMode="decimal" value={projectCost} onChange={(e) => setProjectCost(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("laborDays")}</Label>
                <Input inputMode="decimal" value={laborDays} onChange={(e) => setLaborDays(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("laborDayCost")}</Label>
                <Input inputMode="decimal" value={laborDayCost} onChange={(e) => setLaborDayCost(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("taxPct")}</Label>
                <Input inputMode="decimal" value={taxPct} onChange={(e) => setTaxPct(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label className="text-muted-foreground">{t("salePrice")}</Label>
                <Input inputMode="decimal" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} className={inputClass} />
              </div>
              <div className="grid gap-1.5 sm:col-span-2">
                <Label className="text-muted-foreground">{t("installment")}</Label>
                <Input inputMode="decimal" value={installment} onChange={(e) => setInstallment(e.target.value)} className={inputClass} />
              </div>
            </section>

            <section className="rounded-lg border border-border bg-card p-3 text-sm">
              <h3 className="mb-2 font-semibold text-foreground">{t("summaryTitle")}</h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                <dt className="text-muted-foreground">{t("sumSupplier")}</dt>
                <dd className="text-right tabular-nums">{formatBRL(costs.supplierTotal)}</dd>
                <dt className="text-muted-foreground">{t("sumOwnItems")}</dt>
                <dd className="text-right tabular-nums">{formatBRL(costs.ownItemsTotal)}</dd>
                <dt className="text-muted-foreground">{t("sumProject")}</dt>
                <dd className="text-right tabular-nums">{formatBRL(costs.projectCost)}</dd>
                <dt className="text-muted-foreground">{t("sumLabor")}</dt>
                <dd className="text-right tabular-nums">{formatBRL(costs.laborTotal)}</dd>
                <dt className="text-muted-foreground">{t("sumTax")}</dt>
                <dd className="text-right tabular-nums">{formatBRL(costs.tax)}</dd>
                <dt className="font-medium text-foreground">{t("sumTotal")}</dt>
                <dd className="text-right font-medium tabular-nums">{formatBRL(costs.total ?? costs.costBeforeTax)}</dd>
                <dt className="font-medium text-foreground">{t("sumMargin")}</dt>
                <dd className="text-right font-medium tabular-nums">
                  {formatBRL(costs.margin)}
                  {costs.marginPct != null && ` (${(costs.marginPct * 100).toFixed(1).replace(".", ",")}%)`}
                </dd>
                <dt className="text-muted-foreground">{t("sumPerDay")}</dt>
                <dd className="text-right tabular-nums">{formatBRL(costs.marginPerDay)}</dd>
                <dt className="text-muted-foreground">{t("sumPrice20")}</dt>
                <dd className="text-right tabular-nums">{formatBRL(price20)}</dd>
              </dl>
            </section>

            <section className="space-y-3">
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 accent-primary" />
                {t("active")}
              </label>
              <div className="grid gap-1.5">
                <Label className="text-muted-foreground">{t("notes")}</Label>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className={inputClass} />
              </div>
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-muted-foreground">{t("quoteMessage")}</Label>
                  {quoteMessage.trim() ? (
                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setQuoteMessage("")}>
                      {t("quoteMessageReset")}
                    </Button>
                  ) : (
                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setQuoteMessage(defaultQuote)}>
                      {t("quoteMessageEdit")}
                    </Button>
                  )}
                </div>
                <Textarea
                  value={quoteMessage}
                  onChange={(e) => setQuoteMessage(e.target.value)}
                  placeholder={defaultQuote}
                  rows={10}
                  className={inputClass}
                />
                <p className="text-xs text-muted-foreground">{t("quoteMessageHint")}</p>
              </div>
            </section>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border/50 p-4">
            {kit && !kit.archived_at && (
              <Button
                variant="ghost"
                className="mr-auto text-destructive hover:text-destructive"
                onClick={() => setConfirmOpen(true)}
                disabled={saving}
              >
                <Archive className="mr-1 h-4 w-4" />
                {t("archive")}
              </Button>
            )}
            {kit?.archived_at && (
              <Button variant="ghost" className="mr-auto" onClick={() => void setArchived(false)} disabled={saving}>
                <RotateCcw className="mr-1 h-4 w-4" />
                {t("restore")}
              </Button>
            )}
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? t("saving") : t("save")}
            </Button>
          </div>
        </div>
      </SheetContent>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md bg-popover border-border">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t("archiveConfirmTitle", { name: kit?.name ?? "" })}
            </DialogTitle>
            <DialogDescription>{t("archiveConfirmBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="border-border bg-popover/50">
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={saving}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void setArchived(true)} disabled={saving}>
              {t("archiveConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Sheet>
  );
}
