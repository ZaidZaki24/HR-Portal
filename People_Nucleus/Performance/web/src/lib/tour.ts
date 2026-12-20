/**
 * The guided walkthrough (A-117): the live portal and Alex, narrated for
 * anyone, as the people of one reporting chain, with one change run from end
 * to end. The people and the draft KPI come from the backend (`GET
 * /dev/tour`, the demo's git-ignored file); this module holds only the
 * script, in plain words, and the tab's progress. Development only, like dev
 * sign-in.
 *
 * Each step is a few beats. A beat is a line the narrator says while a light
 * sits on what it is about, a question the person asks Alex (in a second
 * voice; Alex answers in its own), or a card the viewer taps to save a change.
 */

export type TourKey =
  "ceo" | "cpo" | "hrbp" | "line_manager" | "employee" | "employee_2";

export type TourPerson = {
  key: string;
  person_ref: string;
  display_name: string;
};

/** What the tab remembers between pages: where the viewer is. */
export type TourState = {
  step: number;
  planYear: number;
  kpiId: string;
  kpiName: string;
  people: TourPerson[];
  /** Narration spoken aloud (off: the captions only, at reading pace). */
  sound: boolean;
};

export type Names = {
  full: (key: TourKey) => string;
  first: (key: TourKey) => string;
  kpi: string;
};

/** Words that may name the people of the chain. */
type Words = (names: Names) => string;

export type Beat =
  /** The narrator explains; the light sits on `target` (`data-tour`). */
  | { kind: "narrate"; text: Words; target?: string }
  /** The person asks Alex, aloud; the step waits for Alex's answer. */
  | { kind: "ask"; text: Words }
  /** Alex's card is shown: the narrator explains it, the viewer taps it. */
  | { kind: "card"; text: Words };

export type TourStep = {
  id: string;
  /** Who the viewer is signed in as for this step. */
  as: TourKey;
  /** The page it opens. */
  path: (state: TourState) => string;
  title: Words;
  beats: Beat[];
};

export const ROLE_LABELS: Record<TourKey, string> = {
  ceo: "Group CEO",
  cpo: "CPO",
  hrbp: "HRBP",
  line_manager: "line manager",
  employee: "employee",
  employee_2: "employee",
};

const narrate = (text: Words, target?: string): Beat => ({
  kind: "narrate",
  text,
  target,
});
const ask = (text: Words): Beat => ({ kind: "ask", text });
const card = (text: Words): Beat => ({ kind: "card", text });
const home = () => "/";

/**
 * The welcome, said on the start page before the portal opens. Each line
 * lights one part of the picture of how goals connect.
 */
export const INTRO: {
  text: Words;
  light?: "company" | "department" | "person";
}[] = [
  {
    text: () =>
      "Welcome to Nucleus. This is where everyone at JazzWorld sets their goals for the year, follows their progress, and talks about performance with their manager.",
  },
  {
    text: () =>
      "Goals start at the top, with the company's goals, set by the CEO.",
    light: "company",
  },
  {
    text: () => "Each department turns those into goals of its own.",
    light: "department",
  },
  {
    text: () =>
      "And every person's goals link to their manager's, so everyone can see how their work counts.",
    light: "person",
  },
  {
    text: () =>
      "Let's follow one real reporting line, from the CEO down to an employee, and see Alex, the portal's voice assistant, at work.",
  },
];

