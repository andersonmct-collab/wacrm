"use client";

import { useState } from "react";
import { Bell, Download, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { usePushSetup } from "@/hooks/use-push-setup";

const DISMISS_KEY = "pontuall.push-banner-dismissed";

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * PontuAll: faixa no topo do CRM convidando a instalar o app e ativar as
 * notificações neste aparelho. Some quando já está tudo ativo ou quando
 * o usuário fecha (fica em Configurações → Perfil).
 */
export function PushPromptBanner() {
  const p = usePushSetup();
  const [dismissed, setDismissed] = useState(readDismissed);

  const needsPush = p.support === "supported" && !p.subscribed && p.permission !== "denied";
  const needsInstall = !p.standalone && p.installable;
  if (p.loading || dismissed || (!needsPush && !needsInstall)) return null;

  const close = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // sem localStorage: só esconde nesta visita
    }
  };

  return (
    <div className="mb-4 flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-sm">
      <Bell className="size-4 shrink-0 text-primary" />
      <p className="min-w-0 flex-1 text-foreground">
        {needsPush
          ? "Receba aviso no celular quando chegar mensagem e quando a IA chamar você."
          : "Instale o CRM como app no seu celular."}
      </p>
      {needsInstall && (
        <Button size="sm" variant={needsPush ? "outline" : "default"} onClick={() => void p.install()}>
          <Download className="size-4" />
          Instalar
        </Button>
      )}
      {needsPush && (
        <Button size="sm" disabled={p.busy} onClick={() => void p.enable(true)}>
          Ativar
        </Button>
      )}
      <button
        type="button"
        onClick={close}
        aria-label="Fechar"
        className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
