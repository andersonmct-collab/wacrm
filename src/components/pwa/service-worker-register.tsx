"use client";

import { useEffect } from "react";
import {
  captureInstallPrompt,
  clearInstallPrompt,
  registerServiceWorker,
} from "@/lib/push/client";

/**
 * PontuAll: registra o service worker (/sw.js) em todas as páginas e
 * guarda o convite de instalação do Chrome para o botão "Instalar app".
 * Não desenha nada.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    void registerServiceWorker();
    window.addEventListener("beforeinstallprompt", captureInstallPrompt);
    window.addEventListener("appinstalled", clearInstallPrompt);
    return () => {
      window.removeEventListener("beforeinstallprompt", captureInstallPrompt);
      window.removeEventListener("appinstalled", clearInstallPrompt);
    };
  }, []);
  return null;
}