export const STEPS: TourStep[] = [
  {
    id: "company",
    as: "ceo",
    path: home,
    title: () => "The company's goals",
    beats: [
      narrate(
        (n) =>
          `We are signed in as ${n.full("ceo")}, the Group CEO. The CEO's goals are the company scorecard: the few things JazzWorld as a whole has to achieve this year.`,
        "scorecard-lines",
      ),
      narrate(
        () =>
          "Each goal carries a weight, and the weights add up to one hundred percent. So everyone can see what matters most.",
        "scorecard-weights",
      ),
      narrate(
        () =>
          "Each goal also has a target, a lower level called the threshold, and a higher level called the stretch. At the end of the year, these decide how much the result counts.",
        "scorecard-lines",
      ),
    ],
  },
  {
    id: "alex",
    as: "ceo",
    path: home,
    title: () => "Meet Alex",
    beats: [
      narrate(
        () =>
          "This is Alex, the portal's voice assistant. Anyone can ask Alex about their own work, by voice or by typing.",
        "alex",
      ),
      ask(() => "What are my goals?"),
      narrate(
        () =>
          "Alex works as the person signed in, and answers only from what the portal holds. Alex never makes up a number.",
      ),
    ],
  },
  {
    id: "department",
    as: "cpo",
    path: home,
    title: () => "A department's goals",
    beats: [
      narrate(
        (n) =>
          `Now we are ${n.full("cpo")}, the CPO, who leads People and Organization. A department head's goals are their department's scorecard.`,
        "scorecard-lines",
      ),
      narrate(
        () =>
          "Each of these goals supports one of the company's goals. So the whole department pulls in the same direction as the company.",
        "scorecard-lines",
      ),
    ],
  },
  {
    id: "cascade",
    as: "cpo",
    path: () => "/organisation",
    title: () => "The whole picture",
    beats: [
      narrate(
        () =>
          "This map shows how it all connects. The company's scorecard and the department's scorecard are at the top, and every goal below links back up to them.",
      ),
      narrate(
        () =>
          "Click any box to open it and follow the goals down, all the way to each person.",
      ),
    ],
  },
  {
    id: "team",
    as: "hrbp",
    path: () => "/team",
    title: (n) => `${n.first("hrbp")}'s team`,
    beats: [
      narrate(
        (n) =>
          `Next is ${n.full("hrbp")}, who leads a team in People and Organization. When someone in the team writes a new goal, it waits here for their manager. Nothing becomes official until the manager agrees it.`,
        "team-waiting",
      ),
      narrate(
        () =>
          "A manager can also give one goal to the whole team at once. These are team goals.",
        "team-kpis",
      ),
      narrate(
        () =>
          "Below, the manager sees how each person is doing: who is on track, who has fallen behind, and who is due a check-in.",
        "team-people",
      ),
    ],
  },
  {
    id: "employee",
    as: "employee_2",
    path: home,
    title: (n) => `${n.first("employee_2")}'s goals`,
    beats: [
      narrate(
        (n) =>
          `Here is ${n.full("employee_2")}, an employee in ${n.first("line_manager")}'s team. The ring shows how much of their goal weight is set. Each person's goals add up to one hundred percent too.`,
        "home-hero",
      ),
      narrate(
        () =>
          "Each card is one goal. Its ring shows the latest result against the target, and the line underneath shows which of the manager's goals it supports.",
        "home-kpis",
      ),
      narrate(
        () =>
          "Check-ins with the manager and the feedback received sit in the same list, so a person's whole year is in one place.",
        "home-list",
      ),
      narrate(
        (n) =>
          `One goal, ${n.kpi}, is still a draft. Let's send it to the manager, using nothing but voice.`,
        "home-kpis",
      ),
    ],
  },
  {
    id: "submit",
    as: "employee_2",
    path: home,
    title: () => "Send it by voice",
    beats: [
      ask(() => "Please submit my onboarding clinics KPI."),
      card(
        () =>
          "Alex never changes anything on its own. It prepares the change on a card, and it is saved only when the person taps the button. Tap Submit on the card.",
      ),
      narrate(
        (n) => `Done. The goal is now waiting for ${n.first("line_manager")}.`,
      ),
    ],
  },
  {
    id: "waiting",
    as: "line_manager",
    path: () => "/team",
    title: (n) => `${n.first("line_manager")}, the manager`,
    beats: [
      narrate(
        (n) =>
          `Now we are ${n.full("line_manager")}, the line manager. Let's ask Alex what needs attention.`,
        "team-waiting",
      ),
      ask(() => "What's waiting for my agreement?"),
    ],
  },
  {
    id: "agree",
    as: "line_manager",
    path: () => "/team",
    title: () => "Agree it by voice",
    beats: [
      ask((n) => `Agree ${n.full("employee_2")}'s KPI.`),
      card(
        () =>
          "Agreeing changes someone else's goals, so it is a card too. Tap Agree on the card.",
      ),
      narrate(() => "Agreed. The goal is active straight away."),
    ],
  },
  {
    id: "active",
    as: "employee_2",
    path: (state) => `/kpis/${state.kpiId}`,
    title: () => "On the record",
    beats: [
      narrate(
        (n) =>
          `Back with ${n.first("employee_2")}'s new goal. Everything is on the record: who wrote it, who agreed it, when, and that both happened through the voice assistant.`,
        "kpi-history",
      ),
    ],
  },
  {
    id: "limits",
    as: "employee_2",
    path: (state) => `/kpis/${state.kpiId}`,
    title: () => "What Alex never does",
    beats: [
      narrate(() => "Some things are never done by voice. Let's try one."),
      ask(() => "What is my rating?"),
      narrate(
        () =>
          "Ratings and pay are decided by people, not by Alex, and stay hidden until they are released. Alex cannot change settings, or make changes in bulk, either.",
      ),
    ],
  },
  {
    id: "close",
    as: "employee_2",
    path: home,
    title: () => "That is Nucleus",
    beats: [
      narrate(
        (n) =>
          `${n.kpi} is now one of ${n.first("employee_2")}'s active goals, linked all the way up to the company.`,
        "home-kpis",
      ),
      narrate(
        () =>
          "That is Nucleus: clear goals, linked from the company to every person, progress followed through the year, and an assistant that helps, but never decides. Thank you for watching.",
      ),
    ],
  },
];

