import { activeNavId, NAV_ITEMS } from "./nav";

/**
 * Which way a navigation moves (A-102), named as a view-transition type so
 * the page change can show it (`::view-transition-*(.nav-forward)` and the
 * rest in globals.css):
 *
 * - forward: deeper, into a record (a row, a link in the page);
 * - back: up again (a back link, a breadcrumb, a destination's own tab while
 *   inside it);
 * - lateral-left / lateral-right: to another destination, from the side it
 *   sits on in the navigation.
 *
 * `null` when there is nothing to show (the same page, or a page the
 * navigation does not know); the page change then keeps its plain fade.
 */
export type NavTransition =
  "nav-forward" | "nav-back" | "nav-lateral-left" | "nav-lateral-right";

/** How the person moved: a navigation tab, a link in the page, or a way back. */
export type NavVia = "nav" | "content" | "back";

function pathOf(href: string): string {
  const path = href.split(/[?#]/, 1)[0] || "/";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function depth(path: string): number {
  return path.split("/").filter(Boolean).length;
}

export function navTransition(
  from: string,
  to: string,
  via: NavVia = "content",
): NavTransition | null {
  const a = pathOf(from);
  const b = pathOf(to);
  if (a === b) return null;
  if (via === "back") return "nav-back";
  const fromDest = activeNavId(a);
  const toDest = activeNavId(b);
  if (via === "nav") {
    if (!fromDest || !toDest) return null;
    // A destination's own tab, pressed from inside it, goes back to its top.
    if (fromDest === toDest) return "nav-back";
    const order = (id: string) => NAV_ITEMS.findIndex((item) => item.id === id);
    return order(toDest) > order(fromDest)
      ? "nav-lateral-right"
      : "nav-lateral-left";
  }
  // A link in the page: up within the same destination is back, else deeper.
  if (fromDest && fromDest === toDest && depth(b) < depth(a)) return "nav-back";
  return "nav-forward";
}

/** The `transitionTypes` a Link or router.push takes for a move. */
export function transitionTypes(
  from: string,
  to: string,
  via: NavVia = "content",
): string[] | undefined {
  const type = navTransition(from, to, via);
  return type ? [type] : undefined;
}
