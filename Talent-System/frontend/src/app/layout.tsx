import type { Metadata } from "next";
import { headers } from "next/headers";
import { body, mono, display } from "@/lib/fonts";
import { Providers } from "@/components/providers";
import { cn } from "@/lib/utils";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Nucleus",
    template: "%s · Nucleus",
  },
  description:
    "AI-driven technical interviewing & hiring operating system for enterprise talent teams.",
  icons: { icon: "/nucleus.jpeg" },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The per-request CSP nonce from middleware.ts. Reading it also renders every
  // page per request, which a nonce needs (a page built ahead of time would
  // carry a stale one and its scripts would be refused).
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={cn(body.variable, mono.variable, display.variable, "font-sans")}>
        <Providers nonce={nonce}>{children}</Providers>
      </body>
    </html>
  );
}
