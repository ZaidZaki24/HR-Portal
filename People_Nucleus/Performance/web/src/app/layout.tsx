import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";

import { Aurora } from "@/components/visuals/aurora";
import { VisualDefs } from "@/components/visuals/visual-defs";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

import "./globals.css";

// Font files are kept in the repo (src/app/fonts, SIL Open Font License), so
// builds inside Jazz's network need no access to Google Fonts. Manrope for
// the interface (A-79); Geist Mono for codes and references.
const manrope = localFont({
  src: "./fonts/Manrope-Variable.woff2",
  variable: "--font-sans",
  weight: "200 800",
});

const geistMono = localFont({
  src: "./fonts/GeistMono-Variable.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "JazzWorld Nucleus",
  description: "Goals, KPIs and scorecards for JazzWorld",
};

// The canvas colours of globals.css (--background); a meta tag cannot read a
// CSS variable, so they are repeated here.
const CANVAS = { light: "#eef1f5", dark: "#0b0d12" } as const;

/**
 * The page may run under a phone's notch and home bar (the bars pad
 * themselves with env(safe-area-inset-*)); the keyboard shrinks the layout
 * rather than covering it; the browser's bar takes the theme's canvas.
 */
export async function generateViewport(): Promise<Viewport> {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return {
    viewportFit: "cover",
    interactiveWidget: "resizes-content",
    themeColor:
      theme === "system"
        ? [
            { media: "(prefers-color-scheme: light)", color: CANVAS.light },
            { media: "(prefers-color-scheme: dark)", color: CANVAS.dark },
          ]
        : CANVAS[theme],
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The person's theme is read on the server, so the first paint is right.
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang="en"
      data-theme={theme}
      suppressHydrationWarning
      className={`${manrope.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <VisualDefs />
        <Aurora />
        {children}
      </body>
    </html>
  );
}
