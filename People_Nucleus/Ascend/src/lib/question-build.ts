import { QUESTION_TYPES, SCENE_BACKDROPS, SCENE_ICONS, type QuestionType } from "./question-types";
import { codeLineId } from "./question-scoring";
import { parseRef } from "./sheet";
import type {
  AssessmentItem,
  BranchNode,
  DiagramSpec,
  MaterialBlock,
  ProficiencyLevel,
  QuestionOption,
  TimelineEvent,
} from "./types";

/* ==================================================================== *
 * What the generator writes, and how it becomes an item.
 *
 * The model is asked for each format in the shape a person would describe
 * it — "messages, each with when it arrives and the right action" — rather
 * than the stored shape, which splits that across assets, timeline and key.
 * Natural shapes come back right far more often; `buildItem` does the split.
 * Keys are emitted as lists of pairs, not maps, for the same reason: models
 * fill a list of {item, target} reliably and a free-form map less so.
 *
 * Seed examples (lib/seed-examples.ts) are written in this raw shape too, so
 * they serve as few-shot examples for the generator and as previews for
 * administrators without a second format to maintain.
 * ==================================================================== */

/* --------------------------- schema helpers --------------------------- */

type Schema = Record<string, unknown>;
const S: Schema = { type: "string" };
const N: Schema = { type: "number" };
const I: Schema = { type: "integer" };
const B: Schema = { type: "boolean" };
const arr = (items: Schema, min?: number, max?: number): Schema => ({
  type: "array",
  items,
  ...(min !== undefined ? { minItems: min } : {}),
  ...(max !== undefined ? { maxItems: max } : {}),
});
const obj = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({
  type: "object",
  additionalProperties: false,
  required,
  properties,
});
const opt = obj({ id: S, text: S });
const scoredOpt = obj({ id: S, text: S, score: N });
const enumOf = (...values: string[]): Schema => ({ type: "string", enum: values });

const material = obj(
  {
    kind: enumOf("email", "ticket", "note", "document", "brief", "social"),
    title: S,
    from: S,
    to: S,
    meta: S,
    body: S,
  },
  ["kind", "body"],
);
const doc = obj({ title: S, lines: arr(opt, 4, 16) });
const code = { language: S, code: arr(S, 3, 30) };

/** Fields every format shares. */
const BASE = { subSkill: S, stem: S, rationale: S };

/** A rubric for a written part — the same shape the short answer uses. */
const rubric = {
  criteria: arr(obj({ id: S, description: S, points: I }), 2, 4),
  modelAnswer: S,
  keywords: arr(S, 3, 8),
};

const icon = enumOf(...SCENE_ICONS);
const diagram = obj(
  {
    kind: enumOf("flow", "layers", "cycle", "hub"),
    title: S,
    groups: arr(obj({ id: S, label: S }), 0, 5),
    nodes: arr(obj({ id: S, label: S, group: S, icon }, ["id", "label"]), 3, 12),
    edges: arr(obj({ from: S, to: S, label: S }, ["from", "to"]), 2, 16),
  },
  ["kind", "title", "nodes", "edges"],
);
const scene = obj({
  title: S,
  backdrop: enumOf(...SCENE_BACKDROPS),
  elements: arr(obj({ id: S, icon, label: S, note: S, x: N, y: N }, ["id", "icon", "label", "x", "y"]), 5, 10),
});

