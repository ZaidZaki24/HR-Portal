import { z } from "zod";

import type { components } from "@/lib/api/schema";
import {
  checkedValues,
  optionalDate,
  optionalText,
  passThrough,
  requiredDate,
  requiredText,
} from "./form-rules";

/**
 * Check-ins' data side (plan R2-2B; plain BRD section 6). Who may do what is
 * the backend's: the screens show what the API returns and the buttons its
 * `allowed_actions` lists; the forms check fixed rules only.
 */

export type CheckIn = components["schemas"]["CheckInOut"];
export type CheckInStatus = CheckIn["status"];
export type Summary = components["schemas"]["SummaryOut"];
export type Busy = components["schemas"]["BusyOut"];
export type Evidence = components["schemas"]["CheckInEvidence"];
type SummaryBody = components["schemas"]["SummaryIn"];
type BookBody = components["schemas"]["BookCheckIn"];

export const TEXT_MAX = 4000;
export const ACTION_MAX = 500;
/** The summary form's action rows; more can be added by sending it again. */
export const ACTION_SLOTS = [1, 2, 3] as const;

const STATUS_LABELS: Record<CheckInStatus, string> = {
  proposed: "Proposed",
  scheduled: "Scheduled",
  held: "Held, summary to write",
  summarised: "Summary sent",
  confirmed: "Confirmed",
};

/** The state in words, never colour alone; "Not confirmed" at year-end (section 6). */
export function statusText(
  checkIn: Pick<CheckIn, "status" | "unconfirmed_at_year_end">,
): string {
  if (checkIn.unconfirmed_at_year_end) return "Not confirmed";
  return STATUS_LABELS[checkIn.status];
}

/** What recording is doing now, and why, in one sentence. */
export function recordingText(checkIn: CheckIn): string {
  const { mode, recording, employee, manager } = checkIn;
  if (mode === null) return "Not chosen yet: notes only, or record.";
  if (mode === "notes_only") return "Notes only. Nothing is recorded.";
  if (!recording.allowed) return "Recording check-ins is switched off.";
  if (recording.on) {
    return "Recording. Both of you agreed; either of you can stop it.";
  }
  const waiting = [
    recording.consent.employee ? null : employee.display_name,
    recording.consent.manager ? null : manager.display_name,
  ].filter(Boolean);
  if (waiting.length === 0) return "Not recording.";
  return `Not recording. Waiting for ${waiting.join(" and ")} to agree.`;
}

/** "09:00 to 09:30" style, in Pakistan time, as the API's times are shown. */
const TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Karachi",
});
const DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Karachi",
});

export function timeRange(startsAt: string, endsAt: string): string {
  return `${TIME.format(new Date(startsAt))} to ${TIME.format(new Date(endsAt))}`;
}

export function whenText(checkIn: Pick<CheckIn, "starts_at" | "ends_at">) {
  return `${DAY.format(new Date(checkIn.starts_at))}, ${timeRange(checkIn.starts_at, checkIn.ends_at)}`;
}

/** One person's busy times on the day, in words. */
export function busyText(busy: Busy): string {
  if (!busy.available) return "Calendar could not be read";
  if (busy.blocks.length === 0) return "Free all day";
  return busy.blocks.map((b) => timeRange(b.start, b.end)).join(", ");
}

/** The other person, from the viewer's side of a check-in. */
export function withText(checkIn: CheckIn, viewerRef: string): string {
  if (viewerRef === checkIn.employee.person_ref) {
    return `With ${checkIn.manager.display_name}`;
  }
  if (viewerRef === checkIn.manager.person_ref) {
    return `With ${checkIn.employee.display_name}`;
  }
  return `${checkIn.employee.display_name} with ${checkIn.manager.display_name}`;
}

// ---- booking ---------------------------------------------------------------

export const BOOK_FIELDS = ["employee_ref", "day", "start", "end"] as const;
export type BookValues = Record<(typeof BOOK_FIELDS)[number], string>;
export const BOOK_LABELS = {
  employee_ref: "Who with",
  day: "Day",
  start: "Starts (Pakistan time)",
  end: "Ends (Pakistan time)",
} as const;

