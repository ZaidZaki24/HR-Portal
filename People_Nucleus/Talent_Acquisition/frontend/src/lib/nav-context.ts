"use client";

/**
 * Keeping people's place as they move around (review: opening a candidate from
 * a filtered list and coming back lost the filters, and the only way back was
 * the browser's Back button).
 *
 *   useUrlState  a page's filters live in the address (?job=…&stage=…), so the
 *                browser's Back button, a refresh and a shared link all show
 *                the same view.
 *   withFrom     a link that remembers where it was opened from:
 *                /candidates/c1?from=/candidates?job=j1&fromLabel=AI Engineer candidates
 *   useReturnTo  on the opened page, the way back: "Back to AI Engineer
 *                candidates", or a sensible default when opened directly.
 *
 * `from` is only ever a path inside Nucleus ("/..."), never another site.
 */
import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { safeFrom, withFrom } from "./nav-links";

export { safeFrom, withFrom };


/** The current address (path and query), for a link's `from`. */
export function hereUrl(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname + window.location.search;
}


/** The way back from this page: where it was opened from, else `fallback`. */
export function useReturnTo(fallback: { href: string; label: string }) {
  const [back, setBack] = React.useState(fallback);
  React.useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const from = safeFrom(sp.get("from"));
    if (from) setBack({ href: from, label: sp.get("fromLabel") || fallback.label });
  }, [fallback.href, fallback.label]); // eslint-disable-line react-hooks/exhaustive-deps
  return back;
}

/**
 * A page's filters kept in the address. Values equal to their default are left
 * out, so a clean list has a clean address. Updates replace the current entry
 * (filter changes don't pile up in Back history).
 */
export function useUrlState<T extends Record<string, string>>(defaults: T): [T, (patch: Partial<T>) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = React.useState<T>(defaults);
  const current = React.useRef<T>(defaults);
  const ready = React.useRef(false);
  React.useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const next = { ...defaults };
    for (const k of Object.keys(defaults)) {
      const v = sp.get(k);
      if (v != null) (next as Record<string, string>)[k] = v;
    }
    current.current = next;
    setState(next);
    ready.current = true;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const update = React.useCallback((patch: Partial<T>) => {
    const next = { ...current.current, ...patch } as T;
    current.current = next;
    setState(next);
    if (!ready.current) return;
    const sp = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(next)) {
      if (v === defaults[k] || v === "") sp.delete(k); else sp.set(k, v);
    }
    const q = sp.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
    // Keep the "Back to …" link in the side menu pointing at this exact view.
    setTimeout(() => window.dispatchEvent(new Event("nucleus:place")), 0);
  }, [pathname, router]); // eslint-disable-line react-hooks/exhaustive-deps
  return [state, update];
}

// ── The other area of Nucleus ───────────────────────────────────────────────
// The side menu shows one area at a time (Talent Acquisition, or Employee
// Lifecycle: Marketplace, Referral, Resignation). Its "Back to …" link returns
// to the exact page last open in the other area, filters included.
const PLACE_KEY = (area: string) => `nucleus:last-page:${area}`;

/** Remember the current page as the last one seen in its area. */
export function rememberPlace(area: "hiring" | "lifecycle") {
  try { sessionStorage.setItem(PLACE_KEY(area), hereUrl()); } catch { /* private mode */ }
}

/** The last page seen in an area, or `fallback`. */
export function lastPlace(area: "hiring" | "lifecycle", fallback: string): string {
  try { return safeFrom(sessionStorage.getItem(PLACE_KEY(area))) || fallback; } catch { return fallback; }
}
