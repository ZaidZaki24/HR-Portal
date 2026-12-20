// Local (vendored) fonts — the build environment has no egress, so next/font/google
// (which downloads at build time) can't be used. The .woff2 files live in
// src/app/fonts/ and ship in the build context.
//
// JazzWorld brand type: headings in Lato, body in Calibri. Calibri is a
// Microsoft font we can't ship, so the stack asks for the installed Calibri
// first and falls back to Carlito — metric-compatible, so text sets the same.
import localFont from "next/font/local";

export const body = localFont({
  src: [
    { path: "../app/fonts/Carlito-400.woff2", weight: "400", style: "normal" },
    { path: "../app/fonts/Carlito-400-italic.woff2", weight: "400", style: "italic" },
    { path: "../app/fonts/Carlito-700.woff2", weight: "700", style: "normal" },
    { path: "../app/fonts/Carlito-700-italic.woff2", weight: "700", style: "italic" },
  ],
  variable: "--font-body",
  display: "swap",
});

export const mono = localFont({
  src: "../app/fonts/JetBrainsMono.woff2",
  variable: "--font-mono",
  weight: "100 800",
  display: "swap",
});

// Headings, page titles and the display class.
export const display = localFont({
  src: [
    { path: "../app/fonts/Lato-400.woff2", weight: "400", style: "normal" },
    { path: "../app/fonts/Lato-700.woff2", weight: "700", style: "normal" },
    { path: "../app/fonts/Lato-900.woff2", weight: "900", style: "normal" },
  ],
  variable: "--font-display",
  display: "swap",
});
