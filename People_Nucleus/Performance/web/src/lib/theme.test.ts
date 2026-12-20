import { describe, expect, it } from "vitest";

import {
  parseTheme,
  resolvedTheme,
  themeCookie,
  THEME_COOKIE,
  toggledTheme,
} from "./theme";

describe("theme choice", () => {
  it("reads the three choices and starts dark (A-83)", () => {
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("system")).toBe("system");
    expect(parseTheme(undefined)).toBe("dark");
    expect(parseTheme("purple")).toBe("dark");
  });

  it("resolves the system choice from the operating system", () => {
    expect(resolvedTheme("system", true)).toBe("dark");
    expect(resolvedTheme("system", false)).toBe("light");
    expect(resolvedTheme("light", true)).toBe("light");
  });

  it("the toggle flips what is on screen", () => {
    expect(toggledTheme("system", true)).toBe("light");
    expect(toggledTheme("system", false)).toBe("dark");
    expect(toggledTheme("dark", false)).toBe("light");
    expect(toggledTheme("light", true)).toBe("dark");
  });

  it("writes a cookie the server can read", () => {
    expect(themeCookie("dark")).toContain(`${THEME_COOKIE}=dark`);
    expect(themeCookie("dark")).toContain("path=/");
  });
});