const SCHEMAS: Record<string, Record<string, Schema>> = {
  single_best: { options: arr(opt, 4, 4), correct: S },
  odd_one_out: { options: arr(opt, 4, 4), correct: S, justify: S, ...rubric },
  reverse_question: { answer: S, ...rubric },
  multi_select: { options: arr(opt, 5, 5), correct: arr(S, 2, 3) },
  true_false_reason: { statement: S, isTrue: B, reasons: arr(opt, 3, 4), correctReason: S },
  situational_judgment: { actions: arr(obj({ id: S, text: S, rating: I }), 4, 4) },
  short_answer: {
    criteria: arr(obj({ id: S, description: S, points: I }), 2, 4),
    modelAnswer: S,
    keywords: arr(S, 3, 8),
  },
  fill_blank: { accepted: arr(S, 1, 5) },

  scenario_mcq: { material: arr(material, 1, 2), options: arr(opt, 4, 4), correct: S },
  ranking: { items: arr(opt, 4, 6), correctOrder: arr(S, 4, 6), justify: S, ...rubric },
  inbox_triage: {
    messages: arr(obj({ id: S, from: S, subject: S, body: S, meta: S }), 4, 6),
    actions: arr(opt, 3, 4),
    correctOrder: arr(S, 4, 6),
    messageActions: arr(obj({ message: S, action: S }), 4, 6),
  },
  document_review: { document: doc, faultyLines: arr(S, 1, 3) },
  data_interpretation: {
    display: enumOf("table", "chart"),
    table: obj({ caption: S, columns: arr(S, 2, 8), rows: arr(arr(S), 2, 12) }),
    chart: obj(
      {
        kind: enumOf("bar", "line"),
        title: S,
        unit: S,
        labels: arr(S, 2, 12),
        series: arr(obj({ name: S, values: arr(N) }), 1, 4),
        axisFrom: N,
      },
      ["kind", "title", "labels", "series"],
    ),
    options: arr(opt, 4, 4),
    correct: S,
  },
  chat_reply_pick: {
    chat: arr(obj({ from: enumOf("them", "you"), name: S, text: S }), 1, 6),
    options: arr(opt, 4, 4),
    correct: S,
  },
  chat_reply_write: {
    chat: arr(obj({ from: enumOf("them", "you"), name: S, text: S }), 1, 6),
    criteria: arr(obj({ id: S, description: S, points: I }), 2, 4),
    modelAnswer: S,
    keywords: arr(S, 3, 8),
  },
  matching: {
    items: arr(opt, 4, 5),
    targets: arr(opt, 4, 6),
    pairs: arr(obj({ item: S, target: S }), 4, 5),
  },
  categorize: {
    buckets: arr(opt, 2, 3),
    items: arr(opt, 6, 10),
    pairs: arr(obj({ item: S, bucket: S }), 6, 10),
  },
  hotspot: {
    screen: obj({
      title: S,
      sections: arr(obj({ title: S, fields: arr(obj({ id: S, label: S, value: S }), 2, 8) }), 2, 4),
    }),
    problemFields: arr(S, 1, 3),
  },
  form_fill: {
    material: arr(material, 1, 2),
    form: obj({
      title: S,
      fields: arr(obj({ id: S, label: S, value: S, choices: arr(S) }, ["id", "label", "value"]), 4, 10),
    }),
    answers: arr(obj({ field: S, accepted: arr(S, 1, 4) }), 2, 6),
  },
  spot_difference: { original: doc, revised: doc, changedLines: arr(S, 1, 3) },
  code_debug: { ...code, buggyLines: arr(I, 1, 2), fixes: arr(opt, 3, 4), correctFix: S },
  code_output: { ...code, options: arr(opt, 4, 4), correct: S },
  code_fill: { ...code, blankLine: I, options: arr(opt, 4, 4), correct: S },
  code_order: { language: S, lines: arr(S, 4, 10) },
  swipe_cards: {
    left: S,
    right: S,
    cards: arr(obj({ id: S, text: S, answer: enumOf("left", "right") }), 6, 8),
  },

  live_inbox: {
    durationSeconds: I,
    actions: arr(opt, 3, 4),
    messages: arr(
      obj(
        { id: S, from: S, subject: S, body: S, meta: S, arrivesAt: I, correctAction: S, deadlineSeconds: I },
        ["id", "from", "subject", "body", "arrivesAt", "correctAction"],
      ),
      4,
      7,
    ),
  },
  live_chat: {
    nodes: arr(
      obj(
        {
          id: S,
          speaker: S,
          text: S,
          ending: B,
          outcomeScore: N,
          choices: arr(obj({ id: S, text: S, next: S, score: N })),
        },
        ["id", "text", "ending", "choices"],
      ),
      5,
      16,
    ),
  },
  meeting_sim: {
    participants: arr(obj({ id: S, name: S, role: S }), 2, 4),
    lines: arr(obj({ at: I, speaker: S, text: S }), 4, 14),
    moments: arr(obj({ id: S, at: I, prompt: S, choices: arr(scoredOpt, 3, 4) }), 2, 4),
  },
  live_dashboard: {
    tickSeconds: I,
    metrics: arr(
      obj(
        { id: S, label: S, unit: S, values: arr(N, 8, 30), warnAbove: N, warnBelow: N },
        ["id", "label", "values"],
      ),
      2,
      4,
    ),
    alerts: arr(obj({ at: I, text: S }), 0, 5),
    actions: arr(scoredOpt, 3, 5),
    correctAction: S,
    windowFrom: I,
    windowTo: I,
  },
  timed_decision: {
    durationSeconds: I,
    escalations: arr(obj({ at: I, text: S }), 3, 8),
    options: arr(scoredOpt, 3, 4),
    correct: S,
  },
  live_code_run: {
    ...code,
    initialRun: arr(S, 1, 12),
    fixes: arr(obj({ id: S, text: S, output: arr(S, 1, 10) }), 3, 4),
    correctFix: S,
  },
  resource_juggling: {
    resource: S,
    unit: S,
    total: I,
    targets: arr(obj({ id: S, label: S, description: S, need: I, weight: N }), 3, 5),
  },
  quick_fire: {
    secondsPerRound: I,
    rounds: arr(obj({ id: S, prompt: S, options: arr(opt, 2, 4), correct: S }), 4, 6),
  },
  lightning_round: {
    secondsPerRound: I,
    rounds: arr(obj({ id: S, prompt: S, accepted: arr(S, 1, 5) }), 4, 6),
  },
  estimate: {
    brief: S,
    table: obj({ caption: S, columns: arr(S, 2, 8), rows: arr(arr(S), 2, 12) }),
    chart: obj(
      { kind: enumOf("bar", "line"), title: S, unit: S, labels: arr(S, 2, 12), series: arr(obj({ name: S, values: arr(N) }), 1, 4) },
      ["kind", "title", "labels", "series"],
    ),
    sliderLabel: S,
    unit: S,
    min: N,
    max: N,
    step: N,
    target: N,
    tolerance: N,
  },
  priority_matrix: {
    xLabel: S,
    xLow: S,
    xHigh: S,
    yLabel: S,
    yLow: S,
    yHigh: S,
    items: arr(obj({ id: S, text: S, quadrant: enumOf("hh", "hl", "lh", "ll") }), 4, 8),
  },
  highlight_errors: {
    kind: enumOf("email", "policy", "report", "message"),
    title: S,
    from: S,
    sentences: arr(opt, 6, 12),
    wrong: arr(S, 1, 3),
  },
  spreadsheet: {
    title: S,
    columns: arr(S, 2, 6),
    rows: arr(arr(S), 2, 8),
    answers: arr(obj({ cell: S, accepted: arr(S, 1, 4) }), 1, 4),
  },
  diagram_label: { diagram, hiddenNodes: arr(S, 3, 5), distractors: arr(S, 1, 2) },
  diagram_question: { diagram, answerNodes: arr(S, 1, 2) },
  picture_question: { scene, answerElements: arr(S, 1, 3) },
  story_questions: {
    title: S,
    paragraphs: arr(opt, 3, 6),
    momentPrompt: S,
    momentParagraph: S,
    factPrompt: S,
    factAnswers: arr(S, 1, 4),
    writtenPrompt: S,
    ...rubric,
  },
  architecture_review: { diagram, weakNodes: arr(S, 1, 2), fixes: arr(opt, 3, 4), correctFix: S },
};
SCHEMAS.branching_story = SCHEMAS.live_chat;
SCHEMAS.phone_call = SCHEMAS.meeting_sim;

/** Which schema to ask for. Chat replies come as picked or written. */
export function schemaKey(type: QuestionType, written = false): string {
  if (type === "chat_reply") return written ? "chat_reply_write" : "chat_reply_pick";
  return type;
}

export function generationSchema(type: QuestionType, written = false): Schema {
  const extra = SCHEMAS[schemaKey(type, written)];
  const optional = new Set(["table", "chart", "meta", "deadlineSeconds", "warnAbove", "warnBelow", "unit", "axisFrom", "from"]);
  const all = { ...BASE, ...extra };
  return obj(
    all,
    Object.keys(all).filter((k) => !optional.has(k)),
  );
}

/* ----------------------------- guidance ----------------------------- */

