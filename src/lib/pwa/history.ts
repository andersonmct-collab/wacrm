"use client";

/**
 * PontuAll: helpers do botão "voltar" do Android no app instalável.
 *
 * Usa a Navigation API (Chrome/Android) para saber a posição da página
 * atual no histórico desta aba: índice 0 = apertar voltar fecha o app.
 * Sem a API (navegadores antigos), devolve null e o comportamento padrão
 * do navegador continua valendo.
 */

interface NavigationLike {
  currentEntry?: { index: number } | null;
}

export function historyIndex(): number | null {
  if (typeof window === "undefined") return null;
  const nav = (window as Window & { navigation?: NavigationLike }).navigation;
  const index = nav?.currentEntry?.index;
  return typeof index === "number" && index >= 0 ? index : null;
}

/**
 * Cria uma entrada extra no histórico com a MESMA URL. O voltar do
 * celular consome essa entrada em vez de sair da página/app. O
 * pushState do Next copia o estado interno do roteador, então o
 * roteador continua funcionando normalmente.
 */
export function pushHistoryTrap(): void {
  window.history.pushState(null, "", window.location.href);
}
