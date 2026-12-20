"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Archive, Package, Plus } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { KitForm } from "@/components/kits/kit-form";
import {
  computeKitCosts,
  formatBRL,
  KIT_CATEGORIES,
  normalizeItems,
  type KitCategory,
  type SolarKit,
} from "@/lib/kits/calc";

// Custos e margem são internos: a tabela só abre para owner/admin
// (RLS em 067_solar_kits) e a tela também se esconde dos demais.

function toKit(row: Record<string, unknown>): SolarKit {
  const n = (v: unknown) => (v == null ? null : Number(v));
  return {
    ...(row as unknown as SolarKit),
    category: (row.category === "hybrid" ? "hybrid" : "on_grid") as KitCategory,
    power_kwp: n(row.power_kwp),
    inverter_kw: n(row.inverter_kw),
    module_count: n(row.module_count),
    module_watts: n(row.module_watts),
    project_cost: Number(row.project_cost ?? 0),
    labor_days: Number(row.labor_days ?? 0),
    labor_day_cost: Number(row.labor_day_cost ?? 0),
    tax_rate: Number(row.tax_rate ?? 0),
    sale_price: n(row.sale_price),
    installment_60x: n(row.installment_60x),
    items: normalizeItems(row.items),
  };
}

const num = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

function Spec({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground tabular-nums">{value ?? "—"}</span>
    </div>
  );
}

export default function KitsPage() {
  const t = useTranslations("Kits.page");
  const supabase = createClient();
  const { accountId, profileLoading } = useAuth();
  const canEdit = useCan("edit-settings");

  const [kits, setKits] = useState<SolarKit[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SolarKit | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error } = await supabase
      .from("solar_kits")
      .select("*")
      .eq("account_id", accountId)
      .order("generation_kwh", { ascending: true, nullsFirst: false })
      .order("position", { ascending: true });
    if (error) {
      console.error("solar_kits load:", error.message);
      toast.error(t("loadError"));
    }
    setKits((data ?? []).map((r) => toKit(r as Record<string, unknown>)));
    setLoading(false);
  }, [supabase, accountId, t]);

  useEffect(() => {
    if (!canEdit) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
    void load();
  }, [load, canEdit]);

  if (profileLoading) return null;

  if (!canEdit) {
    return (
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("adminOnly")}</p>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Package className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{t("title")}</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <Plus className="mr-1 h-4 w-4" />
          {t("newKit")}
        </Button>
      </div>

      {!loading && kits.filter((k) => !k.archived_at).length === 0 && !showArchived && (
        <p className="mt-6 rounded-lg border border-border bg-card py-8 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      )}

      {KIT_CATEGORIES.map((category) => {
        const group = kits.filter(
          (k) => k.category === category && (showArchived ? k.archived_at : !k.archived_at),
        );
        if (group.length === 0) return null;
        return (
          <section key={category} className="mt-6">
            <h2 className="mb-3 text-lg font-semibold tracking-tight text-foreground">
              {t(category === "hybrid" ? "sectionHybrid" : "sectionOnGrid")}
              <span className="ml-2 text-sm font-normal text-muted-foreground">{group.length}</span>
            </h2>
            <div className="grid grid-cols-2 gap-3">
              {group.map((kit) => {
                const c = computeKitCosts(kit);
                const panels =
                  kit.module_count != null && kit.module_watts != null
                    ? `${kit.module_count} × ${kit.module_watts} W`
                    : kit.module_count != null
                      ? String(kit.module_count)
                      : null;
                return (
                  <div
                    key={kit.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setEditing(kit);
                      setFormOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setEditing(kit);
                        setFormOpen(true);
                      }
                    }}
                    className={`relative flex cursor-pointer flex-col rounded-xl border border-border bg-card p-3 text-xs transition-colors hover:border-primary/60 sm:p-4 sm:text-sm ${
                      kit.active ? "" : "opacity-70"
                    }`}
                  >
                    <div>
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-1">
                          <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums sm:text-3xl">
                            {kit.generation_kwh != null ? num(kit.generation_kwh) : "—"}
                          </span>
                          <span className="text-muted-foreground">{t("cardGeneration")}</span>
                        </div>
                        {kit.archived_at ? (
                          <Badge variant="secondary" className="mt-1">
                            {t("archivedBadge")}
                          </Badge>
                        ) : !kit.active ? (
                          <Badge variant="secondary" className="mt-1">
                            {t("inactive")}
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    <div className="mt-3 space-y-1">
                      <Spec label={t("cardInverter")} value={kit.inverter_kw != null ? `${num(kit.inverter_kw)} kW` : null} />
                      <Spec label={t("cardPanels")} value={panels} />
                      <Spec label={t("cardPower")} value={kit.power_kwp != null ? `${num(kit.power_kwp)} kWp` : null} />
                    </div>

                    <div className="mt-3 space-y-1 border-t border-border pt-3">
                      <Spec label={t("cardPrice")} value={kit.sale_price != null ? formatBRL(kit.sale_price) : t("noPrice")} />
                      {kit.installment_60x != null && (
                        <Spec label={t("cardInstallment")} value={formatBRL(kit.installment_60x)} />
                      )}
                      <Spec
                        label={t("cardMargin")}
                        value={
                          c.margin != null
                            ? `${formatBRL(c.margin)} (${(c.marginPct! * 100).toFixed(1).replace(".", ",")}%)`
                            : c.hasCosts
                              ? t("noPrice")
                              : t("noCost")
                        }
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      <p className="mt-3 text-xs text-muted-foreground">{t("footnote")}</p>
      {(showArchived || kits.some((k) => k.archived_at)) && (
        <Button variant="ghost" size="sm" className="mt-2 text-muted-foreground" onClick={() => setShowArchived((v) => !v)}>
          <Archive className="mr-1 h-4 w-4" />
          {showArchived
            ? t("hideArchived")
            : t("showArchived", { count: kits.filter((k) => k.archived_at).length })}
        </Button>
      )}

      <KitForm
        open={formOpen}
        onOpenChange={setFormOpen}
        kit={editing}
        accountId={accountId}
        onSaved={() => void load()}
      />
    </div>
  );
}
