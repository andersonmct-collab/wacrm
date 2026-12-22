"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

/**
 * PontuAll: estado "fora das automações" de um contato (migration 071).
 *
 * Várias partes da tela mostram o mesmo contato (cabeçalho da conversa,
 * faixa acima do campo de mensagem, painel do contato). Quando uma delas
 * muda o estado, avisa as outras por um evento da janela, assim tudo
 * fica igual sem recarregar.
 */
const EVENT = "pontuall:contact-opt-out";

interface OptOutEventDetail {
  contactId: string;
  optedOut: boolean;
}

export function useContactOptOut(
  contactId: string | null | undefined,
  initial: boolean | null | undefined,
) {
  const [optedOut, setOptedOut] = useState(initial === true);
  const [busy, setBusy] = useState(false);

  // Re-semeia quando troca de contato ou o valor vindo do banco muda.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOptedOut(initial === true);
  }, [contactId, initial]);

  useEffect(() => {
    if (!contactId) return;
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<OptOutEventDetail>).detail;
      if (detail?.contactId === contactId) setOptedOut(detail.optedOut);
    };
    window.addEventListener(EVENT, onEvent);
    return () => window.removeEventListener(EVENT, onEvent);
  }, [contactId]);

  const setOptOut = useCallback(
    async (next: boolean) => {
      if (!contactId) return;
      setBusy(true);
      try {
        const res = await fetch(`/api/contacts/${contactId}/automations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ opted_out: next }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          toast.error(j?.error ?? "Não foi possível atualizar o contato.");
          return;
        }
        setOptedOut(next);
        window.dispatchEvent(
          new CustomEvent<OptOutEventDetail>(EVENT, {
            detail: { contactId, optedOut: next },
          }),
        );
        toast.success(
          next
            ? "Contato fora das automações. Ele não recebe mais mensagens automáticas."
            : "Automações reativadas para este contato.",
        );
      } catch {
        toast.error("Não foi possível conectar ao servidor.");
      } finally {
        setBusy(false);
      }
    },
    [contactId],
  );

  return { optedOut, busy, setOptOut };
}
