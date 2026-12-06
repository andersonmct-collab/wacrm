"use client";

import { useCallback, useEffect, useRef } from "react";
import { historyIndex, pushHistoryTrap } from "@/lib/pwa/history";

/**
 * PontuAll: faz o botão "voltar" do celular fechar algo aberto na tela
 * (ex.: a conversa no Inbox) em vez de sair da página.
 *
 * Enquanto `open` for true, existe uma entrada extra no histórico. O
 * voltar consome essa entrada e chama `close`. Fechar pela interface
 * (flechinha de cima) deve usar o `requestClose` devolvido, que também
 * consome a entrada — assim o histórico não fica com sobras.
 */
export function useBackCloses(open: boolean, close: () => void): () => void {
  const trapIndexRef = useRef<number | null>(null);
  const trappedRef = useRef(false);
  const closeRef = useRef(close);

  useEffect(() => {
    closeRef.current = close;
  }, [close]);

  useEffect(() => {
    if (open && !trappedRef.current) {
      pushHistoryTrap();
      trappedRef.current = true;
      trapIndexRef.current = historyIndex();
    }
  }, [open]);

  useEffect(() => {
    const onPopState = () => {
      if (!trappedRef.current) return;
      const index = historyIndex();
      // Com a Navigation API: só fecha se saiu da entrada da trava.
      // Sem ela: qualquer voltar com a trava ativa fecha.
      if (index !== null && trapIndexRef.current !== null && index >= trapIndexRef.current) {
        return;
      }
      trappedRef.current = false;
      trapIndexRef.current = null;
      closeRef.current();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return useCallback(() => {
    const index = historyIndex();
    const onTrap =
      trappedRef.current && (index === null || index === trapIndexRef.current);
    if (onTrap) {
      // O popstate resultante chama close().
      window.history.back();
      return;
    }
    trappedRef.current = false;
    trapIndexRef.current = null;
    closeRef.current();
  }, []);
}
