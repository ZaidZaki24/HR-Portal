/*
 * The fonts ship with the app rather than being fetched from Google.
 *
 * next/font/google downloads the files during `next build`, which fails on a
 * build host with no internet — and the strict CSP forbids external font hosts
 * at runtime anyway. These are the same two families, latin subset, variable
 * weights, served from our own origin.
 */
import localFont from "next/font/local";

export const inter = localFont({
  src: "../fonts/inter-latin.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "swap",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

export const mono = localFont({
  src: "../fonts/jetbrains-mono-latin.woff2",
  weight: "100 800",
  variable: "--font-mono",
  display: "swap",
  fallback: ["ui-monospace", "monospace"],
});
