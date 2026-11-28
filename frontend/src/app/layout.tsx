import type { Metadata, Viewport } from "next";
import { Lato, Lora } from "next/font/google";
import "./globals.css";

const lato = Lato({ subsets: ["latin"], weight: ["400", "700", "900"], variable: "--font-lato" });
const lora = Lora({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-lora" });

// Icons: src/app/favicon.ico, src/app/icon.svg and src/app/apple-icon.png are picked up automatically by Next.js
// and written into <head>; src/app/manifest.ts provides the web app manifest (public/icons/*).
export const metadata: Metadata = {
  title: { default: "Jakkar ERP", template: "%s · Jakkar ERP" },
  description: "Distribution management system",
  applicationName: "Jakkar ERP",
};

export const viewport: Viewport = { themeColor: "#D00000" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${lato.variable} ${lora.variable}`}>
      <body>{children}</body>
    </html>
  );
}