const clock = () =>
  requiredText(5).refine((text) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text), {
    message: "Enter a time such as 14:30.",
  });

export const bookSchema = z.object({
  employee_ref: requiredText(64),
  day: requiredDate(),
  start: clock(),
  end: clock(),
});

/** A day and a clock time in Pakistan (UTC+05:00, no daylight saving) as the API takes it. */
export function pakistanTime(day: string, clockTime: string): string {
  return `${day}T${clockTime}:00+05:00`;
}

export function bookBody(values: BookValues): BookBody {
  return {
    employee_ref: values.employee_ref,
    starts_at: pakistanTime(values.day, values.start),
    ends_at: pakistanTime(values.day, values.end),
  };
}

// ---- the summary -------------------------------------------------------------

export const SUMMARY_LABELS: Record<string, string> = {
  went_well: "What went well",
  to_improve: "What to improve",
  ...Object.fromEntries(
    ACTION_SLOTS.flatMap((n) => [
      [`action_${n}_text`, `Action ${n}`],
      [`action_${n}_owner`, `Action ${n}: who`],
      [`action_${n}_due`, `Action ${n}: by when`],
    ]),
  ),
  employee_words: "Where they disagree, in their own words",
  manager_words: "Where you disagree, in your own words",
  kpi_ids: "KPIs this relates to",
};

export const summarySchema = z.object({
  went_well: requiredText(TEXT_MAX),
  to_improve: requiredText(TEXT_MAX),
  ...Object.fromEntries(
    ACTION_SLOTS.flatMap((n) => [
      [`action_${n}_text`, optionalText(ACTION_MAX)],
      [`action_${n}_owner`, passThrough()],
      [`action_${n}_due`, optionalDate()],
    ]),
  ),
  employee_words: optionalText(TEXT_MAX),
  manager_words: optionalText(TEXT_MAX),
  kpi_ids: checkedValues(),
});

type Read = {
  get: (name: string) => string;
  getAll: (name: string) => string[];
};

/**
 * The request body from the summary form as submitted. An action row with no
 * text is left out; its owner defaults to the employee. Disagreements are
 * each person's own words (FBK-09 *), left out when blank.
 */
export function summaryBody(
  read: Read,
  people: { employee: string; manager: string },
): SummaryBody {
  const actions = ACTION_SLOTS.flatMap((n) => {
    const text = read.get(`action_${n}_text`).trim();
    if (!text) return [];
    return [
      {
        text,
        owner_person_ref: read.get(`action_${n}_owner`) || people.employee,
        due_date: read.get(`action_${n}_due`) || null,
      },
    ];
  });
  const disagreements = [
    { person_ref: people.employee, words: read.get("employee_words").trim() },
    { person_ref: people.manager, words: read.get("manager_words").trim() },
  ].filter((d) => d.words !== "");
  return {
    went_well: read.get("went_well"),
    to_improve: read.get("to_improve"),
    actions,
    disagreements,
    kpi_ids: read.getAll("kpi_ids"),
    agent_suggestion_id: null,
  };
}

/** The summary form's starting values: the last version sent, to change and send again. */
export function summaryDefaults(
  previous:
    | (Pick<Summary, "went_well" | "to_improve" | "actions" | "disagreements"> &
        Partial<Pick<Summary, "kpis">>)
    | null,
  people: { employee: string; manager: string },
): Record<string, string | string[]> {
  const words = (ref: string) =>
    previous?.disagreements.find((d) => d.person.person_ref === ref)?.words ??
    "";
  return {
    went_well: previous?.went_well ?? "",
    to_improve: previous?.to_improve ?? "",
    ...Object.fromEntries(
      ACTION_SLOTS.flatMap((n) => {
        const action = previous?.actions[n - 1];
        return [
          [`action_${n}_text`, action?.text ?? ""],
          [`action_${n}_owner`, action?.owner.person_ref ?? people.employee],
          [`action_${n}_due`, action?.due_date ?? ""],
        ];
      }),
    ),
    employee_words: words(people.employee),
    manager_words: words(people.manager),
    kpi_ids: previous?.kpis?.map((k) => k.id) ?? [],
  };
}
