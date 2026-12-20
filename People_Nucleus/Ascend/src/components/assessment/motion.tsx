"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Undo2,
  Grid2x2,
  Highlighter,
  Sheet,
  Workflow,
  Image,
  BookText,
  Network,
  BookOpen,
  Activity,
  ArrowDownUp,
  Bug,
  CheckSquare,
  ClipboardList,
  Code2,
  Eye,
  FileSearch,
  Gauge,
  GitBranch,
  Hand,
  Inbox,
  Keyboard,
  Layers,
  LayoutGrid,
  ListChecks,
  MessageCircle,
  MessagesSquare,
  MousePointerClick,
  Move,
  Phone,
  PieChart,
  Puzzle,
  Scale,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Terminal,
  Timer,
  ToggleLeft,
  Users,
  Zap,
  type LucideIcon,
  BarChart3,
  Briefcase,
  Building2,
  Calculator,
  ClipboardCheck,
  CreditCard,
  Database,
  Fingerprint,
  Gavel,
  Globe,
  HardHat,
  Handshake,
  Headset,
  HeartHandshake,
  IdCard,
  Landmark,
  Lightbulb,
  Lock,
  Map as MapIcon,
  Megaphone,
  RadioTower,
  Receipt,
  Rocket,
  Search,
  Server,
  Shield,
  ShieldAlert as ShieldWarn,
  Sigma,
  Smartphone,
  Target,
  TrendingUp,
  User,
  Wallet,
  Wrench,
  FileText,
  Compass,
} from "lucide-react";
import type { QuestionType } from "@/lib/question-types";

/* ==================================================================== *
 * Small pieces of motion for the assessment: an icon per format, a cue for
 * how to answer, a score ring that fills, and a burst for a strong answer.
 * ==================================================================== */

export const FORMAT_ICON: Record<QuestionType, LucideIcon> = {
  single_best: CheckSquare,
  multi_select: ListChecks,
  true_false_reason: ToggleLeft,
  situational_judgment: Scale,
  short_answer: Keyboard,
  fill_blank: Keyboard,
  odd_one_out: Puzzle,
  scenario_mcq: ClipboardList,
  ranking: ArrowDownUp,
  inbox_triage: Inbox,
  document_review: FileSearch,
  data_interpretation: PieChart,
  chat_reply: MessageCircle,
  matching: Move,
  categorize: LayoutGrid,
  hotspot: MousePointerClick,
  form_fill: ClipboardList,
  spot_difference: SplitSquareHorizontal,
  code_debug: Bug,
  code_output: Terminal,
  code_fill: Code2,
  code_order: ArrowDownUp,
  swipe_cards: Layers,
  live_inbox: Inbox,
  live_chat: MessagesSquare,
  live_dashboard: Gauge,
  timed_decision: Timer,
  branching_story: GitBranch,
  meeting_sim: Users,
  live_code_run: Terminal,
  resource_juggling: SlidersHorizontal,
  phone_call: Phone,
  quick_fire: Zap,
  reverse_question: Undo2,
  lightning_round: Timer,
  estimate: SlidersHorizontal,
  priority_matrix: Grid2x2,
  highlight_errors: Highlighter,
  spreadsheet: Sheet,
  diagram_label: Workflow,
  diagram_question: Network,
  picture_question: Image,
  story_questions: BookText,
  architecture_review: Building2,
};

/** What the hands do — shown as a chip so nobody has to read instructions. */
export const HOW_TO: Record<QuestionType, { verb: string; icon: LucideIcon }> = {
  single_best: { verb: "Tap one", icon: Hand },
  multi_select: { verb: "Tap all that fit", icon: Hand },
  true_false_reason: { verb: "Tap true/false, then why", icon: Hand },
  situational_judgment: { verb: "Rate each action", icon: Scale },
  short_answer: { verb: "Type 2–3 sentences", icon: Keyboard },
  fill_blank: { verb: "Type the missing word", icon: Keyboard },
  odd_one_out: { verb: "Tap the odd one, say why", icon: Hand },
  scenario_mcq: { verb: "Read, then tap one", icon: Eye },
  ranking: { verb: "Drag into order, justify it", icon: Move },
  inbox_triage: { verb: "Order & act on each", icon: Move },
  document_review: { verb: "Click the faulty lines", icon: MousePointerClick },
  data_interpretation: { verb: "Read the data, tap one", icon: PieChart },
  chat_reply: { verb: "Pick your reply", icon: MessageCircle },
  matching: { verb: "Drag to match", icon: Move },
  categorize: { verb: "Drag into buckets", icon: Move },
  hotspot: { verb: "Click the problem", icon: MousePointerClick },
  form_fill: { verb: "Complete the form", icon: Keyboard },
  spot_difference: { verb: "Click what changed", icon: MousePointerClick },
  code_debug: { verb: "Click the bug, pick a fix", icon: MousePointerClick },
  code_output: { verb: "Predict the output", icon: Terminal },
  code_fill: { verb: "Drag the missing line in", icon: Move },
  code_order: { verb: "Drag lines into order", icon: Move },
  swipe_cards: { verb: "Swipe left or right", icon: Layers },
  live_inbox: { verb: "React as messages land", icon: Zap },
  live_chat: { verb: "Chat it through", icon: MessagesSquare },
  live_dashboard: { verb: "Watch, then act once", icon: Activity },
  timed_decision: { verb: "Decide before time's up", icon: Timer },
  branching_story: { verb: "Choose your path", icon: GitBranch },
  meeting_sim: { verb: "Speak up at the right time", icon: Users },
  live_code_run: { verb: "Run, fix, re-run", icon: Terminal },
  resource_juggling: { verb: "Slide to allocate", icon: SlidersHorizontal },
  phone_call: { verb: "Respond on the call", icon: Phone },
  quick_fire: { verb: "Tap fast — it's timed", icon: Zap },
  reverse_question: { verb: "Write the question", icon: Keyboard },
  lightning_round: { verb: "Type fast — 10 seconds each", icon: Timer },
  estimate: { verb: "Slide to your estimate", icon: SlidersHorizontal },
  priority_matrix: { verb: "Drag into the grid", icon: Move },
  highlight_errors: { verb: "Highlight the mistakes", icon: Highlighter },
  spreadsheet: { verb: "Type values or formulas", icon: Keyboard },
  diagram_label: { verb: "Drag labels onto the diagram", icon: Move },
  diagram_question: { verb: "Click the right box", icon: MousePointerClick },
  picture_question: { verb: "Tap it in the picture", icon: Eye },
  story_questions: { verb: "Read, then answer three", icon: BookOpen },
  architecture_review: { verb: "Click the weak spot, pick a fix", icon: MousePointerClick },
};