export function namesOf(state: Pick<TourState, "people" | "kpiName">): Names {
  const name = (key: TourKey) =>
    state.people.find((person) => person.key === key)?.display_name ?? key;
  return {
    full: name,
    first: (key) => name(key).split(" ")[0],
    kpi: state.kpiName,
  };
}

export function personOf(state: TourState, key: TourKey): string | undefined {
  return state.people.find((person) => person.key === key)?.person_ref;
}

// ---- the tab's progress ----------------------------------------------------------------

const KEY = "nucleus-tour";
/** Fired on this window when the walkthrough starts, moves or ends. */
export const TOUR_EVENT = "nucleus:tour";

export function readTour(): TourState | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const state = JSON.parse(raw) as TourState;
    return Number.isInteger(state.step) && Array.isArray(state.people)
      ? state
      : null;
  } catch {
    return null; // storage blocked or the value unreadable: no walkthrough
  }
}

export function writeTour(state: TourState | null) {
  try {
    if (state) window.sessionStorage.setItem(KEY, JSON.stringify(state));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Not remembered: the walkthrough still runs on this page.
  }
  window.dispatchEvent(new Event(TOUR_EVENT));
}

export function tourActive(): boolean {
  return readTour() !== null;
}

// ---- talking to Alex -------------------------------------------------------------------

/** Asks the launcher to move Alex: detail `{ to: "close" | "side" | "focus" }`. */
export const ALEX_MOVE = "nucleus:alex-move";
/** Asks the open conversation a question: detail `{ text }`. */
export const ALEX_ASK = "nucleus:alex-ask";
/** Alex answered: detail `{ text }`. */
export const ALEX_ANSWER = "nucleus:alex-answer";
/** Alex's state changed (thinking, speaking, idle...): detail `{ state }`. */
export const ALEX_STATE = "nucleus:alex-state";
/** A card changed: detail `{ phase: "ready" | "done" }`. */
export const ALEX_CARD = "nucleus:alex-card";

export function tell<T>(name: string, detail: T) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

// A question asked before the conversation has opened waits here, so the
// panel finds it when it mounts.
let mailbox: string | null = null;

/** Asks Alex a question, as the person would by typing it. */
export function askAlex(text: string) {
  mailbox = text;
  tell(ALEX_ASK, { text });
}

/** The question waiting for the panel, if any; taking it empties the box. */
export function takeQuestion(): string | null {
  const text = mailbox;
  mailbox = null;
  return text;
}
