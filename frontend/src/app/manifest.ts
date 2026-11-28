import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Jakkar ERP",
    short_name: "Jakkar ERP",
    description: "Distribution management system",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#F7F6F6",
    theme_color: "#D00000",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
