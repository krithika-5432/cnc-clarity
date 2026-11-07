import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";

import { Providers } from "@/components/providers";
import "@/styles/globals.css";

// Space Mono is self-hosted from @fontsource (SIL OFL 1.1); see docs/ASSETS.md.
const spaceMono = localFont({
  src: [
    { path: "../../node_modules/@fontsource/space-mono/files/space-mono-latin-400-normal.woff2", weight: "400" },
    { path: "../../node_modules/@fontsource/space-mono/files/space-mono-latin-700-normal.woff2", weight: "700" },
  ],
  variable: "--font-space-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "CNC Clarity - CNC fault intelligence", template: "%s | CNC Clarity" },
  description:
    "CNC Clarity explains CNC controller alarms from manufacturer manuals with page citations, alongside your recorded fault history and maintenance trends.",
  metadataBase: new URL(process.env.WEB_ORIGIN ?? "http://localhost:3000"),
  robots: { index: true, follow: true },
};

export const viewport: Viewport = { themeColor: "#1F1D1E", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" className={spaceMono.variable} suppressHydrationWarning>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:bg-accent focus:px-3 focus:py-2 focus:text-white">
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
