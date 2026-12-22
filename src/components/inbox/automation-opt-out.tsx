"use client";

import { BellOff, BellRing, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useContactOptOut } from "@/hooks/use-contact-opt-out";

/**
 * PontuAll: botão "Não receber automações" (migration 071).
 *
 * Desligado → nada automático vai para o contato (IA, acompanhamentos,
 * retomadas, fluxos, automações, disparos). A equipe continua podendo
 * responder à mão. O mesmo botão reativa.
 */
export function AutomationOptOutButton({
  contactId,
  optedOut: initial,
  variant = "compact",
  className,
}: {
  contactId: string;
  optedOut?: boolean | null;
  /** compact = ícone + texto curto (cabeçalho); full = largura toda (painel). */
  variant?: "compact" | "full";
  className?: string;
}) {
  const { optedOut, busy, setOptOut } = useContactOptOut(contactId, initial);

  const onClick = () => {
    if (busy) return;
    if (!optedOut) {
      const ok = window.confirm(
        "Tirar este contato das automações?\n\nA IA, os acompanhamentos, as retomadas e os disparos em massa param de mandar mensagem pra ele. Tu ainda pode responder à mão.",
      );
      if (!ok) return;
    }
    void setOptOut(!optedOut);
  };

  const Icon = busy ? Loader2 : optedOut ? BellRing : BellOff;
  const label = optedOut ? "Reativar automações" : "Não receber automações";
  const shortLabel = optedOut ? "Reativar" : "Sem automações";

  if (variant === "full") {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        data-testid="automation-opt-out-button"
        className={cn(
          "inline-flex w-full items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors disabled:opacity-60",
          optedOut
            ? "border-border bg-card text-foreground hover:bg-muted"
            : "border-red-300 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300",
          className,
        )}
      >
        <Icon className={cn("h-4 w-4", busy && "animate-spin")} />
        {label}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={label}
      aria-label={label}
      data-testid="automation-opt-out-button"
      className={cn(
        "inline-flex h-7 items-center justify-center gap-1 rounded-md px-2 text-xs transition-colors disabled:opacity-60",
        optedOut
          ? "bg-red-100 text-red-700 hover:bg-red-200 dark:bg-red-950/50 dark:text-red-300"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      <Icon className={cn("h-3.5 w-3.5", busy && "animate-spin")} />
      <span className="hidden md:inline">{shortLabel}</span>
    </button>
  );
}

/**
 * Faixa acima do campo de mensagem quando o contato está fora das
 * automações. Some quando ele volta a receber.
 */
export function AutomationOptOutBanner({
  contactId,
  optedOut: initial,
}: {
  contactId: string;
  optedOut?: boolean | null;
}) {
  const { optedOut, busy, setOptOut } = useContactOptOut(contactId, initial);
  if (!optedOut) return null;
  return (
    <div
      data-testid="automation-opt-out-banner"
      className="flex items-center gap-3 border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 sm:px-4 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
    >
      <BellOff className="h-4 w-4 flex-shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Contato fora das automações</p>
        <p className="text-red-700/80 dark:text-red-300/80">
          A IA, os acompanhamentos e os disparos não mandam nada pra ele. Tu
          ainda pode responder à mão.
        </p>
      </div>
      <button
        type="button"
        onClick={() => void setOptOut(false)}
        disabled={busy}
        className="inline-flex flex-shrink-0 items-center gap-1 rounded-md border border-red-300 bg-card px-2.5 py-1 font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60 dark:border-red-900"
      >
        {busy ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <BellRing className="h-3 w-3" />
        )}
        Reativar
      </button>
    </div>
  );
}

/** Esconde o filho (ex.: faixa da IA) enquanto o contato está fora. */
export function HideWhenOptedOut({
  contactId,
  optedOut: initial,
  children,
}: {
  contactId: string;
  optedOut?: boolean | null;
  children: React.ReactNode;
}) {
  const { optedOut } = useContactOptOut(contactId, initial);
  if (optedOut) return null;
  return <>{children}</>;
}

/** Ícone pequeno na lista de conversas para contato fora das automações. */
export function AutomationOptOutListIcon({
  contactId,
  optedOut: initial,
}: {
  contactId: string;
  optedOut?: boolean | null;
}) {
  const { optedOut } = useContactOptOut(contactId, initial);
  if (!optedOut) return null;
  return (
    <span title="Fora das automações" aria-label="Fora das automações">
      <BellOff className="h-3 w-3 shrink-0 text-red-500" />
    </span>
  );
}
