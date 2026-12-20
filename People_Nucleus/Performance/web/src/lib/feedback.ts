import { z } from "zod";

import type { components } from "@/lib/api/schema";
import {
  apiSchema,
  checkedValues,
  optionalText,
  passThrough,
  requiredChoice,
  requiredText,
} from "./form-rules";

/**
 * Feedback's data side (plan R2-2A; plain BRD section 6). Who may give and
 * see what is the backend's: the screens show what the API returns, offer
 * only the kinds `GET /perf/feedback/options` allows, and the forms check
 * fixed rules only (owner, 7 Oct 2026).
 */

export type FeedbackItem = components["schemas"]["FeedbackItemOut"];
export type FeedbackKind = FeedbackItem["kind"];
export type GiveOptions = components["schemas"]["GiveOptions"];
export type FeedbackRequest = components["schemas"]["RequestOut"];
export type RequestLists = components["schemas"]["RequestLists"];
export type AskedOfMe = components["schemas"]["AskedOfMe"];
export type UpwardView = components["schemas"]["UpwardViewOut"];
export type PersonOption = components["schemas"]["PersonOption"];
// The form's own answers. `tone_suggestion_id` is not one of them: the action
// adds it once the giver has seen the Feedback Agent's check (plan R2-2C).
type GiveBody = Omit<
  components["schemas"]["GiveFeedback"],
  "tone_suggestion_id"
>;
type AskBody = components["schemas"]["AskForFeedback"];

export const TEXT_MAX = 4000;
export const MESSAGE_MAX = 1000;

export const KIND_LABELS: Record<FeedbackKind, string> = {
  self_reflection: "Self-reflection",
  manager: "Manager feedback",
  peer: "Peer feedback",
  upward: "Upward feedback",
};

/** What each kind is, in the words of section 6, for the give form. */
export const KIND_HINTS: Record<FeedbackKind, string> = {
  self_reflection: "About your own month. You and your manager see it.",
  manager: "From you as their line manager.",
  peer: "From you as a colleague. They and their manager see it.",
  upward: "About your manager. They see answers only together, without names.",
};

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind as FeedbackKind] ?? kind;
}

/**
 * Who it is from, as the viewer may know it: a peer who unticked their name
 * is "Name not shown" to the person it is about (A-48); one's own is "You".
 */
export function fromText(item: FeedbackItem): string {
  if (item.given_by_me) return "You";
  if (item.kind === "self_reflection") return item.about.display_name;
  return item.giver ? item.giver.display_name : "Name not shown";
}

/** The first line or so of the text, for a list row. */
export function excerpt(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** "3 of 5 answered" for a request's people asked. */
export function answeredText(request: Pick<FeedbackRequest, "asked">): string {
  const answered = request.asked.filter((a) => a.answered).length;
  return `${answered} of ${request.asked.length} answered`;
}

/**
 * The combined upward view in words (A-47; C-02): the answers once three or
 * more people answered, otherwise how many are still needed.
 */
export function upwardStatusText(view: UpwardView): string {
  if (!view.round) return "No upward feedback round yet.";
  if (view.texts) {
    return `${view.answers} people answered in ${view.round}. Their answers are shown together, without names, in no particular order.`;
  }
  const missing = view.min_answers - view.answers;
  return `${view.answers === 0 ? "Nobody has" : `${view.answers} ${view.answers === 1 ? "person has" : "people have"}`} answered in ${view.round}. You see the answers once ${missing} more ${missing === 1 ? "person answers" : "people answer"}.`;
}

// ---- My performance: KPIs and feedback in one list (UX-01 *; A-59) ----------------

export type ListRow<K, C = never> =
  | { type: "kpi"; id: string; kpi: K }
  | { type: "feedback"; id: string; item: FeedbackItem }
  | { type: "check_in"; id: string; checkIn: C };

export const ROW_TYPE_LABELS = {
  kpi: "KPIs",
  feedback: "Feedback",
  check_in: "Check-ins",
} as const;

/**
 * KPIs first, as the backend ordered them, then check-ins and feedback, each
 * newest first (check-ins from plan R2-2B).
 */
export function listRows<K extends { id: string }, C extends { id: string }>(
  kpis: readonly K[],
  items: readonly FeedbackItem[],
  checkIns: readonly C[] = [],
): ListRow<K, C>[] {
  return [
    ...kpis.map((kpi) => ({ type: "kpi" as const, id: `kpi-${kpi.id}`, kpi })),
    ...checkIns.map((checkIn) => ({
      type: "check_in" as const,
      id: `check-in-${checkIn.id}`,
      checkIn,
    })),
    ...items.map((item) => ({
      type: "feedback" as const,
      id: `feedback-${item.id}`,
      item,
    })),
  ];
}

// ---- forms --------------------------------------------------------------------------

export const GIVE_FIELDS = [
  "kind",
  "about",
  "text",
  "kpi_id",
  "show_name",
  "request_id",
] as const;
export type GiveValues = Record<(typeof GIVE_FIELDS)[number], string>;

export const GIVE_LABELS = {
  // Hidden fields are named too, so a backend error on one still reads well.
  about: "Who it is for",
  request_id: "The request you are answering",
  kind: "Kind of feedback",
  text: "Your feedback",
  kpi_id: "About which KPI",
  show_name: "Let them see your name",
} as const;

export const SHOW_NAME_CHOICES = [
  { value: "true", label: "Yes, show my name" },
  { value: "false", label: "No, keep it from them" },
] as const;

const KINDS = ["self_reflection", "manager", "peer", "upward"] as const;

/** The fixed rules of the give form; the backend checks who may give what. */
export const giveSchema = apiSchema<GiveBody>()(
  z
    .object({
      kind: requiredChoice(KINDS),
      about: requiredText(64),
      text: requiredText(TEXT_MAX),
      kpi_id: passThrough(),
      show_name: passThrough().transform((value) =>
        value === undefined ? undefined : value === "true",
      ),
      request_id: passThrough(),
    })
    .transform((values) => ({
      ...values,
      // Only a peer chooses about their name (section 6; A-48).
      show_name: values.kind === "peer" ? values.show_name : undefined,
    })),
);

/** The request body from the form as submitted. */
export function giveBody(values: GiveValues): GiveBody {
  const kind = values.kind as FeedbackKind;
  return {
    kind,
    about: values.about,
    text: values.text,
    kpi_id: values.kpi_id || null,
    show_name:
      kind === "peer" && values.show_name ? values.show_name === "true" : null,
    request_id: values.request_id || null,
  };
}

export const ASK_LABELS = {
  kpi_id: "KPI",
  person_refs: "Who to ask",
  message: "Message (what you would like to hear about)",
} as const;

export const askSchema = apiSchema<AskBody>()(
  z.object({
    kpi_id: requiredText(64),
    person_refs: checkedValues().refine((list) => list.length > 0, {
      message: "Choose at least one person.",
    }),
    message: optionalText(MESSAGE_MAX),
  }),
);
