"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { historyIndex, pushHistoryTrap } from "@/lib/pwa/history";

const HOME = "/dashboard";

/**
 * PontuAll: no celular, o "voltar" de qualquer menu leva primeiro ao
 * Dashboard; só no Dashboard o voltar fecha o app.
 *
 * Como funciona: quando a página atual é a primeira do histórico (o app
 * acabou de abrir em /inbox, ou por uma notificação) e não é o
 * Dashboard, cria uma entrada extra com a mesma URL. Se o usuário voltar
 * até a primeira entrada, troca ela pelo Dashboard. Não desenha nada.
 */
export function BackToDashboard() {
  const pathname = usePathname();
  const router = useRouter();

  // Planta a "trava" quando a página é a base do histórico.
  useEffect(() => {
    if (pathname === HOME) return;
    if (historyIndex() === 0) pushHistoryTrap();
  }, [pathname]);

  // Voltou até a base fora do Dashboard → vai para o Dashboard.
  useEffect(() => {
    const onPopState = () => {
      // Espera o roteador do Next processar o popstate primeiro.
      setTimeout(() => {
        if (historyIndex() === 0 && window.location.pathname !== HOME) {
          router.replace(HOME);
        }
      }, 0);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [router]);

  return null;
}
