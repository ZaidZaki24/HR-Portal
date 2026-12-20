/**
 * What the voice assistant may do to the screen (A-87): open a page of the
 * portal, focus a person in the organisation graph, or open a form with the
 * person's words. The backend decides what to suggest; this allow-list is
 * the browser's own second check, so a stray or forged suggestion can only
 * ever open one of these pages, on this site, as the signed-in person.
 */

export type UiKind =
  | "open"
  | "focus_person"
  | "draft_kpi"
  | "give_feedback"
  | "book_check_in"
  | "show_card"
  | "dismiss"
  | "none";

export type UiAction = {
  kind: string;
  target?: string | null;
  words?: string | null;
};

const PAGES = [
  "/",
  "/team",
  "/organisation",
  "/scorecards",
  "/feedback",
  "/notifications",
  "/kpis/new",
  "/oversight",
  "/check-ins/new",
  // A-115: the CPO's Settings, where a refused change is made by hand.
  "/settings",
  // A-150: the ELT notes Finance sent (their text stays on screen).
  "/scorecards/forecast-notes",
  // A-161: the plan-year reward rules and the calculation checks (read only).
  "/reward-rules",
  "/reward-rules/checks",
  // A-173: Pay data, where reference files are loaded and checked.
  "/pay-data",
  // A-188: Pay (records, totals, holds), as the person may see it.
  "/pay",
  // A-200: Ratings (mine, people, the cycle, disputes), as the person may see them.
  "/ratings",
];

const PERSON_REF = /^[A-Za-z0-9_-]{1,64}$/;
const KPI_PAGE = /^\/kpis\/[0-9a-f-]{36}$/;
const SCORECARD_PAGE = /^\/scorecards\/[0-9a-f-]{36}$/;
const CHECK_IN_PAGE = /^\/check-ins\/[0-9a-f-]{36}$/;
const PLAN_YEAR_PAGE = /^\/reward-rules\/\d{4}$/;
// A-188: one benchmark version or commission list, as Pay data shows it.
const PAY_DATA_PAGE = /^\/pay-data\/(benchmarks|commission)\/[0-9a-f-]{36}$/;
// The one section a scorecard is opened at (A-150): its forecast.
const SCORECARD_SECTIONS = ["#forecast"];
// A-220: a person's past years from ENABLE, on My performance and Ratings.
const PAST_YEARS_PAGES = ["/", "/ratings"];
const WORDS_MAX = 2000;

/** The page path alone, if it is one the assistant may open. */
function allowedPath(target: string): string | null {
  if (
    !target.startsWith("/") ||
    target.startsWith("//") ||
    target.includes("..")
  ) {
    return null;
  }
  const url = new URL(target, "https://portal.invalid");
  if (url.origin !== "https://portal.invalid") return null;
  // A path the browser would rewrite ("/%2e%2e/settings") is refused, not
  // followed: only paths that read exactly as they are.
  if (url.pathname !== target.split(/[?#]/)[0]) return null;
  const page =
    PAGES.includes(url.pathname) ||
    KPI_PAGE.test(url.pathname) ||
    SCORECARD_PAGE.test(url.pathname) ||
    CHECK_IN_PAGE.test(url.pathname) ||
    PLAN_YEAR_PAGE.test(url.pathname) ||
    PAY_DATA_PAGE.test(url.pathname);
  if (!page) return null;
  const section =
    (SCORECARD_PAGE.test(url.pathname) &&
      SCORECARD_SECTIONS.includes(url.hash)) ||
    (PAST_YEARS_PAGES.includes(url.pathname) && url.hash === "#past-years")
      ? url.hash
      : "";
  return `${url.pathname}${url.search}${section}`;
}

function withYear(path: string, year: number | undefined): string {
  return year ? `${path}${path.includes("?") ? "&" : "?"}year=${year}` : path;
}

/** Where the screen goes for this action, or null to stay put. */
export function uiTarget(action: UiAction, planYear?: number): string | null {
  const target = (action.target ?? "").trim();
  const words = (action.words ?? "").trim().slice(0, WORDS_MAX);
  switch (action.kind) {
    case "open":
      return allowedPath(target);
    case "focus_person":
      return PERSON_REF.test(target)
        ? withYear(
            `/organisation?view=people&person=${encodeURIComponent(target)}`,
            planYear,
          )
        : null;
    case "draft_kpi": {
      const path = allowedPath(target || "/kpis/new");
      if (!path || !path.startsWith("/kpis/new") || !words) return null;
      return `${path}${path.includes("?") ? "&" : "?"}words=${encodeURIComponent(words)}`;
    }
    case "give_feedback":
      return PERSON_REF.test(target)
        ? `/feedback/new?about=${encodeURIComponent(target)}${
            words ? `&text=${encodeURIComponent(words)}` : ""
          }`
        : null;
    case "show_card":
      // The card itself shows in the dock; beside it, the item's own page
      // (a KPI, a scorecard, a check-in, the team, feedback or notifications).
      return words &&
        /^\/(kpis|scorecards|check-ins|team|feedback|notifications)(\/|\?|$)/.test(
          words,
        )
        ? allowedPath(words)
        : null;
    case "book_check_in":
      return PERSON_REF.test(target)
        ? `/check-ins/new?employee=${encodeURIComponent(target)}`
        : null;
    default:
      return null;
  }
}

/** Sources arrive as a list (text mode) or joined with " | " (voice). */
export function sourceList(sources: unknown): string[] {
  const items = Array.isArray(sources)
    ? sources
    : typeof sources === "string"
      ? sources.split(" | ")
      : [];
  return items
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 6);
}
