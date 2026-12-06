"use client";

/**
 * PontuAll: lado do navegador das notificações push (PWA).
 * Registra o service worker (/sw.js), inscreve/desinscreve este
 * aparelho e conversa com /api/push/subscription.
 */

export type PushSupport = "supported" | "unsupported" | "needs-install";

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  const hasApis =
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (hasApis) return "supported";
  // iPhone só libera push com o app instalado na tela inicial.
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return isIos && "serviceWorker" in navigator ? "needs-install" : "unsupported";
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  } catch (err) {
    console.warn("[push] service worker não registrou:", err);
    return null;
  }
}

async function readyRegistration(): Promise<ServiceWorkerRegistration | null> {
  const reg = (await navigator.serviceWorker.getRegistration("/")) ?? (await registerServiceWorker());
  if (!reg) return null;
  return navigator.serviceWorker.ready;
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export interface PushState {
  subscribed: boolean;
  notifyAll: boolean;
  permission: NotificationPermission;
}

export async function getPushState(): Promise<PushState> {
  const permission = Notification.permission;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return { subscribed: false, notifyAll: true, permission };
  const res = await fetch(
    `/api/push/subscription?endpoint=${encodeURIComponent(sub.endpoint)}`,
  );
  if (!res.ok) return { subscribed: false, notifyAll: true, permission };
  const data = (await res.json()) as { subscribed: boolean; notifyAll: boolean };
  // Inscrição existe no navegador mas sumiu do servidor (ex.: outro
  // login neste aparelho): trata como não inscrito.
  return { subscribed: data.subscribed, notifyAll: data.notifyAll, permission };
}

export async function subscribePush(notifyAll: boolean): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return { subscribed: false, notifyAll, permission };

  const reg = await readyRegistration();
  if (!reg) throw new Error("Service worker indisponível");

  const keyRes = await fetch("/api/push/subscription");
  if (!keyRes.ok) throw new Error("Não foi possível obter a chave");
  const { publicKey } = (await keyRes.json()) as { publicKey: string };
  const appKey = urlBase64ToUint8Array(publicKey);

  let sub = await reg.pushManager.getSubscription();
  // Se a chave do servidor mudou, a inscrição antiga não serve mais.
  if (sub) {
    const current = sub.options.applicationServerKey;
    const same =
      current &&
      new Uint8Array(current).length === appKey.length &&
      new Uint8Array(current).every((b, i) => b === appKey[i]);
    if (!same) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
  }

  const res = await fetch("/api/push/subscription", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: sub.toJSON(), notifyAll }),
  });
  if (!res.ok) throw new Error("Não foi possível salvar a inscrição");
  return { subscribed: true, notifyAll, permission };
}

export async function setPushNotifyAll(notifyAll: boolean): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await fetch("/api/push/subscription", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint, notifyAll }),
  });
}

export async function unsubscribePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await fetch("/api/push/subscription", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: sub.endpoint }),
  });
  await sub.unsubscribe();
}

export async function sendTestPush(): Promise<number> {
  const res = await fetch("/api/push/test", { method: "POST" });
  if (!res.ok) return 0;
  return ((await res.json()) as { sent: number }).sent;
}

// ------------------------------------------------------------------
// Instalação (Android/Chrome): guarda o evento beforeinstallprompt para
// o botão "Instalar app" usar depois.
// ------------------------------------------------------------------

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredInstall: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

export function captureInstallPrompt(e: Event): void {
  e.preventDefault();
  deferredInstall = e as BeforeInstallPromptEvent;
  installListeners.forEach((fn) => fn());
}

export function clearInstallPrompt(): void {
  deferredInstall = null;
  installListeners.forEach((fn) => fn());
}

export function canInstall(): boolean {
  return deferredInstall !== null;
}

export function subscribeInstall(fn: () => void): () => void {
  installListeners.add(fn);
  return () => installListeners.delete(fn);
}

export async function promptInstall(): Promise<boolean> {
  if (!deferredInstall) return false;
  const ev = deferredInstall;
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  clearInstallPrompt();
  return outcome === "accepted";
}
