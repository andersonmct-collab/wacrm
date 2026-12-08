import type { MetadataRoute } from "next";

/**
 * PontuAll: manifesto do app instalável (PWA).
 *
 * Com ele o Chrome do Android oferece "Instalar app": o CRM ganha ícone
 * na tela inicial, abre em tela cheia (sem barra do navegador) direto na
 * caixa de entrada e pode receber notificações push pelo service worker
 * em /sw.js.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/inbox",
    name: "PontuAll CRM",
    short_name: "PontuAll",
    description: "Conversas do WhatsApp da PontuAll Energia Solar",
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b4080",
    theme_color: "#0c3e80",
    lang: "pt-BR",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon-192-v2.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512-v2.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icon-maskable-512-v2.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Conversas",
        short_name: "Conversas",
        url: "/inbox",
        icons: [{ src: "/icon-192-v2.png", sizes: "192x192" }],
      },
    ],
  };
}
