/**
 * The endpoints a voice confirmation card may call (A-87, A-115): the
 * browser's own second check, beside the backend's signed card. Each is an
 * endpoint the person could call by clicking; it checks access and the
 * workflow again.
 */

const ID = "[0-9a-f-]{36}";

const CARD_PATHS = [
  new RegExp(`^POST /perf/kpis/${ID}/(agree|request-change|submit|changes)$`),
  new RegExp(`^PUT /perf/kpis/${ID}/progress/\\d{4}-\\d{2}-\\d{2}$`),
  new RegExp(`^PATCH /perf/kpis/${ID}$`),
  /^POST \/scorecards$/,
  new RegExp(`^POST /scorecards/${ID}/(lines|publish)$`),
  /^POST \/perf\/feedback$/,
  /^POST \/perf\/feedback-requests$/,
  /^POST \/perf\/check-ins$/,
  new RegExp(`^POST /perf/check-ins/${ID}/(reschedule|confirm)$`),
  new RegExp(`^POST /perf/team-kpis/${ID}/give$`),
  new RegExp(`^POST /notifications/${ID}/read$`),
];

/** Whether a card's request is one of the changes a card may make. */
export function cardMayCall(method: string, path: string): boolean {
  return CARD_PATHS.some((allowed) => allowed.test(`${method} ${path}`));
}
