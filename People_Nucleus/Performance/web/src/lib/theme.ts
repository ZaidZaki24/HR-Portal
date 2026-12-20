/**
 * Light, dark or the system's choice (A-79). The choice lives in a cookie so
 * the server renders the right theme first time, with no flash and no
 * library: the root layout copies it onto <html data-theme>. Dark until the
 * person chooses otherwise (A-83).
 */

export type ThemeChoice = "light" | "dark" | "system";

export const THEME_COOKIE = "pe-theme";

const CHOICES: readonly ThemeChoice[] = ["light", "dark", "system"];

export function parseTheme(value: string | undefined | null): ThemeChoice {
  return CHOICES.includes(value as ThemeChoice)
    ? (value as ThemeChoice)
    : "dark";
}

/** What the person sees now, with "system" resolved. */
export function resolvedTheme(
  choice: ThemeChoice,
  systemDark: boolean,
): "light" | "dark" {
  if (choice === "system") return systemDark ? "dark" : "light";
  return choice;
}

/** The toggle flips what is on screen, and remembers it explicitly. */
export function toggledTheme(
  choice: ThemeChoice,
  systemDark: boolean,
): "light" | "dark" {
  return resolvedTheme(choice, systemDark) === "dark" ? "light" : "dark";
}

/** A year-long cookie, readable by the server on the next request. */
export function themeCookie(choice: ThemeChoice): string {
  return `${THEME_COOKIE}=${choice}; path=/; max-age=31536000; samesite=lax`;
}
