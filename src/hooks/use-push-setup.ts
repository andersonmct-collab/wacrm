"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { writeBrowserNotifyPref } from "@/lib/notifications/browser-notify";
import {
  canInstall,
  getPushState,
  isStandalone,
  promptInstall,
  pushSupport,
  sendTestPush,
  setPushNotifyAll,
  subscribeInstall,
  subscribePush,
  unsubscribePush,
  type PushSupport,
} from "@/lib/push/client";

const DENIED_HINT =
  "As notificações estão bloqueadas. No Android: toque e segure o ícone do app → Informações do app → Notificações → Permitir. No navegador: cadeado ao lado do endereço → Permissões → Notificações.";

export interface PushSetup {
  support: PushSupport;
  loading: boolean;
  busy: boolean;
  subscribed: boolean;
  notifyAll: boolean;
  permission: NotificationPermission | "unsupported";
  standalone: boolean;
  installable: boolean;
  enable: (notifyAll?: boolean) => Promise<boolean>;
  disable: () => Promise<void>;
  changeNotifyAll: (value: boolean) => Promise<void>;
  test: () => Promise<void>;
  install: () => Promise<void>;
}

const noopSubscribe = () => () => {};
const unsupportedSnapshot = (): PushSupport => "unsupported";
const falseSnapshot = () => false;

function subscribeDisplayMode(onChange: () => void): () => void {
  const mq = window.matchMedia?.("(display-mode: standalone)");
  mq?.addEventListener("change", onChange);
  return () => mq?.removeEventListener("change", onChange);
}

async function loadInitialState(): Promise<{
  subscribed: boolean;
  notifyAll: boolean;
  permission: NotificationPermission;
} | null> {
  if (pushSupport() !== "supported") return null;
  try {
    return await getPushState();
  } catch {
    return { subscribed: false, notifyAll: true, permission: Notification.permission };
  }
}

export function usePushSetup(): PushSetup {
  const support = useSyncExternalStore(noopSubscribe, pushSupport, unsupportedSnapshot);
  const standalone = useSyncExternalStore(subscribeDisplayMode, isStandalone, falseSnapshot);
  const installable = useSyncExternalStore(subscribeInstall, canInstall, falseSnapshot);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [notifyAll, setNotifyAll] = useState(true);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(
    "unsupported",
  );

  useEffect(() => {
    let cancelled = false;
    loadInitialState().then((state) => {
      if (cancelled) return;
      if (state) {
        setSubscribed(state.subscribed);
        setNotifyAll(state.notifyAll);
        setPermission(state.permission);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = useCallback(
    async (wantAll: boolean = notifyAll) => {
      if (permission === "denied") {
        toast.error("Notificações bloqueadas", { description: DENIED_HINT });
        return false;
      }
      setBusy(true);
      try {
        const state = await subscribePush(wantAll);
        setPermission(state.permission);
        setSubscribed(state.subscribed);
        setNotifyAll(state.notifyAll);
        if (state.permission === "denied") {
          toast.error("Notificações bloqueadas", { description: DENIED_HINT });
          return false;
        }
        if (state.subscribed) {
          // O push substitui o aviso antigo "só com a aba aberta",
          // senão chegariam dois avisos iguais no computador.
          writeBrowserNotifyPref(false);
          toast.success("Notificações ativadas neste aparelho");
        }
        return state.subscribed;
      } catch (err) {
        console.error("[push] ativar:", err);
        toast.error("Não consegui ativar as notificações", {
          description: "Tente de novo em instantes.",
        });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [notifyAll, permission],
  );

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      await unsubscribePush();
      setSubscribed(false);
      toast.success("Notificações desativadas neste aparelho");
    } catch {
      toast.error("Não consegui desativar");
    } finally {
      setBusy(false);
    }
  }, []);

  const changeNotifyAll = useCallback(async (value: boolean) => {
    setNotifyAll(value);
    try {
      await setPushNotifyAll(value);
    } catch {
      setNotifyAll(!value);
      toast.error("Não consegui salvar");
    }
  }, []);

  const test = useCallback(async () => {
    setBusy(true);
    try {
      const sent = await sendTestPush();
      if (sent > 0) toast.success("Teste enviado — deve aparecer em alguns segundos");
      else toast.error("Nenhum aparelho recebeu. Desative e ative de novo.");
    } finally {
      setBusy(false);
    }
  }, []);

  const install = useCallback(async () => {
    const accepted = await promptInstall();
    if (accepted) toast.success("App instalado! Procure o ícone PontuAll na tela inicial.");
  }, []);

  return {
    support,
    loading,
    busy,
    subscribed,
    notifyAll,
    permission,
    standalone,
    installable,
    enable,
    disable,
    changeNotifyAll,
    test,
    install,
  };
}
