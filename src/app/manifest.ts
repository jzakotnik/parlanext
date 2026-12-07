import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Dein Anfrage-Buddy",
    short_name: "Dein Anfrage-Buddy",
    description: "Prüfen, ob eine parlamentarische Anfrage schon einmal von der Bundesregierung beantwortet wurde.",
    lang: "de",
    start_url: "/",
    display: "standalone",
    background_color: "#eef3fb",
    theme_color: "#062254",
    icons: [
      { src: "/icon-192.png?v=buddy-1", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png?v=buddy-1", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png?v=buddy-1", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
