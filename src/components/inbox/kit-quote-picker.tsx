"use client";

import { useEffect, useState } from "react";
import { Loader2, Sun } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { KIT_CATEGORIES, type KitCategory } from "@/lib/kits/calc";
import { quoteMessageFor, quoteSummary, type QuoteKit } from "@/lib/kits/quote-message";

interface KitQuotePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Recebe o texto pronto do orçamento; quem chama coloca na caixa de mensagem. */
  onPick: (text: string) => void;
}

// Só as colunas que o texto usa: custo e margem não saem do banco aqui.
// A tabela só abre para owner/admin (RLS em 067_solar_kits).
const COLUMNS =
  "id, name, category, generation_kwh, power_kwp, inverter, inverter_kw, module_count, module_watts, structure, sale_price, installment_60x, quote_message";

type Row = QuoteKit & { id: string };

function toRow(r: Record<string, unknown>): Row {
  const n = (v: unknown) => (v == null ? null : Number(v));
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    category: (r.category === "hybrid" ? "hybrid" : "on_grid") as KitCategory,
    generation_kwh: n(r.generation_kwh),
    power_kwp: n(r.power_kwp),
    inverter: (r.inverter as string | null) ?? null,
    inverter_kw: n(r.inverter_kw),
    module_count: n(r.module_count),
    module_watts: n(r.module_watts),
    structure: (r.structure as string | null) ?? null,
    sale_price: n(r.sale_price),
    installment_60x: n(r.installment_60x),
    quote_message: (r.quote_message as string | null) ?? null,
  };
}

/**
 * Lista os kits ativos por linha (Kit solar, Kit solar híbrido). Tocar
 * num kit devolve o texto pronto do orçamento, que vai para a caixa de
 * mensagem para revisar antes de enviar. Não envia nada sozinho.
 */
export function KitQuotePicker({ open, onOpenChange, onPick }: KitQuotePickerProps) {
  const t = useTranslations("Inbox.composer");
  const { accountId } = useAuth();
  const [kits, setKits] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  // Linha escolhida (Kit solar / Kit solar híbrido): primeiro a linha, depois o kit.
  const [line, setLine] = useState<KitCategory>("on_grid");

  useEffect(() => {
    if (!open || !accountId) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga ao abrir
    setLoading(true);
    void (async () => {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from("solar_kits")
          .select(COLUMNS)
          .eq("account_id", accountId)
          .eq("active", true)
          .is("archived_at", null)
          .order("generation_kwh", { ascending: true, nullsFirst: false })
          .order("position", { ascending: true });
        if (error) console.error("kit quotes load:", error.message);
        if (!cancelled) {
          setKits((data ?? []).map((r) => toRow(r as Record<string, unknown>)));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, accountId]);

  const lines = KIT_CATEGORIES.filter((c) => kits.some((k) => k.category === c));
  const shownLine = lines.includes(line) ? line : (lines[0] ?? "on_grid");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("kitQuotes")}</DialogTitle>
          <DialogDescription>{t("kitQuotesHint")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : kits.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("kitQuotesEmpty")}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {lines.length > 1 && (
                <div className="flex gap-2" role="tablist">
                  {lines.map((category) => (
                    <button
                      key={category}
                      type="button"
                      role="tab"
                      aria-selected={category === shownLine}
                      onClick={() => setLine(category)}
                      className={
                        category === shownLine
                          ? "rounded-full border border-primary bg-primary/15 px-3 py-1.5 text-sm font-medium text-foreground"
                          : "rounded-full border border-border bg-muted/40 px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
                      }
                    >
                      {t(category === "hybrid" ? "kitLineHybrid" : "kitLineOnGrid")}
                    </button>
                  ))}
                </div>
              )}
              {[shownLine].map((category) => {
                const list = kits.filter((k) => k.category === category);
                return (
                  <section key={category}>
                    <ul className="flex flex-col gap-1">
                      {list.map((kit) => (
                        <li key={kit.id}>
                          <button
                            type="button"
                            onClick={() => onPick(quoteMessageFor(kit))}
                            className="flex w-full items-start gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-left hover:border-primary/50 hover:bg-muted"
                          >
                            <Sun className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-foreground">
                                {kit.name}
                              </span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {quoteSummary(kit) || t("kitQuoteNoPrice")}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