/** Format-specific instructions, appended to the generator's prompt. */
export const FORMAT_GUIDE: Record<QuestionType, string> = {
  single_best:
    "A one- or two-sentence work situation in the stem (under 35 words), then the question. Four options (ids a-d); exactly one is the best action. Distractors are what a reasonable but less skilled employee would actually do.",
  odd_one_out:
    "The stem names a principle, goal or category. Four options (ids a-d, under 14 words each): three belong together and one does not — `correct` is the odd one out. It must be plausible, not silly. `justify` asks for the reason in one short line (e.g. \"Why doesn't it belong?\"). The rubric (`criteria`, `modelAnswer`, `keywords`) marks that reason: what a correct explanation has to say about why it breaks the pattern.",
  multi_select:
    "The stem ends with \"Select all that apply.\" Five options (ids a-e); two or three are correct. Wrong options must be tempting half-truths.",
  true_false_reason:
    "`statement` is a claim about practice a practitioner might believe. Set `isTrue`. Offer 3-4 `reasons` (ids r1..); exactly one, `correctReason`, correctly explains why the verdict holds. Other reasons should be things people commonly believe.",
  situational_judgment:
    "The stem describes a situation. Four `actions` (ids s1..s4), each with `rating` 1 = very effective, 2 = effective, 3 = ineffective, 4 = very ineffective. Use at least three different ratings.",
  short_answer:
    "The stem asks for a 2-3 sentence written answer to a concrete situation. Provide 2-4 rubric `criteria` with points, a `modelAnswer` that would earn full marks, and 3-8 `keywords` a strong answer is likely to use.",
  fill_blank:
    "The stem is one or two sentences containing ___ exactly once, where a single key word, term or number goes. `accepted` lists every acceptable spelling or form (e.g. \"15\", \"15%\", \"fifteen\").",
  reverse_question:
    "Reverse question: `answer` is the answer (a decision, figure, action or term, under 25 words) — the candidate writes the question or work situation it answers. The stem says so in one sentence (e.g. \"Here is the answer. What was the question?\"). The rubric marks whether their question really leads to that answer and only that answer: `criteria` (2-4), a `modelAnswer` showing one good question, `keywords` a good question would contain. Choose answers that need understanding to reverse, not a definition lookup.",
  scenario_mcq:
    "Put the realistic material (an email, ticket, brief or note, 30-70 words) in `material`. The stem asks what to do in one short sentence. Four options (a-d), one best, each under 15 words.",
  ranking:
    "4-6 `items` (ids i1..) to put in order from best to worst (or most to least urgent — say which in the stem). `correctOrder` lists every id, best first. Make adjacent items close enough that ordering them takes judgement. `justify` asks the candidate to justify the order in one or two lines; the rubric (`criteria`, `modelAnswer`, `keywords`) marks the reasoning behind the key orderings, not the wording.",
  inbox_triage:
    "4-6 `messages` (ids m1..) with realistic from/subject and a body of 10-30 words, and `meta` (e.g. \"VIP · 09:12\", \"SLA 1h left\"). 3-4 `actions` (e.g. Reply now, Escalate, Delegate, Archive) with ids x1... `correctOrder` lists every message, handle-first first; `messageActions` gives the right action for each.",
  document_review:
    "`document` is a realistic policy, contract, claim, report or dataset with 6-10 short lines (ids l1.., under 18 words each), one clause/row per line. 1-3 lines are faulty — wrong figure, broken rule, inconsistent date, bad row. List them in `faultyLines`. The stem says what kind of fault to find.",
  data_interpretation:
    "Choose `display` table or chart and fill that one. Numbers must be internally consistent. Four conclusions (a-d); exactly one is supported by the data. Tempting wrong ones over-read the data, confuse correlation with cause, or are fooled by the axis.",
  chat_reply:
    "`chat` is the conversation so far (the other person speaks last, as \"them\"). Either offer four replies (a-d) with one best, or — when asked for a written reply — give rubric `criteria`, a `modelAnswer` and `keywords`.",
  matching:
    "4-5 `items` (ids i1..) on the left and 4-6 `targets` (ids t1..) on the right; one or two targets may be spare distractors. `pairs` gives each item its target.",
  categorize:
    "2-3 `buckets` (ids b1..) and 6-10 `items` (ids i1..). `pairs` assigns each item to one bucket; every bucket gets at least two. Include borderline items that need real judgement.",
  hotspot:
    "`screen` mocks a real system screen (account, form, dashboard) as 2-4 sections of label/value fields (ids f1.., unique across the screen). 1-3 fields contain a problem — wrong, inconsistent or risky information. List them in `problemFields`.",
  form_fill:
    "`material` holds the source (request email, receipt, instruction) with every fact needed. `form` has 4-10 fields (ids f1..); fill `value` for prefilled fields and leave it \"\" for 2-6 fields the candidate must complete. Give `choices` for fields with a fixed set. `answers` lists each blank field's accepted values.",
  spot_difference:
    "`original` and `revised` are two versions of the same document with the same number of lines (ids o1.. and r1..). 1-3 lines of the revised version were changed in a way that matters (fraud, a changed term, a moved decimal). List the revised line ids in `changedLines`. Do not change anything else.",
  code_debug:
    "`code` is 5-20 lines in `language`, one string per line, indentation kept. 1-2 lines have the bug; `buggyLines` gives their 1-based line numbers. 3-4 `fixes` (ids a-d) describe a change in words or code; `correctFix` is the right one.",
  code_output:
    "`code` is a 3-15 line snippet in `language`. The stem asks what it prints or returns. Four options (a-d), one right; wrong ones come from common misreadings (off-by-one, mutation, integer division, null handling).",
  code_fill:
    "`code` is the snippet with the missing line written as \"____\" (keep its indentation). `blankLine` is the 1-based line number of that line. Four candidate lines (a-d), exactly one makes the code correct.",
  code_order:
    "`lines` is a 4-10 line snippet in the CORRECT order, one string per line with indentation. It will be shuffled for the candidate. Choose code where order genuinely matters.",
  live_inbox:
    "A 60-120 second simulation. 4-7 short `messages` (body under 25 words) arrive at `arrivesAt` seconds (0 to durationSeconds-15, spread 5-20s apart). 3-4 `actions` (ids x1..). Each message has `correctAction`; 1-3 urgent ones also have `deadlineSeconds` (15-40) — the seconds after arrival within which they must be handled. Later messages should sometimes be more urgent than earlier ones.",
  live_chat:
    "A branching chat. `nodes[0]` is the opening message from the other person (speaker = their name). Each non-ending node has 2-3 `choices` (the candidate's possible replies) with `score` 0-1 and `next` pointing at the node with the other person's response. The other person speaks 3-4 times on the longest path (2-4 replies deep). Endings have `ending: true`, empty choices, an `outcomeScore` 0-1 and `text` describing how the conversation ended. Node ids n1.., choice ids unique across the graph.",
  branching_story:
    "A branching story, 3-5 decisions deep. `nodes[0]` sets the scene; each non-ending node describes the situation and offers 2-3 `choices` with `score` 0-1 and `next`. Endings have `ending: true`, empty choices, an `outcomeScore` 0-1 and a `text` that shows the consequence. Node ids n1.., choice ids unique across the graph.",
  meeting_sim:
    "A meeting of 2-4 `participants` (ids p1..). `lines` are what they say, at `at` seconds (every 3-6 seconds), each under 20 words. 2-4 `moments` at given seconds pause the meeting and ask the candidate what to say (`prompt`), with 3-4 scored choices (ids unique across the item). Lines after a moment should make sense whatever was said.",
  phone_call:
    "A phone call. `participants` is the caller (and anyone else on the line). `lines` appear one at a time at `at` seconds, each under 20 words. 2-4 `moments` pause the call and ask the candidate how to respond, with 3-4 scored choices (ids unique across the item).",
  live_dashboard:
    "A real-time dashboard. `tickSeconds` 2-4; 2-4 `metrics` with 10-25 `values` each (same count), starting normal and developing a problem; set warnAbove/warnBelow. `alerts` are banner messages at seconds. 3-5 `actions` with scores 0-1; `correctAction` is best, and `windowFrom`-`windowTo` (seconds) is when acting is right — before it the signal is not yet clear, after it damage is done.",
  timed_decision:
    "A 40-70 second countdown (`durationSeconds`). `escalations` at roughly 10-second intervals describe the situation getting worse, each under 20 words. 3-4 `options` with scores 0-1; `correct` is the best. Reward acting decisively on the right option early.",
  live_code_run:
    "`code` is 5-20 lines that fail when run. `initialRun` is the console output of running it (error, stack line). 3-4 `fixes` (ids a-d), each with the `output` of rerunning after applying it — only `correctFix` produces a passing run; others fail differently or pass for the wrong reason.",
  swipe_cards:
    "A fast card sort. `left` and `right` are the two calls (2-3 words each, e.g. \"Escalate\" / \"Resolve\", \"Phishing\" / \"Safe\"). 6-8 `cards` (ids k1..), each ONE line under 14 words — a concrete case, not a definition — with `answer` left or right. Mix the answers; include two or three cards that look like one side but belong on the other. The stem is one short sentence saying what to sort.",
  quick_fire:
    "Five fast rounds against the clock. `secondsPerRound` 7-10. 4-6 `rounds` (ids q1..): a `prompt` under 14 words naming one concrete situation, and 2-4 `options` (ids a-d, 1-4 words each, e.g. \"Escalate\", \"Refund\", \"Resolve now\"). `correct` is the right option id. Rounds must be answerable in seconds by someone who knows the job — this tests instinct, not reading.",
  lightning_round:
    "Five rapid questions, ten seconds each, answered by TYPING one word, term or number — no options. `secondsPerRound` 10. 4-6 `rounds` (ids q1..): a `prompt` under 12 words that someone who knows the job answers instantly (a code, a limit, a term, a quick sum), and `accepted` listing every acceptable form (\"48\", \"48 hours\", \"two days\"). No trick questions; facts must be standard and current for a Pakistani telecom group.",
  estimate:
    "An estimate on a slider. `brief` gives the facts in 1-3 sentences with the numbers needed; add a small `table` or `chart` only if it helps. The stem asks for one figure. `sliderLabel` names it, `unit` is its unit (%, PKR m, hours, users…). `min`/`max` bracket it widely (the answer should not sit at either end), `step` suits the scale. `target` is the right value, worked out from the facts; `tolerance` is the margin for full marks (about 3-10% of the range). The rationale shows the working.",
  priority_matrix:
    "A 2×2 grid. Name the axes (`xLabel`/`yLabel`, e.g. Urgency and Importance) and their ends (`xLow`/`xHigh`, `yLow`/`yHigh`). 4-8 `items` (ids t1.., under 12 words each, concrete tasks from the department's work), each with its `quadrant`: first letter is the x end (h high, l low), second the y end — hh, hl, lh, ll. Use every quadrant at least once; include one or two that look urgent but are not important, or the reverse.",
  highlight_errors:
    "A piece of prose to proofread for substance, not spelling: an email, policy excerpt, report paragraph or message (`kind`, `title`, `from` for an email or message). 6-12 `sentences` (ids s1.., one sentence each, under 25 words) that read as one continuous text. 1-3 of them are wrong — a figure that contradicts another, a promise policy forbids, an illegal clause, a wrong process, an unsafe instruction. List them in `wrong`. The stem says what kind of mistake to find.",
  spreadsheet:
    "A small sheet. `columns` are the titles (row 1, columns A, B, C…). `rows` are the data rows (row 2 onwards), every row the same length as `columns`; put \"\" in the 1-4 cells the candidate must complete and real values everywhere else. `answers` gives each blank `cell` by reference (e.g. \"D3\") with `accepted` values — the number it should hold (\"150\", \"12.5%\"). Candidates may type a value or a formula; the formula is judged by its result. Make the blanks need a calculation a practitioner would do: totals, variance, growth, a rate, a weighted figure.",
  diagram_label:
    "A diagram the app draws from structure. `diagram.kind`: flow (steps left to right), layers (tiers top to bottom — give `groups` and each node a `group`), cycle or hub. 5-10 `nodes` (ids n1.., labels under 4 words, an `icon` from the list) and `edges` (from/to node ids, optional short label). `hiddenNodes` are 3-5 node ids whose labels the candidate must place; `distractors` are 1-2 plausible labels that belong nowhere. Choose a diagram where the hidden labels have one clear right place each.",
  diagram_question:
    "A diagram the app draws from structure (see diagram_label for `diagram`). The stem asks the candidate to click the node that answers it — the bottleneck, the missing control, the single point of failure, the step where it went wrong. Put the facts needed in the stem or in edge labels (volumes, times, owners). `answerNodes` is the 1-2 node ids that answer it. No hidden labels.",
  picture_question:
    "A workplace picture the app draws from icons: `scene.backdrop` sets the place, `scene.title` names it, and 5-10 `elements` are the things in it — each an `icon` from the list, a `label` under 4 words, an optional `note` under 6 words (a reading, a sign, a status: \"Door propped open\", \"Expiry 2024\"), and a position `x`/`y` as percentages (10-90, spread out, no two within 15 of each other). The stem asks the candidate to click what matters — every hazard, the fraud risk, what is losing the sale. `answerElements` lists the 1-3 element ids. Some non-answers should look suspicious at first glance.",
  story_questions:
    "A short work story from the department, 3-6 `paragraphs` (ids p1.., under 45 words each) with named people, times and figures. Then three questions: `momentPrompt` asks the candidate to tap the paragraph where something went wrong (`momentParagraph` is its id); `factPrompt` asks for one fact from the story they must have read closely, answered by typing (`factAnswers` lists the accepted forms); `writtenPrompt` asks what should have been done, in one or two sentences, marked by the rubric (`criteria`, `modelAnswer`, `keywords`). The stem is one line introducing the story.",
  architecture_review:
    "A system architecture: `diagram.kind` layers, with `groups` (e.g. Clients, Edge, Services, Data, External) and 6-11 `nodes` each in a group with an `icon` (server, database, balancer, cache, api, cloud, firewall, container…) and `edges` for the calls between them. Build in one or two real weaknesses — a single point of failure, a missing cache or queue under load, a database exposed to the internet, a synchronous call to a slow external system. The stem gives the context (traffic, an incident). `weakNodes` lists the 1-2 weak node ids. 3-4 `fixes` (ids a-d, under 16 words) describe changes; `correctFix` is the one that removes the weakness without creating another.",
  resource_juggling:
    "Allocate a limited `resource` (people, budget, hours) measured in `unit`. 3-5 `targets` with a `description` that gives the candidate what they need to judge importance (impact, customers affected, deadlines), the units each `need`s, and a hidden `weight` (importance per unit, 1-10). Total needs must exceed `total` by 30-60%.",
};

