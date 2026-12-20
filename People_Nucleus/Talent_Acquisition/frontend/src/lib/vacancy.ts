/**
 * A requisition's vacancy as three labelled facts (review: "1 Headcount",
 * "Replacement" and "Resignation" were shown as unexplained tags):
 *
 *   People to hire          how many people (one job can have several openings)
 *   Type of vacancy         New position, Replacement, or Intern / contractual
 *   Reason for replacement  only for a replacement: why the position is empty
 *
 * Reads new requisitions (vacancy_type, replacement_reason) and older ones
 * (hiring_type, reason_for_hiring) alike, and never guesses a reason that
 * wasn't recorded. Mirror of backend app/modules/talent_acquisition/vacancy.py.
 */

export const VACANCY_TYPES = [
  { value: "new_position", label: "New position" },
  { value: "replacement", label: "Replacement" },
  { value: "intern_contract", label: "Intern / contractual" },
] as const;

export const REPLACEMENT_REASONS = [
  { value: "resignation", label: "Resignation" },
  { value: "termination", label: "Termination" },
  { value: "transfer", label: "Transfer or promotion" },
  { value: "other", label: "Other" },
] as const;

const TYPE_LABEL: Record<string, string> = Object.fromEntries(VACANCY_TYPES.map((t) => [t.value, t.label]));
const REASON_LABEL: Record<string, string> = Object.fromEntries(REPLACEMENT_REASONS.map((t) => [t.value, t.label]));

const key = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_+|_+$/g, "");

function typeKey(v: unknown): string | null {
  const k = key(v);
  if (!k) return null;
  if (TYPE_LABEL[k]) return k;
  if (["new", "new_headcount", "new_role", "headcount", "growth"].includes(k)) return "new_position";
  if (["backfill", "resignation", "resignation_replacement", "replace"].includes(k)) return "replacement";
  if (k.startsWith("intern") || k.includes("contract")) return "intern_contract";
  return null;
}

function reasonKey(v: unknown): string | null {
  const k = key(v);
  if (!k) return null;
  if (REASON_LABEL[k]) return k;
  if (k.startsWith("resign") || k === "left" || k === "quit") return "resignation";
  if (k.startsWith("terminat") || ["fired", "dismissed", "dismissal"].includes(k)) return "termination";
  if (k.includes("transfer") || k.includes("promot")) return "transfer";
  return "other";
}

export interface Vacancy {
  peopleToHire: number;
  type: string;
  typeLabel: string;
  reason: string | null;
  /** "Not recorded" for a replacement with no reason; null when not a replacement. */
  reasonLabel: string | null;
  replacing: string | null;
}

export function vacancy(r: any): Vacancy {
  const people = Math.max(1, Math.floor(Number(r?.headcount) || 1));
  let type = typeKey(r?.vacancy_type);
  if (!type) {
    const reasonOld = key(r?.reason_for_hiring);
    const typeOld = key(r?.hiring_type);
    if (reasonOld.startsWith("intern") || reasonOld.includes("contract")) type = "intern_contract";
    else if (["backfill", "resignation"].includes(typeOld) || ["replacement", "backfill"].includes(reasonOld) || r?.resignation_id) type = "replacement";
    else type = "new_position";
  }
  let reason: string | null = null;
  if (type === "replacement") {
    reason = reasonKey(r?.replacement_reason);
    if (!reason && (key(r?.hiring_type) === "resignation" || r?.resignation_id)) reason = "resignation";
  }
  return {
    peopleToHire: people,
    type,
    typeLabel: TYPE_LABEL[type],
    reason,
    reasonLabel: reason ? REASON_LABEL[reason] : type === "replacement" ? "Not recorded" : null,
    replacing: type === "replacement" ? (String(r?.replacement_details || "").trim() || null) : null,
  };
}

/** Short form for lists: "1 to hire · Replacement (Resignation)". */
export function vacancyShort(r: any): string {
  const v = vacancy(r);
  const kind = v.reason && v.type === "replacement" ? `${v.typeLabel} (${v.reasonLabel})` : v.typeLabel;
  return `${v.peopleToHire} to hire · ${kind}`;
}
