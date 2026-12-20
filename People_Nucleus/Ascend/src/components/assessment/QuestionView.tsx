"use client";

import type { ComponentType } from "react";
import { Clock } from "lucide-react";
import { Badge } from "@/components/ui";
import { isWritten, tierOf, typeOf, type PublicItem } from "@/lib/question-scoring";
import { QUESTION_TYPES, TIER_SHORT, type QuestionType } from "@/lib/question-types";
import { PROFICIENCY_FRAMEWORK, type AssessmentItem, type QuestionAnswer } from "@/lib/types";
import {
  AssignFormat,
  ChoiceFormat,
  DebugFormat,
  DifferenceFormat,
  DocumentFormat,
  FillBlankFormat,
  FormFillFormat,
  HotspotFormat,
  JudgmentFormat,
  OrderFormat,
  TriageFormat,
  TrueFalseFormat,
  WrittenFormat,
  SwipeFormat,
  type FormatProps,
} from "./formats";
import {
  ArchitectureFormat,
  CodeFillFormat,
  DiagramClickFormat,
  DiagramLabelFormat,
  EstimateFormat,
  HighlightFormat,
  LightningSim,
  MatrixFormat,
  OddOneOutFormat,
  PictureFormat,
  RankFormat,
  ReverseFormat,
  SheetFormat,
  StoryFormat,
} from "./formats-more";
import { FormatTile, HOW_TO, SceneStrip } from "./motion";
import { QuestionMotion } from "./QuestionMotion";
import { orgDepartmentById } from "@/lib/org-departments";

/** The family of work behind an item's department, for its scene. */
const familyOf = (department?: string) => orgDepartmentById(department)?.family ?? department ?? "general";
import {
  BranchingSim,
  CodeRunSim,
  ConversationSim,
  DashboardSim,
  JugglingSim,
  LiveInboxSim,
  TimedDecisionSim,
  QuickFireSim,
} from "./simulations";

/* ==================================================================== *
 * One question, any format.
 *
 * Header (what is being measured and how), the instruction, then the
 * format's own interface. Used by the candidate runner and by the
 * administrator's review and gallery screens, so a question looks the same
 * to the person approving it as to the person answering it.
 * ==================================================================== */

const RENDERERS: Record<QuestionType, ComponentType<FormatProps>> = {
  single_best: ChoiceFormat,
  odd_one_out: OddOneOutFormat,
  multi_select: ChoiceFormat,
  scenario_mcq: ChoiceFormat,
  data_interpretation: ChoiceFormat,
  code_output: ChoiceFormat,
  code_fill: CodeFillFormat,
  chat_reply: ChoiceFormat,
  true_false_reason: TrueFalseFormat,
  situational_judgment: JudgmentFormat,
  short_answer: WrittenFormat,
  fill_blank: FillBlankFormat,
  ranking: RankFormat,
  code_order: OrderFormat,
  inbox_triage: TriageFormat,
  document_review: DocumentFormat,
  spot_difference: DifferenceFormat,
  hotspot: HotspotFormat,
  code_debug: DebugFormat,
  matching: AssignFormat,
  categorize: AssignFormat,
  form_fill: FormFillFormat,
  live_inbox: LiveInboxSim,
  live_chat: BranchingSim,
  branching_story: BranchingSim,
  meeting_sim: ConversationSim,
  phone_call: ConversationSim,
  live_dashboard: DashboardSim,
  timed_decision: TimedDecisionSim,
  live_code_run: CodeRunSim,
  resource_juggling: JugglingSim,
  swipe_cards: SwipeFormat,
  quick_fire: QuickFireSim,
  reverse_question: ReverseFormat,
  lightning_round: LightningSim,
  estimate: EstimateFormat,
  priority_matrix: MatrixFormat,
  highlight_errors: HighlightFormat,
  spreadsheet: SheetFormat,
  diagram_label: DiagramLabelFormat,
  diagram_question: DiagramClickFormat,
  picture_question: PictureFormat,
  story_questions: StoryFormat,
  architecture_review: ArchitectureFormat,
};

/** The answer a format starts from — ordering formats start in the shuffled order. */
export function initialAnswer(item: PublicItem): QuestionAnswer {
  const type = typeOf(item);
  if (type === "ranking" || type === "code_order") return { order: (item.assets?.items ?? []).map((i) => i.id) };
  if (type === "inbox_triage") return { order: (item.assets?.messages ?? []).map((m) => m.id), pairs: {} };
  return {};
}

/** Simulations submit themselves when they end; everything else uses the Submit button. */
export const selfSubmitting = (item: PublicItem) => tierOf(item) === "simulation";

