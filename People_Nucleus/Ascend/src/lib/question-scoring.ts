import {
  LEGACY_KIND_TYPE,
  QUESTION_TYPES,
  SCENE_ICONS,
  type QuestionTier,
  type QuestionType,
} from "./question-types";
import { cellMatches, parseRef, resolveCell } from "./sheet";
import type {
  AnswerKey,
  AssessmentItem,
  BranchNode,
  QuestionAnswer,
  QuestionOption,
} from "./types";

/* ==================================================================== *
 * Scoring, redaction and validation for every question format.
 *
 * Pure functions, no I/O: the API grades with them, the generator validates
 * with them, and the evaluation transcript describes answers with them. The
 * one format that cannot be scored here is a written answer, which the
 * server sends to the AI marker (lib/server/question-gen.ts) and only falls
 * back to the keyword scorer below when that is unavailable.
 * ==================================================================== */

/** A score at or above this counts as "correct" in views that count right answers. */
export const PASS_SCORE = 0.6;

export function typeOf(item: Pick<AssessmentItem, "type" | "kind">): QuestionType {
  return item.type ?? LEGACY_KIND_TYPE[item.kind ?? "single"];
}

export function tierOf(item: Pick<AssessmentItem, "type" | "kind" | "tier">): QuestionTier {
  return item.tier ?? QUESTION_TYPES[typeOf(item)].tier;
}

/** Written answers go to the AI marker rather than the arithmetic below. */
export function isWritten(item: AssessmentItem): boolean {
  const type = typeOf(item);
  return type === "short_answer" || type === "reverse_question" || (type === "chat_reply" && item.options.length === 0);
}

/**
 * The share of the mark that comes from a written part, for formats that
 * pair something done on screen with a line or two of reasoning. That part
 * goes to the AI marker; 0 when the item has no written part.
 */
export function writtenShare(item: Pick<AssessmentItem, "type" | "kind" | "scoringRubric">): number {
  if (!item.scoringRubric) return 0;
  switch (typeOf(item)) {
    case "odd_one_out":
      return 0.4;
    case "ranking":
      return 0.3;
    case "story_questions":
      return 1 / 3;
    default:
      return 0;
  }
}

/** What the marker needs to see, besides the question, to judge a written part fairly. */
export function writtenContext(item: AssessmentItem, answer: QuestionAnswer): string[] {
  const a = item.assets ?? {};
  switch (typeOf(item)) {
    case "reverse_question":
      return [`THE ANSWER THE CANDIDATE WAS GIVEN: ${a.statement ?? ""}`, "TASK: the candidate wrote the question or situation that this answers."];
    case "odd_one_out":
      return [
        `OPTIONS:\n${item.options.map((o) => `- ${o.id}: ${o.text}`).join("\n")}`,
        `THE ODD ONE OUT IS: ${item.options.find((o) => item.correct.includes(o.id))?.text ?? ""}`,
        `THE CANDIDATE PICKED: ${item.options.find((o) => o.id === answer.selected?.[0])?.text ?? "nothing"}`,
        `TASK: ${a.justify ?? "Explain why it does not belong."}`,
      ];
    case "ranking": {
      const text = (id: string) => a.items?.find((i) => i.id === id)?.text ?? id;
      return [
        `THE CANDIDATE'S ORDER:\n${(answer.order ?? []).map((id, i) => `${i + 1}. ${text(id)}`).join("\n")}`,
        `TASK: ${a.justify ?? "Justify the order."}`,
      ];
    }
    case "story_questions":
      return [
        `STORY — ${a.story?.title ?? ""}:\n${(a.story?.paragraphs ?? []).map((p) => p.text).join("\n")}`,
        `TASK: ${a.subQuestions?.find((q) => q.kind === "written")?.prompt ?? ""}`,
      ];
    case "chat_reply":
      return a.chat?.length ? [`CONVERSATION:\n${a.chat.map((t) => `${t.name}: ${t.text}`).join("\n")}`] : [];
    default:
      return [];
  }
}

/** Line ids for code: "L1".."Ln", so a line can be clicked and keyed like any other. */
export const codeLineId = (index: number) => `L${index + 1}`;

/* ------------------------------------------------------------------ *
 * Redaction
 * ------------------------------------------------------------------ */

/** The item as the candidate may see it: no key, no scores, no rationale. */
export type PublicItem = Omit<AssessmentItem, "correct" | "rationale" | "key" | "scoringRubric">;

export function toPublic(item: AssessmentItem): PublicItem {
  const { correct: _c, rationale: _r, key: _k, scoringRubric: _s, ...rest } = item;
  void _c;
  void _r;
  void _k;
  void _s;
  return {
    ...rest,
    type: typeOf(item),
    tier: tierOf(item),
    branches: item.branches?.map((node) => ({
      id: node.id,
      speaker: node.speaker,
      // An ending's text is the outcome, earned by reaching it — but it is
      // only shown once reached, so it still travels with the node.
      text: node.text,
      ending: node.ending,
      choices: node.choices.map(({ id, text, next }) => ({ id, text, next })),
    })),
  };
}

/** What the candidate is shown after answering, to learn from. */
export interface Reveal {
  correct: string[];
  key?: AnswerKey;
  branches?: BranchNode[];
  modelAnswer?: string;
  rationale: string;
}

export function revealFor(item: AssessmentItem): Reveal {
  return {
    correct: item.correct,
    key: item.key,
    branches: item.branches,
    modelAnswer: item.scoringRubric?.modelAnswer,
    rationale: item.rationale,
  };
}

/* ------------------------------------------------------------------ *
 * Scoring
 * ------------------------------------------------------------------ */

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);
const round2 = (n: number) => Math.round(clamp01(n) * 100) / 100;

/** Credit for picking a set: right picks minus wrong picks, over the key. */
function setScore(picked: string[] = [], key: string[] = []): number {
  if (!key.length) return 0;
  const want = new Set(key);
  const chosen = new Set(picked);
  let hits = 0;
  let misses = 0;
  for (const id of chosen) {
    if (want.has(id)) hits++;
    else misses++;
  }
  return clamp01((hits - misses) / want.size);
}

/** Share of pairs placed in the same relative order as the key. */
function orderScore(given: string[] = [], key: string[] = []): number {
  if (key.length < 2) return 0;
  const position = new Map(given.map((id, i) => [id, i]));
  let agree = 0;
  let pairs = 0;
  for (let i = 0; i < key.length; i++) {
    for (let j = i + 1; j < key.length; j++) {
      pairs++;
      const a = position.get(key[i]);
      const b = position.get(key[j]);
      if (a !== undefined && b !== undefined && a < b) agree++;
    }
  }
  return pairs ? agree / pairs : 0;
}

/** Share of key pairs the candidate reproduced. */
function pairScore(given: Record<string, string> = {}, key: Record<string, string> = {}): number {
  const entries = Object.entries(key);
  if (!entries.length) return 0;
  return entries.filter(([k, v]) => given[k] === v).length / entries.length;
}

/** Normalises a typed answer: case, spacing, currency, thousands separators. */
export function normaliseText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[,\s]+/g, " ")
    .replace(/[£$€₨%]|\bpkr\b|\brs\.?\b/g, "")
    .replace(/[^\p{L}\p{N}. -]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.$/, "");
}

