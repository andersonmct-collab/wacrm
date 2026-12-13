"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Package, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { KitForm } from "@/components/kits/kit-form";
import {
  computeKitCosts,
  formatBRL,
  normalizeItems,
  type SolarKit,
} from "@/lib/kits/calc";

// Custos e margem são internos: a tabela só abre para owner/admin
// (RLS em 067_solar_kits) e a tela também se esconde dos demais.

function toKit(row: Record<string, unknown>): SolarKit {
  const n = (v: unknown) => (v == null ? null : Number(v));
  return {
    ...(row as unknown as SolarKit),
    power_kwp: n(row.power_kwp),
    project_cost: Number(row.project_cost ?? 0),
    labor_days: Number(row.labor_days ?? 0),
    labor_day_cost: Number(row.labor_day_cost ?? 0),
    tax_rate: Number(row.tax_rate ?? 0),
    sale_price: n(row.sale_price),
    installment_60x: n(row.installment_60x),
    items: normalizeItems(row.items),
  };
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

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data, error } = await supabase
      .from("solar_kits")
      .select("*")
      .eq("account_id", accountId)
      .order("position", { ascending: true })
      .order("generation_kwh", { ascending: true });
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

  async function handleDelete(kit: SolarKit) {
    if (!window.confirm(t("confirmDelete", { name: kit.name }))) return;
    const { error } = await supabase.from("solar_kits").delete().eq("id", kit.id);
    if (error) {
      toast.error(t("deleteError"));
      return;
    }
    toast.success(t("deleted"));
    void load();
  }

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

      <div className="mt-6 overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("colKit")}</TableHead>
              <TableHead className="text-right">{t("colCost")}</TableHead>
              <TableHead className="text-right">{t("colPrice")}</TableHead>
              <TableHead className="text-right">{t("colInstallment")}</TableHead>
              <TableHead className="text-right">{t("colMargin")}</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && kits.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  {t("empty")}
                </TableCell>
              </TableRow>
            )}
            {kits.map((kit) => {
              const c = computeKitCosts(kit);
              return (
                <TableRow
                  key={kit.id}
                  className="cursor-pointer"
                  onClick={() => {
                    setEditing(kit);
                    setFormOpen(true);
                  }}
                >
                  <TableCell>
                    <div className="flex items-center gap-2 font-medium text-foreground">
                      {kit.name}
                      {!kit.active && <Badge variant="secondary">{t("inactive")}</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {[
                        kit.power_kwp != null ? `${String(kit.power_kwp).replace(".", ",")} kWp` : null,
                        kit.inverter,
                        kit.modules,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.hasCosts ? formatBRL(c.total ?? c.costBeforeTax) : <span className="text-muted-foreground">{t("noCost")}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {kit.sale_price != null ? formatBRL(kit.sale_price) : <span className="text-muted-foreground">{t("noPrice")}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {kit.installment_60x != null ? formatBRL(kit.installment_60x) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.margin != null ? (
                      <>
                        {formatBRL(c.margin)}
                        <span className="ml-1 text-xs text-muted-foreground">
                          ({(c.marginPct! * 100).toFixed(1).replace(".", ",")}%)
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("delete")}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(kit);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t("footnote")}</p>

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
