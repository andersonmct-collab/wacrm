"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DollarSign, Pencil, Plus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";
import { DealForm } from "@/components/pipelines/deal-form";
import type { Contact, Deal, Pipeline, PipelineStage } from "@/types";

/**
 * PontuAll: negócios do contato dentro da conversa.
 *
 * - Trocar a etapa direto no card (lista de etapas), sem sair da conversa.
 *   Ao mover um lead de anúncio para Qualificado / Proposta enviada /
 *   Ganho, o CRM avisa a Meta sozinho (API de Conversões).
 * - Tocar no lápis abre o formulário completo (valor, título, notas,
 *   ganho/perdido).
 * - "Novo negócio" cria o card já ligado a este contato.
 */
export function ContactDealsSection({
  contact,
  deals,
  onChanged,
}: {
  contact: Contact;
  deals: Deal[];
  onChanged: () => void;
}) {
  const t = useTranslations("Inbox.sidebar");
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Deal | null>(null);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    Promise.all([
      supabase.from("pipelines").select("*").order("created_at"),
      supabase.from("pipeline_stages").select("*").order("position"),
    ]).then(([p, s]) => {
      if (cancelled) return;
      setPipelines((p.data ?? []) as Pipeline[]);
      setStages((s.data ?? []) as PipelineStage[]);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const stagesOf = useCallback(
    (pipelineId: string) => stages.filter((s) => s.pipeline_id === pipelineId),
    [stages],
  );

  const formPipelineId = editing?.pipeline_id ?? pipelines[0]?.id ?? "";
  const formStages = useMemo(() => stagesOf(formPipelineId), [stagesOf, formPipelineId]);

  const changeStage = useCallback(
    async (deal: Deal, stageId: string) => {
      if (stageId === deal.stage_id) return;
      setSavingId(deal.id);
      const { error } = await createClient()
        .from("deals")
        .update({ stage_id: stageId })
        .eq("id", deal.id);
      setSavingId(null);
      if (error) {
        toast.error(t("dealUpdateFailed"));
        return;
      }
      const name = stages.find((s) => s.id === stageId)?.name ?? "";
      toast.success(t("dealMoved", { stage: name }));
      onChanged();
    },
    [onChanged, stages, t],
  );

  const openNew = () => {
    if (!pipelines.length) {
      toast.error(t("noPipeline"));
      return;
    }
    setEditing(null);
    setFormOpen(true);
  };

  return (
    <div>
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <DollarSign className="h-3 w-3" />
          {t("deals")}
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
        >
          <Plus className="h-3 w-3" />
          {t("newDeal")}
        </button>
      </div>

      <div className="mt-2 space-y-2">
        {deals.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">{t("noDeals")}</p>
        ) : (
          deals.map((deal) => {
            const options = stagesOf(deal.pipeline_id);
            const color = deal.stage?.color ?? "#64748b";
            return (
              <div key={deal.id} className="rounded-lg bg-muted px-3 py-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 text-sm font-medium text-foreground">
                    {deal.title}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(deal);
                      setFormOpen(true);
                    }}
                    aria-label={t("editDeal")}
                    className="shrink-0 rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="shrink-0">
                    {deal.currency === "BRL" ? "R$ " : `${deal.currency ?? ""} `}
                    {Number(deal.value ?? 0).toLocaleString("pt-BR")}
                    {deal.status === "won" && ` · ${t("won")}`}
                    {deal.status === "lost" && ` · ${t("lost")}`}
                  </span>
                  <div className="flex min-w-0 items-center gap-1">
                    {savingId === deal.id && <Loader2 className="h-3 w-3 animate-spin" />}
                    <select
                      value={deal.stage_id}
                      disabled={savingId === deal.id || options.length === 0}
                      onChange={(e) => void changeStage(deal, e.target.value)}
                      aria-label={t("stage")}
                      className="max-w-[9.5rem] truncate rounded-full border-0 px-2 py-0.5 text-[11px] font-medium outline-none focus:ring-1 focus:ring-primary"
                      style={{ backgroundColor: `${color}26`, color }}
                    >
                      {options.map((s) => (
                        <option key={s.id} value={s.id} className="bg-popover text-popover-foreground">
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {formPipelineId && (
        <DealForm
          open={formOpen}
          onOpenChange={setFormOpen}
          deal={editing}
          pipelineId={formPipelineId}
          stages={formStages}
          defaultContact={editing ? null : contact}
          onSaved={() => {
            setFormOpen(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
