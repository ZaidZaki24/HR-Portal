/**
 * Pure helpers for "where was this opened from" links (see nav-context.ts).
 * Kept free of React so they can be tested with plain node.
 */

/** A same-site path, or null. "//host" and "/\\host" are other sites. */
export function safeFrom(raw: string | null | undefined): string | null {
  const v = String(raw || "");
  return /^\/(?![/\\])/.test(v) ? v : null;
}

/** Add where a link was opened from (and how to name it) to its address. */
export function withFrom(href: string, from: string | null | undefined, label?: string | null): string {
  const f = safeFrom(from);
  if (!f) return href;
  const [path, query = ""] = href.split("?");
  const sp = new URLSearchParams(query);
  sp.set("from", f);
  if (label) sp.set("fromLabel", label.slice(0, 80)); else sp.delete("fromLabel");
  return `${path}?${sp.toString()}`;
}
