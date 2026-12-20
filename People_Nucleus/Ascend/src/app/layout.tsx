import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk, IBM_Plex_Mono } from "next/font/google";
import Script from "next/script";
import "./globals.css";

/* Three type roles, each with one job. All self-hosted and subsetted by
   next/font — no CDN request, no layout shift, and no npm dependency. */

/** UI role — every piece of interface text, body copy and control.
 *  A humanist grotesque with a large x-height, so the 13px support step
 *  stays readable in the dense rows this product is mostly made of. */
const hanken = Hanken_Grotesk({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-hanken",
  // System stack takes over if the font cannot be fetched, and the metrics are
  // close enough that the fallback does not shift the layout.
  fallback: ["-apple-system", "BlinkMacSystemFont", "Segoe UI", "system-ui", "sans-serif"],
});

/** Display role — page subjects and section headings. Used with restraint:
 *  narrow enough that a long heading still sets on one line, and
 *  characterful enough that the platform does not sound like a template. */
const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-bricolage",
  fallback: ["Hanken Grotesk", "ui-sans-serif", "system-ui", "sans-serif"],
});

/** Data role — figures only: levels, scores, durations, counts, percentages. */
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-plex-mono",
  weight: ["400", "500"],
  fallback: ["ui-monospace", "SF Mono", "Menlo", "Consolas", "monospace"],
});

export const metadata: Metadata = {
  title: {
    default: "Ascend — AI Learning Experience Platform",
    template: "%s · Ascend",
  },
  description:
    "Measure capability, generate a personalised learning journey, deliver it, and adapt as evidence arrives. Built on a role-based functional competency model.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Dark is the product's default, so it is the unqualified value. These were
  // still the pre-palette teal greens until now.
  themeColor: "#060609",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${hanken.variable} ${bricolage.variable} ${plexMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/* Applies the theme before first paint so there is no flash.
            Dark is the default: nothing stored resolves to dark, an explicit
            'light' or 'dark' wins, and 'system' leaves the element un-stamped
            so the prefers-color-scheme query takes over. */}
        <Script
          id="ascend-theme"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html:
              `try{var t=localStorage.getItem('ascend-theme');` +
              `if(t!=='system'){document.documentElement.dataset.theme=t==='light'?'light':'dark'}` +
              `}catch(e){document.documentElement.dataset.theme='dark'}`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