function textMatches(given: string | undefined, accepted: string[] = []): boolean {
  if (!given?.trim()) return false;
  const g = normaliseText(given);
  const gNum = Number(g.replace(/ /g, ""));
  return accepted.some((a) => {
    const n = normaliseText(a);
    if (n === g) return true;
    const aNum = Number(n.replace(/ /g, ""));
    if (Number.isFinite(aNum) && Number.isFinite(gNum) && n !== "" && g !== "") {
      return Math.abs(aNum - gNum) <= Math.max(Math.abs(aNum) * 0.01, 1e-9);
    }
    return false;
  });
}

/** Walks a branching graph along the chosen ids, collecting what was decided. */
function walk(nodes: BranchNode[], path: string[] = []) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let node: BranchNode | undefined = nodes[0];
  const scores: number[] = [];
  const steps: { node: BranchNode; choice: BranchNode["choices"][number] }[] = [];
  for (const choiceId of path) {
    if (!node || node.ending) break;
    const choice: BranchNode["choices"][number] | undefined = node.choices.find((c) => c.id === choiceId);
    if (!choice) break;
    scores.push(clamp01(choice.score ?? 0));
    steps.push({ node, choice });
    node = choice.next ? byId.get(choice.next) : undefined;
  }
  return { scores, steps, ending: node?.ending ? node : undefined };
}

/** The highest-scoring choice at every step, from the first node to an ending. */
export function bestPath(nodes: BranchNode[]): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const path: string[] = [];
  let node: BranchNode | undefined = nodes[0];
  while (node && !node.ending && path.length < 12) {
    const best: BranchNode["choices"][number] | undefined = [...node.choices].sort((x, y) => (y.score ?? 0) - (x.score ?? 0))[0];
    if (!best) break;
    path.push(best.id);
    node = best.next ? byId.get(best.next) : undefined;
  }
  return path;
}

/** The best total value achievable — targets filled in order of importance. */
function optimalAllocationValue(
  targets: { id: string; need: number }[],
  total: number,
  weights: Record<string, number>,
): number {
  let left = total;
  let value = 0;
  for (const t of [...targets].sort((a, b) => (weights[b.id] ?? 0) - (weights[a.id] ?? 0))) {
    const given = Math.min(t.need, left);
    left -= given;
    value += (weights[t.id] ?? 0) * given;
  }
  return value;
}

/**
 * Scores an answer from 0 to 1.
 *
 * Partial credit wherever the format has parts — four of five ranked right is
 * not the same evidence as none — because a measurement built on all-or-
 * nothing marks throws most of what the answer shows away.
 */
/**
 * The mark for an answer, 0..1. For formats with a written part, `written`
 * is that part's mark from the AI marker; without it the keywords stand in.
 */
export function scoreAnswer(item: AssessmentItem, answer: QuestionAnswer, written?: number): number {
  const share = writtenShare(item);
  const done = scoreOnScreen(item, answer);
  if (!share) return done;
  const said = written ?? keywordScore(item, answer.text);
  return round2((1 - share) * done + share * said);
}

/** The mark for what was done on screen — the whole mark for most formats. */
function scoreOnScreen(item: AssessmentItem, answer: QuestionAnswer): number {
  const key = item.key ?? {};
  const pick = answer.selected?.[0];
  const type = typeOf(item);

  switch (type) {
    case "reverse_question":
      return round2(keywordScore(item, answer.text));

    case "lightning_round": {
      const wanted = Object.entries(key.answers ?? {});
      if (!wanted.length) return 0;
      return round2(wanted.filter(([id, accepted]) => textMatches(answer.texts?.[id], accepted)).length / wanted.length);
    }

    case "estimate": {
      const target = key.target;
      if (target === undefined || typeof answer.value !== "number" || !Number.isFinite(answer.value)) return 0;
      const off = Math.abs(answer.value - target);
      const tol = key.tolerance ?? 0;
      if (off <= tol) return 1;
      const zero = Math.max(key.zeroAt ?? tol * 3, tol + 1e-9);
      return round2(1 - (off - tol) / (zero - tol));
    }

    case "priority_matrix": {
      const wanted = Object.entries(key.pairs ?? {});
      if (!wanted.length) return 0;
      // Right quadrant: full credit. Right on one axis: half.
      const each = wanted.map(([id, q]): number => {
        const g = answer.pairs?.[id];
        if (!g) return 0;
        if (g === q) return 1;
        return g[0] === q[0] || g[1] === q[1] ? 0.5 : 0;
      });
      return round2(each.reduce((s, n) => s + n, 0) / wanted.length);
    }

    case "highlight_errors":
    case "diagram_question":
    case "picture_question":
      return round2(setScore(answer.selected, key.lines));

    case "spreadsheet": {
      const sheet = item.assets?.sheet;
      const wanted = Object.entries(key.cells ?? {});
      if (!sheet || !wanted.length) return 0;
      const inputs = answer.cells ?? {};
      return round2(wanted.filter(([ref, accepted]) => cellMatches(resolveCell(sheet, inputs, ref), accepted)).length / wanted.length);
    }

    case "diagram_label":
      return round2(pairScore(answer.pairs, key.pairs));

    case "story_questions": {
      const moment = (key.lines ?? []).length && answer.selected?.[0] === key.lines?.[0] ? 1 : 0;
      const fact = textMatches(answer.texts?.fact, key.answers?.fact) ? 1 : 0;
      return round2((moment + fact) / 2);
    }

    case "architecture_review": {
      const where = setScore(answer.selected, key.lines);
      const fix = answer.fix && item.correct.includes(answer.fix) ? 1 : 0;
      return round2(0.6 * where + 0.4 * fix);
    }

    case "single_best":
    case "odd_one_out":
    case "scenario_mcq":
    case "data_interpretation":
    case "code_output":
    case "code_fill":
      return pick && item.correct.includes(pick) ? 1 : 0;

    case "chat_reply":
      if (item.options.length) return pick && item.correct.includes(pick) ? 1 : 0;
      return round2(keywordScore(item, answer.text));

    case "short_answer":
      return round2(keywordScore(item, answer.text));

    case "multi_select":
      return round2(setScore(answer.selected, item.correct));

    case "true_false_reason": {
      if (answer.truth === undefined || answer.truth !== key.truth) return 0;
      return answer.reason && answer.reason === key.reason ? 1 : 0.5;
    }

    case "situational_judgment": {
      const ratings = key.ratings ?? {};
      const ids = Object.keys(ratings);
      if (!ids.length) return 0;
      const each = ids.map((id) => {
        const given = answer.ratings?.[id];
        return given ? 1 - Math.abs(given - ratings[id]) / 3 : 0;
      });
      return round2(each.reduce((s, n) => s + n, 0) / ids.length);
    }

    case "fill_blank":
      return textMatches(answer.text, key.accepted) ? 1 : 0;

    case "ranking":
    case "code_order":
      return round2(orderScore(answer.order, key.order));

    case "inbox_triage":
      return round2(0.5 * orderScore(answer.order, key.order) + 0.5 * pairScore(answer.pairs, key.pairs));

    case "document_review":
    case "hotspot":
    case "spot_difference":
      return round2(setScore(answer.selected, key.lines));

    case "code_debug": {
      const line = setScore(answer.selected, key.lines);
      const fix = answer.fix && item.correct.includes(answer.fix) ? 1 : 0;
      return round2(0.5 * line + 0.5 * fix);
    }

    case "matching":
    case "categorize":
    case "swipe_cards":
    case "quick_fire":
      return round2(pairScore(answer.pairs, key.pairs));

    case "form_fill": {
      const fields = Object.entries(key.fields ?? {});
      if (!fields.length) return 0;
      const right = fields.filter(([id, accepted]) => textMatches(answer.fields?.[id], accepted));
      return round2(right.length / fields.length);
    }

    case "live_inbox": {
      const wanted = Object.entries(key.pairs ?? {});
      if (!wanted.length) return 0;
      const each: number[] = wanted.map(([messageId, action]) => {
        if (answer.pairs?.[messageId] !== action) return 0;
        const deadline = key.deadlines?.[messageId];
        const after = answer.handledAfter?.[messageId];
        // Right call, too late: half credit. Urgency is part of the skill.
        return deadline !== undefined && after !== undefined && after > deadline ? 0.5 : 1;
      });
      return round2(each.reduce((s, n) => s + n, 0) / wanted.length);
    }

    case "live_chat":
    case "branching_story": {
      const { scores, ending } = walk(item.branches ?? [], answer.path);
      if (!scores.length) return 0;
      const decisions = scores.reduce((s, n) => s + n, 0) / scores.length;
      const outcome = ending ? clamp01(ending.outcomeScore ?? decisions) : 0;
      return round2(0.5 * decisions + 0.5 * outcome);
    }

    case "meeting_sim":
    case "phone_call": {
      const moments = (item.timeline ?? []).filter((e) => e.kind === "moment" && e.ref);
      if (!moments.length) return 0;
      const nodes = new Map((item.branches ?? []).map((n) => [n.id, n]));
      const each = moments.map((m) => {
        const node = nodes.get(m.ref!);
        const choice = node?.choices.find((c) => c.id === answer.choices?.[m.ref!]);
        return clamp01(choice?.score ?? 0);
      });
      return round2(each.reduce((s, n) => s + n, 0) / moments.length);
    }

    case "live_dashboard": {
      if (!answer.action) return 0;
      const base =
        answer.action === key.action ? 1 : clamp01(key.optionScores?.[answer.action] ?? 0);
      const [from, to] = key.window ?? [0, Number.POSITIVE_INFINITY];
      const at = answer.actedAt ?? 0;
      // Acting before the signal is clear is a guess; acting after the window
      // is the right call too late. Both are half the evidence of acting well.
      const timing = at < from || at > to ? 0.5 : 1;
      return round2(base * timing);
    }

    case "timed_decision": {
      if (!answer.action) return 0;
      const base =
        key.optionScores?.[answer.action] ?? (item.correct.includes(answer.action) ? 1 : 0);
      const stage = Math.floor((answer.actedAt ?? 0) / 10);
      return round2(clamp01(base) * Math.max(0.4, 1 - 0.15 * stage));
    }

    case "live_code_run": {
      const attempts = answer.attempts ?? [];
      const firstRight = attempts.findIndex((id) => item.correct.includes(id));
      if (firstRight < 0) return 0;
      return [1, 0.6, 0.3][firstRight] ?? 0.2;
    }

    case "resource_juggling": {
      const spec = item.assets?.allocation;
      const weights = key.weights ?? {};
      if (!spec) return 0;
      const given = spec.targets.map((t) => ({
        id: t.id,
        need: t.need,
        units: Math.max(0, Number(answer.allocation?.[t.id] ?? 0)),
      }));
      const spent = given.reduce((s, g) => s + g.units, 0);
      // Over-allocation is not possible in the UI; if it arrives anyway, the
      // budget is honoured by scaling down rather than rewarding the overspend.
      const scale = spent > spec.total ? spec.total / spent : 1;
      const value = given.reduce(
        (s, g) => s + (weights[g.id] ?? 0) * Math.min(g.need, g.units * scale),
        0,
      );
      const best = optimalAllocationValue(spec.targets, spec.total, weights);
      return round2(best ? value / best : 0);
    }
  }
}