/* ------------------------------ building ------------------------------ */

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown) => (typeof v === "number" ? v : Number(v));
const list = <T = Raw>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const options = (v: unknown): QuestionOption[] =>
  list(v).map((o) => ({ id: str(o.id), text: str(o.text) }));

/** Small deterministic PRNG so a given item always shuffles the same way. */
function seeded(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function shuffle<T>(values: T[], seed: string): T[] {
  const out = [...values];
  const rand = seeded(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Shuffles choice options and relabels them a, b, c… Models put the right
 * answer in a favourite position; a candidate who learns that is measured on
 * the wrong thing.
 */
function shuffleChoices(
  opts: QuestionOption[],
  correct: string[],
  seed: string,
  extra?: Record<string, unknown>,
) {
  const mixed = shuffle(opts, seed);
  const relabel = new Map(mixed.map((o, i) => [o.id, String.fromCharCode(97 + i)]));
  return {
    options: mixed.map((o) => ({ id: relabel.get(o.id)!, text: o.text })),
    correct: correct.map((c) => relabel.get(c) ?? c),
    relabel,
    extra,
  };
}

const materials = (v: unknown): MaterialBlock[] =>
  list(v).map((m) => ({
    kind: (["email", "ticket", "note", "document", "brief", "social"].includes(str(m.kind)) ? m.kind : "note") as MaterialBlock["kind"],
    title: str(m.title) || undefined,
    from: str(m.from) || undefined,
    to: str(m.to) || undefined,
    meta: str(m.meta) || undefined,
    body: str(m.body),
  }));

const pairsOf = (v: unknown, a: string, b: string) =>
  Object.fromEntries(list(v).map((p) => [str(p[a]), str(p[b])]));

/** The written part's rubric, when the raw item has one. */
const rubricOf = (raw: Raw): AssessmentItem["scoringRubric"] =>
  list(raw.criteria).length
    ? {
        criteria: list(raw.criteria).map((c) => ({ id: str(c.id), description: str(c.description), points: num(c.points) || 1 })),
        modelAnswer: str(raw.modelAnswer),
        keywords: list<string>(raw.keywords).map(str),
      }
    : undefined;

const diagramOf = (v: unknown): DiagramSpec => {
  const d = (v ?? {}) as Raw;
  const kind = str(d.kind);
  return {
    kind: kind === "layers" || kind === "cycle" || kind === "hub" ? kind : "flow",
    title: str(d.title),
    groups: list(d.groups).map((g) => ({ id: str(g.id), label: str(g.label) })).filter((g) => g.id),
    nodes: list(d.nodes).map((n) => ({
      id: str(n.id),
      label: str(n.label),
      group: str(n.group) || undefined,
      icon: str(n.icon) || undefined,
    })),
    edges: list(d.edges).map((e) => ({ from: str(e.from), to: str(e.to), label: str(e.label) || undefined })),
  };
};

const tableOf = (v: unknown) => {
  const t = v as Raw | undefined;
  if (!t || !list(t.columns).length) return undefined;
  return { caption: str(t.caption) || undefined, columns: list<string>(t.columns).map(str), rows: list<unknown[]>(t.rows).map((r) => r.map(str)) };
};

const chartOf = (v: unknown) => {
  const c = v as Raw | undefined;
  if (!c || !list(c.series).length) return undefined;
  return {
    kind: (str(c.kind) === "line" ? "line" : "bar") as "line" | "bar",
    title: str(c.title),
    unit: str(c.unit) || undefined,
    labels: list<string>(c.labels).map(str),
    series: list(c.series).map((x) => ({ name: str(x.name), values: list<number>(x.values).map(num) })),
    axisFrom: c.axisFrom === undefined || c.axisFrom === null ? undefined : num(c.axisFrom),
  };
};

export interface BuildMeta {
  id: string;
  competencyId: string;
  difficulty: ProficiencyLevel;
  department?: string;
  source: AssessmentItem["source"];
}

/** Turns the generator's raw output (or a seed example) into a stored item. */
export function buildItem(type: QuestionType, raw: Raw, meta: BuildMeta): AssessmentItem {
  const base: AssessmentItem = {
    id: meta.id,
    competencyId: meta.competencyId,
    difficulty: meta.difficulty,
    tier: QUESTION_TYPES[type].tier,
    type,
    department: meta.department,
    subSkill: str(raw.subSkill),
    stem: str(raw.stem),
    rationale: str(raw.rationale),
    options: [],
    correct: [],
    source: meta.source,
  };
  const seed = meta.id;

  switch (type) {
    case "single_best":
    case "odd_one_out":
    case "code_output":
    case "scenario_mcq":
    case "data_interpretation":
    case "code_fill": {
      const mixed = shuffleChoices(options(raw.options), [str(raw.correct)], seed);
      const item: AssessmentItem = { ...base, options: mixed.options, correct: mixed.correct, assets: {} };
      if (type === "scenario_mcq") item.assets = { material: materials(raw.material) };
      if (type === "odd_one_out") {
        // Older bank items have no written part; they stay pick-only.
        const why = rubricOf(raw);
        if (why) {
          item.scoringRubric = why;
          item.assets = { justify: str(raw.justify) || "Why doesn't it belong?" };
        }
      }
      if (type === "data_interpretation") {
        const display = str(raw.display);
        const t = raw.table as Raw | undefined;
        const c = raw.chart as Raw | undefined;
        if (display !== "chart" && t) {
          item.assets = {
            table: { caption: str(t.caption) || undefined, columns: list<string>(t.columns).map(str), rows: list<unknown[]>(t.rows).map((r) => r.map(str)) },
          };
        } else if (c) {
          item.assets = {
            chart: {
              kind: str(c.kind) === "line" ? "line" : "bar",
              title: str(c.title),
              unit: str(c.unit) || undefined,
              labels: list<string>(c.labels).map(str),
              series: list(c.series).map((s) => ({ name: str(s.name), values: list<number>(s.values).map(num) })),
              axisFrom: c.axisFrom === undefined || c.axisFrom === null ? undefined : num(c.axisFrom),
            },
          };
        }
      }
      if (type === "code_output" || type === "code_fill") {
        const lines = list<string>(raw.code).map(str);
        item.assets = {
          code: {
            language: str(raw.language),
            lines,
            blankLine: type === "code_fill" ? num(raw.blankLine) - 1 : undefined,
          },
        };
      }
      return item;
    }

    case "multi_select": {
      const mixed = shuffleChoices(options(raw.options), list<string>(raw.correct).map(str), seed);
      return { ...base, options: mixed.options, correct: mixed.correct };
    }

    case "true_false_reason":
      return {
        ...base,
        assets: { statement: str(raw.statement), reasons: options(raw.reasons) },
        key: { truth: Boolean(raw.isTrue), reason: str(raw.correctReason) },
      };

    case "situational_judgment": {
      const actions = list(raw.actions);
      return {
        ...base,
        assets: { actions: actions.map((x) => ({ id: str(x.id), text: str(x.text) })) },
        key: { ratings: Object.fromEntries(actions.map((x) => [str(x.id), Math.round(num(x.rating))])) },
      };
    }

    case "short_answer":
      return {
        ...base,
        scoringRubric: {
          criteria: list(raw.criteria).map((c) => ({ id: str(c.id), description: str(c.description), points: num(c.points) || 1 })),
          modelAnswer: str(raw.modelAnswer),
          keywords: list<string>(raw.keywords).map(str),
        },
      };

    case "fill_blank":
      return { ...base, key: { accepted: list<string>(raw.accepted).map(str) } };

    case "ranking": {
      const items = options(raw.items);
      const why = rubricOf(raw);
      return {
        ...base,
        assets: { items: shuffle(items, seed), justify: why ? str(raw.justify) || "Why this order?" : undefined },
        key: { order: list<string>(raw.correctOrder).map(str) },
        scoringRubric: why,
      };
    }

    case "reverse_question":
      return { ...base, assets: { statement: str(raw.answer) }, scoringRubric: rubricOf(raw) };

    case "lightning_round": {
      const rounds = list(raw.rounds);
      return {
        ...base,
        assets: {
          secondsPerRound: Math.min(15, Math.max(8, Math.round(num(raw.secondsPerRound) || 10))),
          rounds: rounds.map((r) => ({ id: str(r.id), prompt: str(r.prompt), options: [] })),
        },
        key: { answers: Object.fromEntries(rounds.map((r) => [str(r.id), list<string>(r.accepted).map(str)])) },
      };
    }

    case "estimate": {
      const min = num(raw.min);
      const max = num(raw.max);
      const tolerance = Math.abs(num(raw.tolerance)) || (max - min) * 0.05;
      return {
        ...base,
        assets: {
          material: str(raw.brief) ? [{ kind: "brief", body: str(raw.brief) }] : undefined,
          table: tableOf(raw.table),
          chart: chartOf(raw.chart),
          estimate: { min, max, step: Math.abs(num(raw.step)) || 1, unit: str(raw.unit), label: str(raw.sliderLabel) || "Your estimate" },
        },
        // Credit falls from full at the tolerance to nothing a quarter of the scale away.
        key: { target: num(raw.target), tolerance, zeroAt: Math.max(tolerance * 3, (max - min) * 0.25) },
      };
    }

    case "priority_matrix": {
      const items = list(raw.items);
      return {
        ...base,
        assets: {
          matrix: {
            x: { label: str(raw.xLabel), low: str(raw.xLow), high: str(raw.xHigh) },
            y: { label: str(raw.yLabel), low: str(raw.yLow), high: str(raw.yHigh) },
          },
          items: shuffle(items.map((i) => ({ id: str(i.id), text: str(i.text) })), seed),
        },
        key: { pairs: Object.fromEntries(items.map((i) => [str(i.id), str(i.quadrant)])) },
      };
    }

    case "highlight_errors": {
      const kind = str(raw.kind);
      return {
        ...base,
        assets: {
          passage: {
            title: str(raw.title),
            kind: kind === "policy" || kind === "report" || kind === "message" ? kind : "email",
            from: str(raw.from) || undefined,
            sentences: options(raw.sentences),
          },
        },
        key: { lines: list<string>(raw.wrong).map(str) },
      };
    }

    case "spreadsheet": {
      const answers = list(raw.answers).map((x) => ({ cell: str(x.cell).toUpperCase().replace(/\$/g, ""), accepted: list<string>(x.accepted).map(str) }));
      const columns = list<string>(raw.columns).map(str);
      const rows = list<unknown[]>(raw.rows).map((r) => columns.map((_, i) => str(r[i])));
      // The cells to complete are blank in what the candidate sees, whatever the model wrote there.
      for (const { cell } of answers) {
        const at = parseRef(cell);
        if (at && at.row >= 2 && rows[at.row - 2]) rows[at.row - 2][at.col] = "";
      }
      return {
        ...base,
        assets: { sheet: { title: str(raw.title), columns, rows, inputs: answers.map((a) => a.cell) } },
        key: { cells: Object.fromEntries(answers.map((a) => [a.cell, a.accepted])) },
      };
    }

    case "diagram_label": {
      const d = diagramOf(raw.diagram);
      const hidden = new Set(list<string>(raw.hiddenNodes).map(str));
      const labels = [
        ...d.nodes.filter((n) => hidden.has(n.id)).map((n) => ({ node: n.id, text: n.label })),
        ...list<string>(raw.distractors).map((text) => ({ node: "", text: str(text) })),
      ];
      const chips = shuffle(labels, seed).map((l, i) => ({ ...l, id: `l${i + 1}` }));
      return {
        ...base,
        assets: {
          // A hidden node's label is the answer, so it never leaves the server.
          diagram: { ...d, nodes: d.nodes.map((n) => (hidden.has(n.id) ? { ...n, label: "", hidden: true } : n)) },
          items: chips.map((c) => ({ id: c.id, text: c.text })),
        },
        key: { pairs: Object.fromEntries(chips.filter((c) => c.node).map((c) => [c.node, c.id])) },
      };
    }

    case "diagram_question":
      return { ...base, assets: { diagram: diagramOf(raw.diagram) }, key: { lines: list<string>(raw.answerNodes).map(str) } };

    case "picture_question": {
      const sc = (raw.scene ?? {}) as Raw;
      return {
        ...base,
        assets: {
          scene: {
            title: str(sc.title),
            backdrop: str(sc.backdrop) || "office",
            elements: list(sc.elements).map((e) => ({
              id: str(e.id),
              icon: str(e.icon),
              label: str(e.label),
              note: str(e.note) || undefined,
              x: Math.min(92, Math.max(8, num(e.x))),
              y: Math.min(90, Math.max(10, num(e.y))),
            })),
          },
        },
        key: { lines: list<string>(raw.answerElements).map(str) },
      };
    }

    case "story_questions":
      return {
        ...base,
        assets: {
          story: { title: str(raw.title), paragraphs: options(raw.paragraphs) },
          subQuestions: [
            { id: "moment", kind: "moment", prompt: str(raw.momentPrompt) },
            { id: "fact", kind: "fact", prompt: str(raw.factPrompt) },
            { id: "written", kind: "written", prompt: str(raw.writtenPrompt) },
          ],
        },
        key: { lines: [str(raw.momentParagraph)], answers: { fact: list<string>(raw.factAnswers).map(str) } },
        scoringRubric: rubricOf(raw),
      };

    case "architecture_review": {
      const mixed = shuffleChoices(options(raw.fixes), [str(raw.correctFix)], seed);
      return {
        ...base,
        options: mixed.options,
        correct: mixed.correct,
        assets: { diagram: { ...diagramOf(raw.diagram), kind: "layers" } },
        key: { lines: list<string>(raw.weakNodes).map(str) },
      };
    }

    case "code_order": {
      const lines = list<string>(raw.lines).map(str);
      const items = lines.map((text, i) => ({ id: `c${i + 1}`, text }));
      let mixed = shuffle(items, seed);
      // A shuffle that lands in the right order is not a question.
      if (mixed.every((x, i) => x.id === items[i].id)) mixed = [...mixed.slice(1), mixed[0]];
      return {
        ...base,
        assets: { items: mixed, code: { language: str(raw.language), lines: [] } },
        key: { order: items.map((x) => x.id) },
      };
    }

    case "inbox_triage":
      return {
        ...base,
        assets: {
          messages: list(raw.messages).map((m) => ({ id: str(m.id), from: str(m.from), subject: str(m.subject), body: str(m.body), meta: str(m.meta) || undefined })),
          actions: options(raw.actions),
        },
        key: { order: list<string>(raw.correctOrder).map(str), pairs: pairsOf(raw.messageActions, "message", "action") },
      };

    case "document_review": {
      const d = (raw.document ?? {}) as Raw;
      return {
        ...base,
        assets: { document: { title: str(d.title), lines: options(d.lines) } },
        key: { lines: list<string>(raw.faultyLines).map(str) },
      };
    }

    case "chat_reply": {
      const chat = list(raw.chat).map((t) => ({ from: (str(t.from) === "you" ? "you" : "them") as "you" | "them", name: str(t.name), text: str(t.text) }));
      if (Array.isArray(raw.options) && raw.options.length) {
        const mixed = shuffleChoices(options(raw.options), [str(raw.correct)], seed);
        return { ...base, options: mixed.options, correct: mixed.correct, assets: { chat } };
      }
      return {
        ...base,
        assets: { chat },
        scoringRubric: {
          criteria: list(raw.criteria).map((c) => ({ id: str(c.id), description: str(c.description), points: num(c.points) || 1 })),
          modelAnswer: str(raw.modelAnswer),
          keywords: list<string>(raw.keywords).map(str),
        },
      };
    }

    case "matching":
      return {
        ...base,
        assets: { items: options(raw.items), targets: shuffle(options(raw.targets), seed) },
        key: { pairs: pairsOf(raw.pairs, "item", "target") },
      };

    case "categorize":
      return {
        ...base,
        assets: { items: shuffle(options(raw.items), seed), targets: options(raw.buckets) },
        key: { pairs: pairsOf(raw.pairs, "item", "bucket") },
      };

    case "hotspot": {
      const screen = (raw.screen ?? {}) as Raw;
      return {
        ...base,
        assets: {
          screen: {
            title: str(screen.title),
            sections: list(screen.sections).map((s) => ({
              title: str(s.title),
              fields: list(s.fields).map((f) => ({ id: str(f.id), label: str(f.label), value: str(f.value) })),
            })),
          },
        },
        key: { lines: list<string>(raw.problemFields).map(str) },
      };
    }

    case "form_fill": {
      const form = (raw.form ?? {}) as Raw;
      return {
        ...base,
        assets: {
          material: materials(raw.material),
          form: {
            title: str(form.title),
            fields: list(form.fields).map((f) => ({
              id: str(f.id),
              label: str(f.label),
              value: str(f.value) || undefined,
              choices: list<string>(f.choices).map(str).filter(Boolean).length ? list<string>(f.choices).map(str) : undefined,
            })),
          },
        },
        key: {
          fields: Object.fromEntries(list(raw.answers).map((x) => [str(x.field), list<string>(x.accepted).map(str)])),
        },
      };
    }

    case "spot_difference": {
      const o = (raw.original ?? {}) as Raw;
      const r = (raw.revised ?? {}) as Raw;
      return {
        ...base,
        assets: {
          document: { title: str(o.title), lines: options(o.lines) },
          revised: { title: str(r.title), lines: options(r.lines) },
        },
        key: { lines: list<string>(raw.changedLines).map(str) },
      };
    }

    case "code_debug": {
      const mixed = shuffleChoices(options(raw.fixes), [str(raw.correctFix)], seed);
      return {
        ...base,
        options: mixed.options,
        correct: mixed.correct,
        assets: { code: { language: str(raw.language), lines: list<string>(raw.code).map(str) } },
        key: { lines: list<number>(raw.buggyLines).map((n) => codeLineId(num(n) - 1)) },
      };
    }

    case "live_inbox": {
      const messages = list(raw.messages);
      const timeline: TimelineEvent[] = messages
        .map((m) => ({ at: Math.max(0, Math.round(num(m.arrivesAt))), kind: "message" as const, ref: str(m.id) }))
        .sort((a, b) => a.at - b.at);
      const deadlines = Object.fromEntries(
        messages.filter((m) => num(m.deadlineSeconds) > 0).map((m) => [str(m.id), Math.round(num(m.deadlineSeconds))]),
      );
      return {
        ...base,
        assets: {
          durationSeconds: Math.round(num(raw.durationSeconds)),
          actions: options(raw.actions),
          messages: messages.map((m) => ({ id: str(m.id), from: str(m.from), subject: str(m.subject), body: str(m.body), meta: str(m.meta) || undefined })),
        },
        timeline,
        key: { pairs: pairsOf(messages, "id", "correctAction"), deadlines },
      };
    }

    case "live_chat":
    case "branching_story": {
      const nodes: BranchNode[] = list(raw.nodes).map((n) => ({
        id: str(n.id),
        speaker: str(n.speaker) || undefined,
        text: str(n.text),
        ending: Boolean(n.ending),
        outcomeScore: n.ending ? num(n.outcomeScore) : undefined,
        choices: n.ending
          ? []
          : list(n.choices).map((c) => ({ id: str(c.id), text: str(c.text), next: str(c.next) || undefined, score: num(c.score) })),
      }));
      return { ...base, branches: nodes };
    }

    case "meeting_sim":
    case "phone_call": {
      const moments = list(raw.moments);
      const timeline: TimelineEvent[] = [
        ...list(raw.lines).map((l) => ({ at: Math.round(num(l.at)), kind: "say" as const, speaker: str(l.speaker), text: str(l.text) })),
        ...moments.map((m) => ({ at: Math.round(num(m.at)), kind: "moment" as const, ref: str(m.id) })),
      ].sort((a, b) => a.at - b.at || (a.kind === "say" ? -1 : 1));
      return {
        ...base,
        assets: { participants: list(raw.participants).map((p) => ({ id: str(p.id), name: str(p.name), role: str(p.role) })) },
        timeline,
        branches: moments.map((m) => ({
          id: str(m.id),
          text: str(m.prompt),
          choices: list(m.choices).map((c) => ({ id: str(c.id), text: str(c.text), score: num(c.score) })),
        })),
      };
    }

    case "live_dashboard": {
      const metrics = list(raw.metrics).map((m) => ({
        id: str(m.id),
        label: str(m.label),
        unit: str(m.unit) || undefined,
        values: list<number>(m.values).map(num),
        warnAbove: m.warnAbove === undefined || m.warnAbove === null ? undefined : num(m.warnAbove),
        warnBelow: m.warnBelow === undefined || m.warnBelow === null ? undefined : num(m.warnBelow),
      }));
      const tick = Math.max(1, Math.round(num(raw.tickSeconds) || 3));
      const actions = list(raw.actions);
      return {
        ...base,
        assets: {
          metrics,
          tickSeconds: tick,
          durationSeconds: tick * Math.max(...metrics.map((m) => m.values.length), 0),
          actions: actions.map((x) => ({ id: str(x.id), text: str(x.text) })),
        },
        timeline: list(raw.alerts).map((x) => ({ at: Math.round(num(x.at)), kind: "escalate" as const, text: str(x.text) })).sort((a, b) => a.at - b.at),
        key: {
          action: str(raw.correctAction),
          window: [Math.round(num(raw.windowFrom)), Math.round(num(raw.windowTo))],
          optionScores: Object.fromEntries(actions.map((x) => [str(x.id), num(x.score)])),
        },
      };
    }

    case "timed_decision": {
      const raws = list(raw.options);
      const mixed = shuffleChoices(raws.map((o) => ({ id: str(o.id), text: str(o.text) })), [str(raw.correct)], seed);
      const scores = Object.fromEntries(raws.map((o) => [mixed.relabel.get(str(o.id)) ?? str(o.id), num(o.score)]));
      return {
        ...base,
        options: mixed.options,
        correct: mixed.correct,
        assets: { durationSeconds: Math.round(num(raw.durationSeconds)) },
        timeline: list(raw.escalations).map((x) => ({ at: Math.round(num(x.at)), kind: "escalate" as const, text: str(x.text) })).sort((a, b) => a.at - b.at),
        key: { optionScores: scores },
      };
    }

    case "live_code_run": {
      const fixes = list(raw.fixes);
      const mixed = shuffleChoices(fixes.map((f) => ({ id: str(f.id), text: str(f.text) })), [str(raw.correctFix)], seed);
      return {
        ...base,
        options: mixed.options,
        correct: mixed.correct,
        assets: {
          code: { language: str(raw.language), lines: list<string>(raw.code).map(str) },
          initialRun: list<string>(raw.initialRun).map(str),
          runOutputs: Object.fromEntries(fixes.map((f) => [mixed.relabel.get(str(f.id)) ?? str(f.id), list<string>(f.output).map(str)])),
        },
      };
    }

    case "swipe_cards": {
      const cards = list(raw.cards);
      return {
        ...base,
        assets: {
          targets: [
            { id: "left", text: str(raw.left) },
            { id: "right", text: str(raw.right) },
          ],
          items: shuffle(cards.map((c) => ({ id: str(c.id), text: str(c.text) })), seed),
        },
        key: { pairs: Object.fromEntries(cards.map((c) => [str(c.id), str(c.answer) === "right" ? "right" : "left"])) },
      };
    }

    case "quick_fire": {
      const rounds = list(raw.rounds);
      return {
        ...base,
        assets: {
          secondsPerRound: Math.round(num(raw.secondsPerRound) || 8),
          rounds: rounds.map((r) => ({ id: str(r.id), prompt: str(r.prompt), options: options(r.options) })),
        },
        key: { pairs: Object.fromEntries(rounds.map((r) => [str(r.id), str(r.correct)])) },
      };
    }

    case "resource_juggling": {
      const targets = list(raw.targets);
      return {
        ...base,
        assets: {
          allocation: {
            resource: str(raw.resource),
            unit: str(raw.unit),
            total: Math.round(num(raw.total)),
            targets: targets.map((t) => ({ id: str(t.id), label: str(t.label), description: str(t.description), need: Math.round(num(t.need)) })),
          },
        },
        key: { weights: Object.fromEntries(targets.map((t) => [str(t.id), num(t.weight)])) },
      };
    }
  }
}