/** Whether the Submit button should be enabled. */
export function isComplete(item: PublicItem, answer: QuestionAnswer): boolean {
  const a = item.assets ?? {};
  switch (typeOf(item)) {
    case "multi_select":
      return (answer.selected?.length ?? 0) > 0;
    case "true_false_reason":
      return answer.truth !== undefined && Boolean(answer.reason);
    case "situational_judgment":
      return (a.actions ?? []).every((x) => answer.ratings?.[x.id]);
    case "short_answer":
      return (answer.text ?? "").trim().length >= 10;
    case "chat_reply":
      return isWritten(item as AssessmentItem) ? (answer.text ?? "").trim().length >= 10 : (answer.selected?.length ?? 0) === 1;
    case "fill_blank":
      return Boolean(answer.text?.trim());
    case "ranking":
      return Boolean(answer.order?.length) && (!a.justify || (answer.text ?? "").trim().length >= 5);
    case "code_order":
      return Boolean(answer.order?.length);
    case "odd_one_out":
      return (answer.selected?.length ?? 0) === 1 && (!a.justify || (answer.text ?? "").trim().length >= 5);
    case "reverse_question":
      return (answer.text ?? "").trim().length >= 10;
    case "estimate":
      return typeof answer.value === "number";
    case "priority_matrix":
      return (a.items ?? []).every((i) => answer.pairs?.[i.id]);
    case "highlight_errors":
    case "diagram_question":
    case "picture_question":
      return (answer.selected?.length ?? 0) > 0;
    case "spreadsheet":
      return (a.sheet?.inputs ?? []).every((ref) => answer.cells?.[ref]?.trim());
    case "diagram_label":
      return (a.diagram?.nodes ?? []).filter((n) => n.hidden).every((n) => answer.pairs?.[n.id]);
    case "story_questions":
      return (answer.selected?.length ?? 0) === 1 && Boolean(answer.texts?.fact?.trim()) && (answer.text ?? "").trim().length >= 10;
    case "architecture_review":
      return (answer.selected?.length ?? 0) > 0 && Boolean(answer.fix);
    case "inbox_triage":
      return (a.messages ?? []).every((m) => answer.pairs?.[m.id]);
    case "document_review":
    case "hotspot":
    case "spot_difference":
      return (answer.selected?.length ?? 0) > 0;
    case "code_debug":
      return (answer.selected?.length ?? 0) > 0 && Boolean(answer.fix);
    case "matching":
    case "categorize":
    case "swipe_cards":
      return (a.items ?? []).every((i) => answer.pairs?.[i.id]);
    case "form_fill":
      return (a.form?.fields ?? []).filter((f) => !f.value).every((f) => answer.fields?.[f.id]?.trim());
    default:
      return selfSubmitting(item) ? false : (answer.selected?.length ?? 0) === 1;
  }
}

export function QuestionView({
  item,
  competencyName,
  showLevel = true,
  ...props
}: FormatProps & { competencyName?: string; showLevel?: boolean }) {
  const type = typeOf(item);
  const tier = tierOf(item);
  // A chat reply with no options is the written variant.
  const Renderer = type === "chat_reply" && !item.options.length ? WrittenFormat : (RENDERERS[type] ?? ChoiceFormat);
  // Fill-in-the-blank puts the stem around its input instead.
  const stemInside = type === "fill_blank";
  const how = HOW_TO[type];
  const HowIcon = how.icon;
  const tone = tier === "simulation" ? "ai" : tier === "activity" ? "brand" : "neutral";

  return (
    <QuestionMotion id={item.id} revealed={Boolean(props.reveal)}>
      <div className="space-y-5">
        <div
          data-q="header"
          className="rounded-2xl bg-surface-2 px-5 py-4 shadow-[inset_0_0_0_1px_var(--line)] sm:px-6 sm:py-5"
        >
          <div className="flex items-start gap-4">
            <FormatTile type={type} tone={tone} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <span className="text-label font-semibold uppercase tracking-[0.07em] text-subtle">
                  {TIER_SHORT[tier]} · {QUESTION_TYPES[type].label}
                </span>
                {competencyName ? <Badge tone="outline" size="sm">{competencyName}</Badge> : null}
                {showLevel ? (
                  <span className="ml-auto flex items-center gap-1.5 text-label text-subtle">
                    <Clock size={12} /> {PROFICIENCY_FRAMEWORK[item.difficulty]}
                  </span>
                ) : null}
              </div>
              {!stemInside ? (
                <p className="mt-1.5 text-title font-semibold leading-snug tracking-[-0.01em]">
                  {item.stem.split(/(\s+)/).map((part, i) =>
                    /\s+/.test(part) ? part : (
                      <span key={i} data-q="word" className="inline-block">
                        {part}
                      </span>
                    ),
                  )}
                </p>
              ) : null}
              <span
                data-q="chip"
                className={`mt-2.5 inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-label font-semibold ${
                  tone === "ai" ? "bg-ai-soft text-ai" : tone === "brand" ? "bg-brand-soft text-brand-strong" : "bg-sunken text-muted"
                }`}
              >
                <HowIcon size={12} /> {how.verb}
              </span>
            </div>
            <SceneStrip family={familyOf(item.department)} />
          </div>
        </div>
        <Renderer item={item} {...props} />
      </div>
    </QuestionMotion>
  );
}