/** A burst of dots from the centre of its parent, for a strong answer. */
export function Burst({ count = 22 }: { count?: number }) {
  const dots = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
        const distance = 70 + Math.random() * 90;
        return {
          dx: `${Math.cos(angle) * distance}px`,
          dy: `${Math.sin(angle) * distance}px`,
          colour: ["var(--brand)", "var(--success)", "var(--warning)", "var(--ai)"][i % 4],
          size: 5 + Math.round(Math.random() * 5),
          delay: Math.random() * 0.12,
        };
      }),
    [count],
  );
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center overflow-visible">
      {dots.map((d, i) => (
        <span
          key={i}
          className="absolute rounded-full"
          style={{
            width: d.size,
            height: d.size,
            background: d.colour,
            ["--dx" as string]: d.dx,
            ["--dy" as string]: d.dy,
            animation: `q-burst 0.9s cubic-bezier(0.15, 0.8, 0.3, 1) ${d.delay}s both`,
          }}
        />
      ))}
    </span>
  );
}

/** A ring that fills to the score and a number that counts up to it. */
export function ScoreRing({ score, size = 76 }: { score: number; size?: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const target = Math.round(score * 100);
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setShown(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 700);
      setShown(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [score]);

  const r = size / 2 - 6;
  const c = 2 * Math.PI * r;
  const colour = score >= 0.85 ? "var(--success)" : score >= 0.6 ? "var(--brand)" : "var(--warning)";
  return (
    <span className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={6} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={colour}
          strokeWidth={6}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown / 100)}
        />
      </svg>
      <span className="tnum absolute text-body font-bold" style={{ color: colour }}>
        {shown}%
      </span>
    </span>
  );
}

/** The format's icon in a softly floating tile. */
export function FormatTile({ type, tone }: { type: QuestionType; tone: "neutral" | "brand" | "ai" }) {
  const Icon = FORMAT_ICON[type] ?? Sparkles;
  const bg = tone === "ai" ? "bg-ai-soft text-ai" : tone === "brand" ? "bg-brand-soft text-brand" : "bg-sunken text-muted";
  return (
    <span className={`q-float grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${bg}`} aria-hidden>
      <Icon size={22} strokeWidth={2} />
    </span>
  );
}

/* ------------------------------ the scene ------------------------------ */


/** Three people/objects that set the scene for each family of work. */
const SCENE: Record<string, LucideIcon[]> = {
  support: [Headset, MessageCircle, User],
  sales: [Briefcase, Handshake, TrendingUp],
  hr: [Users, HeartHandshake, IdCard],
  finance: [Receipt, Calculator, Landmark],
  marketing: [Megaphone, Sparkles, BarChart3],
  operations: [RadioTower, Wrench, Activity],
  product: [Smartphone, Lightbulb, Layers],
  management: [Users, Target, Compass],
  engineering: [Code2, Server, Bug],
  data: [Database, BarChart3, Sigma],
  legal: [Scale, FileText, Gavel],
  audit: [Search, ClipboardCheck, Shield],
  security: [Shield, Lock, Fingerprint],
  corporate: [Megaphone, Building2, Globe],
  fintech: [Wallet, CreditCard, Smartphone],
  strategy: [Target, MapIcon, Rocket],
  hse: [HardHat, ShieldWarn, Building2],
  general: [Briefcase, Users, Lightbulb],
};

const ACTOR_TONES = [
  "bg-brand-soft text-brand",
  "bg-ai-soft text-ai",
  "bg-warning-soft text-warning",
];

/**
 * A small illustrated scene for the question: the people and things of the
 * candidate's department, floating on a soft band. QuestionMotion pops them
 * in and keeps them gently moving. Decorative — hidden from screen readers.
 */
export function SceneStrip({ family }: { family: string }) {
  const actors = SCENE[family] ?? SCENE.general;
  return (
    <div
      data-q="scene"
      aria-hidden
      className="relative hidden h-[88px] w-[200px] shrink-0 overflow-hidden rounded-2xl bg-gradient-to-br from-brand-soft via-surface to-ai-soft md:block"
    >
      <span className="absolute -bottom-6 -left-4 h-20 w-20 rounded-full bg-brand/10" />
      <span className="absolute -right-6 -top-6 h-20 w-20 rounded-full bg-ai/10" />
      {actors.map((Icon, i) => (
        <span
          key={i}
          data-q="actor"
          className={`absolute grid place-items-center rounded-2xl shadow-sm ring-1 ring-[var(--line)] ${ACTOR_TONES[i]}`}
          style={{
            width: i === 1 ? 48 : 40,
            height: i === 1 ? 48 : 40,
            left: [18, 76, 140][i],
            top: [30, 14, 34][i],
          }}
        >
          <Icon size={i === 1 ? 22 : 18} />
        </span>
      ))}
    </div>
  );
}
