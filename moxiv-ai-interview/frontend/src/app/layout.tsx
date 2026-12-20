import type { Metadata } from "next";
import { headers } from "next/headers";
import { inter, mono } from "@/lib/fonts";
import { Providers } from "@/components/providers";
import { cn } from "@/lib/utils";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "AI Interview",
    template: "%s · AI Interview",
  },
  description: "Take your AI interview online.",
  icons: { icon: "/favicon.svg" },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The per-request CSP nonce from middleware.ts. Reading it also renders every
  // page per request, which is what lets Next stamp the nonce onto its scripts.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={cn(inter.variable, mono.variable, "font-sans")}>
        <Providers nonce={nonce}>{children}</Providers>
      </body>
    </html>
  );
}