/** Fallback marking for written answers: share of the rubric's key terms used. */
export function keywordScore(item: AssessmentItem, text: string | undefined): number {
  const words = item.scoringRubric?.keywords ?? [];
  if (!text?.trim() || !words.length) return 0;
  const body = normaliseText(text);
  const hits = words.filter((w) => body.includes(normaliseText(w))).length;
  return Math.min(1, hits / Math.max(2, Math.ceil(words.length * 0.6)));
}

/* ------------------------------------------------------------------ *
 * Describing an answer — for the evaluator and the attempt record
 * ------------------------------------------------------------------ */

const textOf = (list: QuestionOption[] | undefined, id: string | undefined) =>
  (id && list?.find((o) => o.id === id)?.text) || id || "—";

export function describeAnswer(item: AssessmentItem, answer: QuestionAnswer | undefined): {
  chose: string;
  expected: string;
} {
  const a = answer ?? {};
  const k = item.key ?? {};
  const assets = item.assets ?? {};
  const list = (ids: string[] | undefined, from: QuestionOption[] | undefined) =>
    (ids ?? []).map((id) => textOf(from, id)).join(" | ") || "nothing";

  switch (typeOf(item)) {
    case "true_false_reason":
      return {
        chose: `${a.truth === undefined ? "no verdict" : a.truth ? "TRUE" : "FALSE"} because ${textOf(assets.reasons, a.reason)}`,
        expected: `${k.truth ? "TRUE" : "FALSE"} because ${textOf(assets.reasons, k.reason)}`,
      };
    case "situational_judgment":
      return {
        chose: (assets.actions ?? []).map((o) => `${o.text} → ${a.ratings?.[o.id] ?? "?"}`).join("; "),
        expected: (assets.actions ?? []).map((o) => `${o.text} → ${k.ratings?.[o.id] ?? "?"}`).join("; ") + " (1 very effective … 4 very ineffective)",
      };
    case "short_answer":
      return { chose: a.text?.trim() || "(blank)", expected: item.scoringRubric?.modelAnswer ?? "" };
    case "chat_reply":
      return item.options.length
        ? { chose: list(a.selected, item.options), expected: list(item.correct, item.options) }
        : { chose: a.text?.trim() || "(blank)", expected: item.scoringRubric?.modelAnswer ?? "" };
    case "fill_blank":
      return { chose: a.text || "(blank)", expected: (k.accepted ?? []).join(" / ") };
    case "ranking":
    case "code_order":
      return {
        chose: list(a.order, assets.items) + (a.text ? ` — because ${a.text.trim()}` : ""),
        expected: list(k.order, assets.items),
      };
    case "inbox_triage":
      return {
        chose: (a.order ?? []).map((id) => `${textOf(assets.messages?.map((m) => ({ id: m.id, text: m.subject })), id)} → ${textOf(assets.actions, a.pairs?.[id])}`).join("; "),
        expected: (k.order ?? []).map((id) => `${textOf(assets.messages?.map((m) => ({ id: m.id, text: m.subject })), id)} → ${textOf(assets.actions, k.pairs?.[id])}`).join("; "),
      };
    case "document_review":
      return { chose: list(a.selected, assets.document?.lines), expected: list(k.lines, assets.document?.lines) };
    case "spot_difference":
      return { chose: list(a.selected, assets.revised?.lines), expected: list(k.lines, assets.revised?.lines) };
    case "hotspot": {
      const fields = (assets.screen?.sections ?? []).flatMap((s) => s.fields).map((f) => ({ id: f.id, text: `${f.label}: ${f.value}` }));
      return { chose: list(a.selected, fields), expected: list(k.lines, fields) };
    }
    case "code_debug": {
      const lines = (assets.code?.lines ?? []).map((text, i) => ({ id: codeLineId(i), text }));
      return {
        chose: `line ${list(a.selected, lines)}; fix: ${textOf(item.options, a.fix)}`,
        expected: `line ${list(k.lines, lines)}; fix: ${list(item.correct, item.options)}`,
      };
    }
    case "matching":
    case "categorize":
    case "swipe_cards":
      return {
        chose: (assets.items ?? []).map((o) => `${o.text} → ${textOf(assets.targets, a.pairs?.[o.id])}`).join("; "),
        expected: (assets.items ?? []).map((o) => `${o.text} → ${textOf(assets.targets, k.pairs?.[o.id])}`).join("; "),
      };
    case "quick_fire": {
      const rounds = assets.rounds ?? [];
      return {
        chose: rounds.map((r) => `${r.prompt} → ${textOf(r.options, a.pairs?.[r.id]) ?? "no answer"}`).join("; "),
        expected: rounds.map((r) => `${r.prompt} → ${textOf(r.options, k.pairs?.[r.id])}`).join("; "),
      };
    }
    case "form_fill":
      return {
        chose: Object.keys(k.fields ?? {}).map((id) => `${id}: ${a.fields?.[id] ?? "(blank)"}`).join("; "),
        expected: Object.entries(k.fields ?? {}).map(([id, v]) => `${id}: ${v[0]}`).join("; "),
      };
    case "live_inbox":
      return {
        chose: (assets.messages ?? []).map((m) => `${m.subject} → ${textOf(assets.actions, a.pairs?.[m.id])}${a.handledAfter?.[m.id] !== undefined ? ` after ${a.handledAfter[m.id]}s` : ""}`).join("; "),
        expected: (assets.messages ?? []).map((m) => `${m.subject} → ${textOf(assets.actions, k.pairs?.[m.id])}${k.deadlines?.[m.id] ? ` within ${k.deadlines[m.id]}s` : ""}`).join("; "),
      };
    case "live_chat":
    case "branching_story": {
      const { steps, ending } = walk(item.branches ?? [], a.path);
      const best = walk(item.branches ?? [], bestPath(item.branches ?? []));
      return {
        chose: steps.map((s) => `"${s.choice.text}" (worth ${s.choice.score ?? 0})`).join(" → ") + (ending ? ` ⇒ outcome: ${ending.text}` : " ⇒ did not finish"),
        expected: best.steps.map((s) => `"${s.choice.text}"`).join(" → ") + (best.ending ? ` ⇒ ${best.ending.text}` : ""),
      };
    }
    case "meeting_sim":
    case "phone_call": {
      const nodes = new Map((item.branches ?? []).map((n) => [n.id, n]));
      const moments = (item.timeline ?? []).filter((e) => e.kind === "moment" && e.ref);
      return {
        chose: moments.map((m) => {
          const node = nodes.get(m.ref!);
          const c = node?.choices.find((x) => x.id === a.choices?.[m.ref!]);
          return c ? `"${c.text}" (worth ${c.score ?? 0})` : "said nothing";
        }).join("; "),
        expected: moments.map((m) => {
          const best = [...(nodes.get(m.ref!)?.choices ?? [])].sort((x, y) => (y.score ?? 0) - (x.score ?? 0))[0];
          return best ? `"${best.text}"` : "—";
        }).join("; "),
      };
    }
    case "live_dashboard":
      return {
        chose: a.action ? `${textOf(assets.actions, a.action)} at ${a.actedAt ?? 0}s` : "took no action",
        expected: `${textOf(assets.actions, k.action)} between ${k.window?.[0] ?? 0}s and ${k.window?.[1] ?? "end"}s`,
      };
    case "timed_decision":
      return {
        chose: a.action ? `${textOf(item.options, a.action)} at ${a.actedAt ?? 0}s` : "ran out of time",
        expected: `${list(item.correct, item.options)}, early`,
      };
    case "live_code_run":
      return { chose: `tried: ${list(a.attempts, item.options)}`, expected: list(item.correct, item.options) };
    case "resource_juggling": {
      const spec = assets.allocation;
      let left = spec?.total ?? 0;
      const ideal = [...(spec?.targets ?? [])]
        .sort((x, y) => (k.weights?.[y.id] ?? 0) - (k.weights?.[x.id] ?? 0))
        .map((t) => {
          const units = Math.min(t.need, left);
          left -= units;
          return `${t.label}: ${units}`;
        });
      return {
        chose: (spec?.targets ?? []).map((t) => `${t.label}: ${a.allocation?.[t.id] ?? 0}`).join("; "),
        expected: `most important first — ${ideal.join("; ")}`,
      };
    }
    case "reverse_question":
      return { chose: a.text?.trim() || "(blank)", expected: `a question answered by "${assets.statement ?? ""}" — e.g. ${item.scoringRubric?.modelAnswer ?? ""}` };
    case "lightning_round": {
      const rounds = assets.rounds ?? [];
      return {
        chose: rounds.map((r) => `${r.prompt} → ${a.texts?.[r.id]?.trim() || "no answer"}`).join("; "),
        expected: rounds.map((r) => `${r.prompt} → ${(k.answers?.[r.id] ?? [])[0] ?? "?"}`).join("; "),
      };
    }
    case "estimate":
      return {
        chose: a.value === undefined ? "no estimate" : `${a.value} ${assets.estimate?.unit ?? ""}`.trim(),
        expected: `${k.target} ${assets.estimate?.unit ?? ""} (±${k.tolerance})`.trim(),
      };
    case "priority_matrix": {
      const m = assets.matrix;
      const q = (code?: string) =>
        code && m ? `${code[0] === "h" ? m.x.high : m.x.low} / ${code[1] === "h" ? m.y.high : m.y.low}` : "not placed";
      return {
        chose: (assets.items ?? []).map((i) => `${i.text} → ${q(a.pairs?.[i.id])}`).join("; "),
        expected: (assets.items ?? []).map((i) => `${i.text} → ${q(k.pairs?.[i.id])}`).join("; "),
      };
    }
    case "highlight_errors":
      return { chose: list(a.selected, assets.passage?.sentences), expected: list(k.lines, assets.passage?.sentences) };
    case "spreadsheet":
      return {
        chose: Object.keys(k.cells ?? {}).map((ref) => `${ref}: ${a.cells?.[ref] ?? "(blank)"}`).join("; "),
        expected: Object.entries(k.cells ?? {}).map(([ref, v]) => `${ref}: ${v[0]}`).join("; "),
      };
    case "diagram_label": {
      const nodes = assets.diagram?.nodes ?? [];
      const where = (id: string) => {
        const edge = assets.diagram?.edges.find((e) => e.to === id);
        const prev = edge ? nodes.find((n) => n.id === edge.from)?.label : "";
        return prev ? `the box after "${prev}"` : `box ${id}`;
      };
      return {
        chose: Object.keys(k.pairs ?? {}).map((id) => `${where(id)} → ${textOf(assets.items, a.pairs?.[id])}`).join("; "),
        expected: Object.entries(k.pairs ?? {}).map(([id, chip]) => `${where(id)} → ${textOf(assets.items, chip)}`).join("; "),
      };
    }
    case "diagram_question":
    case "architecture_review": {
      const nodes = (assets.diagram?.nodes ?? []).map((n) => ({ id: n.id, text: n.label }));
      const fix = typeOf(item) === "architecture_review";
      return {
        chose: `${list(a.selected, nodes)}${fix ? `; fix: ${textOf(item.options, a.fix)}` : ""}`,
        expected: `${list(k.lines, nodes)}${fix ? `; fix: ${list(item.correct, item.options)}` : ""}`,
      };
    }
    case "picture_question": {
      const els = (assets.scene?.elements ?? []).map((e) => ({ id: e.id, text: e.note ? `${e.label} (${e.note})` : e.label }));
      return { chose: list(a.selected, els), expected: list(k.lines, els) };
    }
    case "story_questions":
      return {
        chose: `moment: ${textOf(assets.story?.paragraphs, a.selected?.[0])?.slice(0, 80)}; fact: ${a.texts?.fact || "(blank)"}; said: ${a.text?.trim() || "(blank)"}`,
        expected: `moment: ${textOf(assets.story?.paragraphs, k.lines?.[0])?.slice(0, 80)}; fact: ${(k.answers?.fact ?? [])[0] ?? "?"}; e.g. ${item.scoringRubric?.modelAnswer ?? ""}`,
      };
    case "odd_one_out":
      return {
        chose: `${list(a.selected, item.options)}${a.text ? ` — because ${a.text.trim()}` : ""}`,
        expected: `${list(item.correct, item.options)}${item.scoringRubric ? ` — ${item.scoringRubric.modelAnswer}` : ""}`,
      };
    default:
      return { chose: list(a.selected, item.options), expected: list(item.correct, item.options) };
  }
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

const unique = (ids: string[]) => new Set(ids).size === ids.length;
const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && unique(a) && a.every((x) => b.includes(x));

function checkOptions(
  problems: string[],
  options: QuestionOption[] | undefined,
  min: number,
  max: number,
  label = "options",
) {
  if (!options || options.length < min || options.length > max) {
    problems.push(`needs ${min}-${max} ${label}`);
    return;
  }
  if (!unique(options.map((o) => o.id))) problems.push(`${label} ids repeat`);
  if (options.some((o) => !o.text?.trim())) problems.push(`an entry in ${label} is empty`);
}

function checkBranches(problems: string[], nodes: BranchNode[] | undefined, minDepth: number, maxDepth: number) {
  if (!nodes || nodes.length < 3) {
    problems.push("needs a branch graph of at least 3 nodes");
    return;
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (byId.size !== nodes.length) problems.push("branch node ids repeat");
  const endings = nodes.filter((n) => n.ending);
  if (endings.length < 2) problems.push("needs at least two endings");
  for (const n of nodes) {
    if (!n.text?.trim()) problems.push(`node ${n.id} has no text`);
    if (n.ending) {
      if (typeof n.outcomeScore !== "number") problems.push(`ending ${n.id} has no outcomeScore`);
      continue;
    }
    if (n.choices.length < 2 || n.choices.length > 4) problems.push(`node ${n.id} needs 2-4 choices`);
    for (const c of n.choices) {
      if (typeof c.score !== "number") problems.push(`choice ${c.id} has no score`);
      if (!c.next || !byId.has(c.next)) problems.push(`choice ${c.id} leads nowhere`);
    }
    const scores = n.choices.map((c) => c.score ?? 0);
    if (Math.max(...scores) - Math.min(...scores) < 0.25) problems.push(`node ${n.id}'s choices are not distinguishable`);
  }
  // Depth and cycles, from the first node.
  let deepest = 0;
  const visit = (id: string, depth: number, seen: Set<string>) => {
    if (seen.has(id)) {
      problems.push("the branch graph loops");
      return;
    }
    const node = byId.get(id);
    if (!node) return;
    if (node.ending) {
      deepest = Math.max(deepest, depth);
      return;
    }
    const next = new Set(seen).add(id);
    for (const c of node.choices) if (c.next) visit(c.next, depth + 1, next);
  };
  visit(nodes[0].id, 0, new Set());
  if (deepest < minDepth || deepest > maxDepth) problems.push(`branches should run ${minDepth}-${maxDepth} decisions deep (got ${deepest})`);
}

const words = (text: string | undefined) => (text ?? "").trim().split(/\s+/).filter(Boolean).length;

/**
 * Candidates should be doing, not reading. These ceilings are deliberately
 * well above what the generator is asked for, so they catch the runaway
 * wall of text and nothing else — an item that breaks one is rewritten.
 */
function checkBrevity(p: string[], item: AssessmentItem) {
  const a = item.assets ?? {};
  const over = (label: string, text: string | undefined, max: number) => {
    if (words(text) > max) p.push(`${label} is ${words(text)} words — keep it under ${max}`);
  };
  over("the stem", item.stem, 45);
  item.options.forEach((o) => over(`option ${o.id}`, o.text, 30));
  a.material?.forEach((m, i) => over(`material ${i + 1}`, m.body, 100));
  a.messages?.forEach((m) => over(`message ${m.id}`, m.body, 45));
  a.chat?.forEach((t, i) => over(`chat turn ${i + 1}`, t.text, 45));
  a.items?.forEach((x) => over(`item ${x.id}`, x.text, 30));
  a.document?.lines.forEach((l) => over(`line ${l.id}`, l.text, 30));
  item.branches?.forEach((n) => over(`node ${n.id}`, n.text, 55));
  item.timeline?.forEach((e, i) => over(`timeline event ${i + 1}`, e.text, 30));
  over("the answer to reverse", a.statement, 40);
  a.story?.paragraphs.forEach((x) => over(`paragraph ${x.id}`, x.text, 70));
  a.passage?.sentences.forEach((x) => over(`sentence ${x.id}`, x.text, 35));
}

/**
 * Structural problems with an item; empty when it is usable.
 *
 * The schema constrains shape, not sense. An item whose key points at an
 * option that does not exist marks every candidate wrong, and one where every
 * option is correct marks everyone right — both corrupt the measurement
 * silently, so they are caught here and the item is regenerated.
 */
export function validateItem(item: AssessmentItem): string[] {
  const p: string[] = [];
  const type = typeOf(item);
  const a = item.assets ?? {};
  const k = item.key ?? {};
  const optionIds = item.options.map((o) => o.id);
  const oneCorrect = () => {
    if (item.correct.length !== 1 || !optionIds.includes(item.correct[0])) p.push("needs exactly one correct option that exists");
  };

  if (!item.stem?.trim()) p.push("stem is empty");
  if (!item.rationale?.trim()) p.push("rationale is empty");
  checkBrevity(p, item);

  switch (type) {
    case "single_best":
      checkOptions(p, item.options, 3, 5);
      oneCorrect();
      break;
    case "odd_one_out":
      checkOptions(p, item.options, 3, 5);
      oneCorrect();
      if (item.scoringRubric) checkRubric(p, item);
      break;
    case "scenario_mcq":
      checkOptions(p, item.options, 3, 5);
      oneCorrect();
      if (!a.material?.length) p.push("needs on-screen material");
      break;
    case "data_interpretation":
      checkOptions(p, item.options, 3, 5);
      oneCorrect();
      if (!a.table && !a.chart) p.push("needs a table or chart");
      if (a.table && a.table.rows.some((r) => r.length !== a.table!.columns.length)) p.push("table rows do not match the columns");
      if (a.chart && a.chart.series.some((s) => s.values.length !== a.chart!.labels.length)) p.push("chart series do not match the labels");
      break;
    case "code_output":
      checkOptions(p, item.options, 3, 5);
      oneCorrect();
      if ((a.code?.lines.length ?? 0) < 2) p.push("needs a code snippet");
      break;
    case "code_fill":
      checkOptions(p, item.options, 3, 5);
      oneCorrect();
      if ((a.code?.lines.length ?? 0) < 3) p.push("needs a code snippet");
      if (a.code?.blankLine === undefined || a.code.blankLine < 0 || a.code.blankLine >= a.code.lines.length) p.push("blankLine must point at a line");
      break;
    case "chat_reply":
      if (!a.chat?.length) p.push("needs a chat transcript");
      if (item.options.length) {
        checkOptions(p, item.options, 3, 5);
        oneCorrect();
      } else if (!item.scoringRubric?.criteria.length || !item.scoringRubric.modelAnswer) {
        p.push("a written reply needs a rubric and model answer");
      }
      break;
    case "multi_select":
      checkOptions(p, item.options, 4, 6);
      if (item.correct.length < 2 || item.correct.length >= item.options.length || !item.correct.every((c) => optionIds.includes(c))) p.push("needs 2 or more correct options, not all of them");
      break;
    case "true_false_reason":
      if (!a.statement?.trim()) p.push("needs a statement");
      checkOptions(p, a.reasons, 3, 4, "reasons");
      if (typeof k.truth !== "boolean") p.push("key.truth must be true or false");
      if (!k.reason || !a.reasons?.some((r) => r.id === k.reason)) p.push("key.reason must be one of the reasons");
      break;
    case "situational_judgment": {
      checkOptions(p, a.actions, 3, 5, "actions");
      const ratings = Object.values(k.ratings ?? {});
      if (!a.actions?.every((x) => [1, 2, 3, 4].includes(k.ratings?.[x.id] ?? 0))) p.push("every action needs a rating 1-4");
      if (new Set(ratings).size < 2) p.push("ratings must not all be the same");
      break;
    }
    case "short_answer":
      if ((item.scoringRubric?.criteria.length ?? 0) < 2) p.push("needs a rubric with 2+ criteria");
      if (!item.scoringRubric?.modelAnswer?.trim()) p.push("needs a model answer");
      break;
    case "fill_blank":
      if (!item.stem.includes("___")) p.push("stem must contain ___ where the blank is");
      if (!k.accepted?.length) p.push("needs accepted answers");
      break;
    case "ranking":
      checkOptions(p, a.items, 4, 6, "items");
      if (!sameSet(k.order ?? [], (a.items ?? []).map((i) => i.id))) p.push("key.order must list every item once");
      if (item.scoringRubric) checkRubric(p, item);
      break;
    case "code_order":
      checkOptions(p, a.items, 4, 10, "lines");
      if (!sameSet(k.order ?? [], (a.items ?? []).map((i) => i.id))) p.push("key.order must list every line once");
      break;
    case "inbox_triage": {
      const ids = (a.messages ?? []).map((m) => m.id);
      if (ids.length < 4 || ids.length > 6) p.push("needs 4-6 messages");
      checkOptions(p, a.actions, 2, 5, "actions");
      if (!sameSet(k.order ?? [], ids)) p.push("key.order must list every message once");
      if (!ids.every((id) => a.actions?.some((x) => x.id === k.pairs?.[id]))) p.push("every message needs a valid action in key.pairs");
      break;
    }
    case "document_review": {
      const ids = (a.document?.lines ?? []).map((l) => l.id);
      if (ids.length < 5) p.push("document needs 5+ lines");
      if (!k.lines?.length || k.lines.length > 3 || !k.lines.every((l) => ids.includes(l))) p.push("key.lines must name 1-3 existing lines");
      break;
    }
    case "spot_difference": {
      const ids = (a.revised?.lines ?? []).map((l) => l.id);
      if ((a.document?.lines.length ?? 0) < 4 || ids.length < 4) p.push("both versions need 4+ lines");
      if (!k.lines?.length || k.lines.length > 3 || !k.lines.every((l) => ids.includes(l))) p.push("key.lines must name 1-3 lines of the revised version");
      break;
    }
    case "hotspot": {
      const ids = (a.screen?.sections ?? []).flatMap((s) => s.fields.map((f) => f.id));
      if (ids.length < 5) p.push("screen needs 5+ fields");
      if (!unique(ids)) p.push("screen field ids repeat");
      if (!k.lines?.length || k.lines.length > 3 || !k.lines.every((l) => ids.includes(l))) p.push("key.lines must name 1-3 existing fields");
      break;
    }
    case "code_debug": {
      const n = a.code?.lines.length ?? 0;
      if (n < 4) p.push("needs 4+ lines of code");
      const ids = Array.from({ length: n }, (_, i) => codeLineId(i));
      if (!k.lines?.length || k.lines.length > 2 || !k.lines.every((l) => ids.includes(l))) p.push("key.lines must name 1-2 lines as L1..Ln");
      checkOptions(p, item.options, 3, 4, "fixes");
      oneCorrect();
      break;
    }
    case "matching": {
      checkOptions(p, a.items, 3, 6, "items");
      checkOptions(p, a.targets, 3, 7, "targets");
      const targets = (a.targets ?? []).map((t) => t.id);
      if (!(a.items ?? []).every((i) => targets.includes(k.pairs?.[i.id] ?? ""))) p.push("every item needs a valid partner");
      break;
    }
    case "categorize": {
      checkOptions(p, a.targets, 2, 3, "buckets");
      checkOptions(p, a.items, 6, 10, "items");
      const buckets = (a.targets ?? []).map((t) => t.id);
      if (!(a.items ?? []).every((i) => buckets.includes(k.pairs?.[i.id] ?? ""))) p.push("every item needs a valid bucket");
      if (!buckets.every((b) => Object.values(k.pairs ?? {}).includes(b))) p.push("every bucket should receive at least one item");
      break;
    }
    case "swipe_cards": {
      const sides = (a.targets ?? []).map((t) => t.id);
      if (sides.length !== 2) p.push("needs exactly two sides");
      checkOptions(p, a.items, 6, 8, "cards");
      if (!(a.items ?? []).every((i) => sides.includes(k.pairs?.[i.id] ?? ""))) p.push("every card needs a side");
      if (!sides.every((side) => Object.values(k.pairs ?? {}).includes(side))) p.push("cards must go both ways");
      break;
    }
    case "quick_fire": {
      const rounds = a.rounds ?? [];
      if (rounds.length < 4 || rounds.length > 6) p.push("needs 4-6 rounds");
      if (!a.secondsPerRound || a.secondsPerRound < 5 || a.secondsPerRound > 15) p.push("secondsPerRound must be 5-15");
      for (const r of rounds) {
        checkOptions(p, r.options, 2, 4, `round ${r.id} options`);
        if (!r.options.some((o) => o.id === k.pairs?.[r.id])) p.push(`round ${r.id} needs a correct option that exists`);
        if (words(r.prompt) > 18) p.push(`round ${r.id}'s prompt is over 18 words`);
        if (r.options.some((o) => words(o.text) > 6)) p.push(`round ${r.id}'s options must be 1-6 words`);
      }
      break;
    }
    case "form_fill": {
      const fields = a.form?.fields ?? [];
      const blanks = fields.filter((f) => !f.value?.trim()).map((f) => f.id);
      if (fields.length < 4) p.push("form needs 4+ fields");
      if (blanks.length < 2) p.push("form needs 2+ fields to complete");
      if (!sameSet(Object.keys(k.fields ?? {}), blanks)) p.push("key.fields must cover exactly the blank fields");
      for (const f of fields) {
        const accepted = k.fields?.[f.id];
        if (accepted && !accepted.length) p.push(`field ${f.id} has no accepted value`);
        if (accepted && f.choices?.length && !accepted.every((v) => f.choices!.includes(v))) p.push(`field ${f.id}'s answer is not among its choices`);
      }
      break;
    }
    case "live_inbox": {
      const ids = (a.messages ?? []).map((m) => m.id);
      if (ids.length < 4 || ids.length > 7) p.push("needs 4-7 messages");
      checkOptions(p, a.actions, 2, 5, "actions");
      const arrivals = (item.timeline ?? []).filter((e) => e.kind === "message").map((e) => e.ref ?? "");
      if (!sameSet(arrivals, ids)) p.push("timeline must deliver every message exactly once");
      if (!ids.every((id) => a.actions?.some((x) => x.id === k.pairs?.[id]))) p.push("every message needs a valid action in key.pairs");
      if (!a.durationSeconds || a.durationSeconds < 40 || a.durationSeconds > 180) p.push("durationSeconds must be 40-180");
      break;
    }
    case "live_chat":
      // Decisions, not messages: three customer turns is two replies.
      checkBranches(p, item.branches, 2, 4);
      break;
    case "branching_story":
      checkBranches(p, item.branches, 3, 5);
      break;
    case "meeting_sim":
    case "phone_call": {
      const events = item.timeline ?? [];
      const nodes = new Map((item.branches ?? []).map((n) => [n.id, n]));
      if (events.filter((e) => e.kind === "say").length < 4) p.push("needs 4+ spoken lines");
      const moments = events.filter((e) => e.kind === "moment");
      if (moments.length < 2 || moments.length > 4) p.push("needs 2-4 decision moments");
      for (const m of moments) {
        const node = nodes.get(m.ref ?? "");
        if (!node) p.push(`moment at ${m.at}s points at no node`);
        else if (node.choices.length < 3 || node.choices.some((c) => typeof c.score !== "number")) p.push(`moment ${node.id} needs 3-4 scored choices`);
      }
      if (events.some((e, i) => i > 0 && e.at < events[i - 1].at)) p.push("timeline must be in time order");
      if (type === "meeting_sim" && (a.participants?.length ?? 0) < 2) p.push("a meeting needs 2+ participants");
      break;
    }
    case "live_dashboard": {
      const metrics = a.metrics ?? [];
      if (metrics.length < 2 || metrics.length > 4) p.push("needs 2-4 metrics");
      const lengths = new Set(metrics.map((m) => m.values.length));
      if (lengths.size !== 1 || [...lengths][0] < 8) p.push("every metric needs the same 8+ readings");
      if (!a.tickSeconds || a.tickSeconds < 1 || a.tickSeconds > 6) p.push("tickSeconds must be 1-6");
      checkOptions(p, a.actions, 3, 5, "actions");
      if (!k.action || !a.actions?.some((x) => x.id === k.action)) p.push("key.action must be one of the actions");
      if (!k.window || k.window[0] >= k.window[1]) p.push("key.window must be [from, to] seconds");
      break;
    }
    case "timed_decision": {
      checkOptions(p, item.options, 3, 4);
      oneCorrect();
      if (!item.options.every((o) => typeof k.optionScores?.[o.id] === "number")) p.push("every option needs a score in key.optionScores");
      if ((item.timeline ?? []).filter((e) => e.kind === "escalate").length < 3) p.push("needs 3+ escalation events");
      if (!a.durationSeconds || a.durationSeconds < 30 || a.durationSeconds > 90) p.push("durationSeconds must be 30-90");
      break;
    }
    case "live_code_run":
      if ((a.code?.lines.length ?? 0) < 4) p.push("needs 4+ lines of code");
      if (!a.initialRun?.length) p.push("needs the failing run's output");
      checkOptions(p, item.options, 3, 4, "fixes");
      oneCorrect();
      if (!item.options.every((o) => a.runOutputs?.[o.id]?.length)) p.push("every fix needs its run output");
      break;
    case "resource_juggling": {
      const spec = a.allocation;
      if (!spec || spec.total <= 0) p.push("needs an allocation with a positive total");
      else {
        if (spec.targets.length < 3 || spec.targets.length > 5) p.push("needs 3-5 targets");
        if (spec.targets.reduce((s, t) => s + t.need, 0) <= spec.total) p.push("total requests must exceed what is available");
        if (!spec.targets.every((t) => (k.weights?.[t.id] ?? 0) > 0)) p.push("every target needs a positive weight");
      }
      break;
    }

    case "reverse_question":
      if (!a.statement?.trim()) p.push("needs the answer to reverse");
      checkRubric(p, item);
      if ((item.scoringRubric?.keywords?.length ?? 0) < 3) p.push("needs 3+ keywords");
      break;

    case "lightning_round": {
      const rounds = a.rounds ?? [];
      if (rounds.length < 4 || rounds.length > 6) p.push("needs 4-6 rounds");
      if (!unique(rounds.map((r) => r.id))) p.push("round ids repeat");
      for (const r of rounds) {
        if (!r.prompt?.trim()) p.push(`round ${r.id} has no prompt`);
        if (!(k.answers?.[r.id] ?? []).some((x) => x.trim())) p.push(`round ${r.id} has no accepted answer`);
        if (words(r.prompt) > 16) p.push(`round ${r.id} is too long to answer in ten seconds`);
      }
      break;
    }

    case "estimate": {
      const e = a.estimate;
      if (!e || !(e.max > e.min)) {
        p.push("needs a slider with min below max");
        break;
      }
      const span = e.max - e.min;
      if (k.target === undefined || k.target < e.min || k.target > e.max) p.push("the target must sit on the slider");
      else if (k.target - e.min < span * 0.05 || e.max - k.target < span * 0.05) p.push("the target sits at the end of the slider — widen the range");
      if (!(e.step > 0) || span / e.step > 5000) p.push("the step does not suit the range");
      if (!((k.tolerance ?? 0) > 0) || (k.tolerance ?? 0) > span / 4) p.push("the tolerance must be positive and under a quarter of the range");
      if (!a.material?.length && !a.table && !a.chart) p.push("needs the facts to estimate from");
      break;
    }

    case "priority_matrix": {
      const m = a.matrix;
      if (!m || ![m.x.label, m.x.low, m.x.high, m.y.label, m.y.low, m.y.high].every((t) => t?.trim())) p.push("both axes need a name and two ends");
      checkOptions(p, a.items, 4, 8, "items");
      const quads = Object.values(k.pairs ?? {});
      if (!(a.items ?? []).every((i) => ["hh", "hl", "lh", "ll"].includes(k.pairs?.[i.id] ?? ""))) p.push("every item needs a quadrant");
      if (new Set(quads).size < 3) p.push("use at least three of the four quadrants");
      break;
    }

    case "highlight_errors": {
      const sentences = a.passage?.sentences ?? [];
      checkOptions(p, sentences, 6, 12, "sentences");
      const ids = sentences.map((x) => x.id);
      const wrong = k.lines ?? [];
      if (!wrong.length || wrong.length > 3 || !wrong.every((id) => ids.includes(id))) p.push("1-3 wrong sentences, each one that exists");
      sentences.forEach((x) => words(x.text) > 32 && p.push(`sentence ${x.id} is too long`));
      break;
    }

    case "spreadsheet": {
      const sheet = a.sheet;
      if (!sheet) {
        p.push("needs a sheet");
        break;
      }
      if (sheet.columns.length < 2 || sheet.columns.length > 6) p.push("needs 2-6 columns");
      if (sheet.rows.length < 2 || sheet.rows.length > 8) p.push("needs 2-8 data rows");
      const cells = Object.entries(k.cells ?? {});
      if (!cells.length || cells.length > 4) p.push("needs 1-4 cells to complete");
      for (const [ref, accepted] of cells) {
        const at = parseRef(ref);
        if (!at || at.row < 2 || at.row - 2 >= sheet.rows.length || at.col >= sheet.columns.length) p.push(`cell ${ref} is not in the sheet`);
        if (!accepted.some((x) => x.trim())) p.push(`cell ${ref} has no accepted value`);
      }
      // Everything else should hold data, or there is nothing to work from.
      const blanks = sheet.rows.flat().filter((c) => !c.trim()).length;
      if (blanks > cells.length + 2) p.push("too many empty cells besides the ones to complete");
      break;
    }

    case "diagram_label":
    case "diagram_question":
    case "architecture_review": {
      const d = a.diagram;
      if (!d) {
        p.push("needs a diagram");
        break;
      }
      checkDiagram(p, d, type === "architecture_review");
      const ids = d.nodes.map((n) => n.id);
      if (type === "diagram_label") {
        const hidden = d.nodes.filter((n) => n.hidden).map((n) => n.id);
        if (hidden.length < 3 || hidden.length > 5) p.push("hide 3-5 labels");
        if (!sameSet(Object.keys(k.pairs ?? {}), hidden)) p.push("every hidden box needs exactly one label");
        const chips = (a.items ?? []).map((i) => i.id);
        if (!Object.values(k.pairs ?? {}).every((c) => chips.includes(c))) p.push("a hidden box points at a label that does not exist");
        if (chips.length <= hidden.length) p.push("needs at least one spare label");
        if (new Set((a.items ?? []).map((i) => i.text.trim().toLowerCase())).size !== chips.length) p.push("labels repeat");
      } else {
        const want = k.lines ?? [];
        if (!want.length || want.length > 2 || !want.every((id) => ids.includes(id))) p.push("needs 1-2 answer nodes that exist");
        if (type === "architecture_review") {
          checkOptions(p, item.options, 3, 4, "fixes");
          oneCorrect();
        }
      }
      break;
    }

    case "picture_question": {
      const sc = a.scene;
      if (!sc) {
        p.push("needs a scene");
        break;
      }
      const els = sc.elements;
      if (els.length < 5 || els.length > 10) p.push("needs 5-10 things in the picture");
      if (!unique(els.map((e) => e.id))) p.push("element ids repeat");
      for (const e of els) {
        if (!(SCENE_ICONS as readonly string[]).includes(e.icon)) p.push(`element ${e.id} uses an unknown icon "${e.icon}"`);
        if (!e.label.trim() || words(e.label) > 6) p.push(`element ${e.id} needs a short label`);
      }
      for (let i = 0; i < els.length; i++) {
        for (let j = i + 1; j < els.length; j++) {
          if (Math.hypot(els[i].x - els[j].x, els[i].y - els[j].y) < 11) p.push(`${els[i].id} and ${els[j].id} overlap — spread them out`);
        }
      }
      const want = k.lines ?? [];
      if (!want.length || want.length > 3 || !want.every((id) => els.some((e) => e.id === id))) p.push("needs 1-3 answer elements that exist");
      if (want.length >= els.length - 1) p.push("most of the picture is the answer — add more things that are fine");
      break;
    }

    case "story_questions": {
      const paras = a.story?.paragraphs ?? [];
      checkOptions(p, paras, 3, 6, "paragraphs");
      paras.forEach((x) => words(x.text) > 60 && p.push(`paragraph ${x.id} is too long`));
      if (!paras.some((x) => x.id === k.lines?.[0])) p.push("the moment must be one of the paragraphs");
      if (!(k.answers?.fact ?? []).some((x) => x.trim())) p.push("the fact question needs an accepted answer");
      if (!(a.subQuestions ?? []).every((q) => q.prompt.trim())) p.push("every story question needs a prompt");
      checkRubric(p, item);
      break;
    }
  }
  return p;
}

function checkRubric(p: string[], item: AssessmentItem) {
  if ((item.scoringRubric?.criteria.length ?? 0) < 2) p.push("the written part needs a rubric with 2+ criteria");
  if (!item.scoringRubric?.modelAnswer?.trim()) p.push("the written part needs a model answer");
}

function checkDiagram(p: string[], d: NonNullable<AssessmentItem["assets"]>["diagram"] & object, layered: boolean) {
  const ids = d.nodes.map((n) => n.id);
  if (d.nodes.length < 3 || d.nodes.length > 12) p.push("the diagram needs 3-12 boxes");
  if (!unique(ids)) p.push("diagram node ids repeat");
  for (const n of d.nodes) {
    if (!n.hidden && !n.label.trim()) p.push(`box ${n.id} has no label`);
    if (words(n.label) > 5) p.push(`box ${n.id}'s label is too long`);
  }
  if (d.edges.some((e) => !ids.includes(e.from) || !ids.includes(e.to))) p.push("an arrow points at a box that does not exist");
  if (!d.edges.length) p.push("the diagram needs arrows");
  if (d.kind === "layers" || layered) {
    const groups = (d.groups ?? []).map((g) => g.id);
    if (groups.length < 2) p.push("a layered diagram needs 2+ layers");
    if (!d.nodes.every((n) => n.group && groups.includes(n.group))) p.push("every box needs a layer that exists");
  }
}

/* ------------------------------------------------------------------ *
 * Time limits
 * ------------------------------------------------------------------ */

/** Seconds of slack for network delay before a late answer stops counting. */
export const TIME_GRACE_SECONDS = 15;

/**
 * How long a candidate has for one question, in seconds.
 *
 * Generous rather than tight — about one and a half times what the format
 * typically takes (a pick-one question ≈ 1½ minutes, a hands-on activity
 * ≈ 3–4½) — so the clock stops someone researching answers elsewhere without
 * punishing a careful reader. Simulations get their own running time plus a
 * minute to read the brief and press Start.
 */
export function timeLimitFor(item: Pick<AssessmentItem, "type" | "kind" | "assets">): number {
  const type = typeOf(item);
  let seconds = QUESTION_TYPES[type].minutes * 60 * 1.5;
  const a = item.assets ?? {};
  if (a.durationSeconds) seconds = Math.max(seconds, a.durationSeconds + 60);
  if (a.rounds?.length) seconds = Math.max(seconds, a.rounds.length * (a.secondsPerRound ?? 8) + 60);
  if (a.metrics?.length && a.tickSeconds) {
    seconds = Math.max(seconds, a.metrics[0].values.length * a.tickSeconds + 60);
  }
  // Round up to a quarter-minute so the countdown starts on a clean number.
  return Math.max(60, Math.ceil(seconds / 15) * 15);
}
