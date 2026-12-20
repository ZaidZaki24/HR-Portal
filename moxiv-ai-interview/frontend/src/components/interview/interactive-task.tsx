"use client";
/**
 * Interactive exercise surface.
 *
 * The backend generates the scenario; this renders one of seven interaction
 * primitives. Thirty bespoke screens would have been thirty things to keep
 * working — instead a new exercise is a catalog row on the server and lands
 * here with no frontend change.
 *
 *   code        editor + run, for debugging exercises
 *   diagram     drag components onto a canvas and connect them
 *   ranking     order items, optionally into buckets
 *   allocation  split a fixed budget across options
 *   investigate open evidence panels and flag what matters
 *   roleplay    live conversation — handled by the existing voice loop
 *   decision    choose an option, absorb a twist, choose again
 *   mcq         quick check: pick one answer and say why
 *   match       quick check: match each item on the left to one on the right
 *
 * The code editor (CodeMirror), the design board (React Flow) and the charts
 * (Recharts) are libraries; the first two load only when their exercise does.
 *
 * The candidate keeps talking throughout: `spoken` is the running transcript
 * captured by the parent, and it is submitted with the work because how they
 * explain their choices is what actually gets scored.
 */
import * as React from "react";
import dynamic from "next/dynamic";
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { ArrowRight, Check, ChevronRight, FileCode2, GripVertical, Play, Plus, Sparkles, Terminal } from "lucide-react";
import type { BoardEdge, BoardNode } from "./diagram-board";

const Loading = () => <div className="grid h-full place-items-center text-xs text-white/40">Loading…</div>;
const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false, loading: Loading });
const DiagramBoard = dynamic(() => import("./diagram-board"), { ssr: false, loading: Loading });

export type Task = {
  task_id: string;
  key: string;
  primitive: "code" | "diagram" | "ranking" | "allocation" | "investigate" | "roleplay" | "decision"
    | "mcq" | "match";
  title: string;
  intro?: string;
  prompt: string;
  // primitive-specific, all optional
  files?: { name: string; language: string; content: string }[];
  failing_output?: string;
  palette?: { id: string; label: string }[];
  starter_nodes?: { id: string; label: string; x: number; y: number }[];
  canvas_hint?: string;
  items?: { id: string; title: string; detail?: string }[];
  buckets?: string[];
  instruction?: string;
  total?: number;
  currency?: string;
  options?: { id: string; label: string; detail?: string }[];
  panels?: { id: string; label: string; detail?: string; value?: string }[];
  situation?: string;
  twist?: string;
  character?: string;
  opening_line?: string;
  scenario?: string;
  objectives?: string[];
  left?: { id: string; label: string }[];
  right?: { id: string; label: string }[];
  /** The CV project, skill or answer the exercise was built from. */
  based_on?: string;
  /** Charts and tables the exercise is about (validated server-side). */
  visuals?: Visual[];
};

type Visual =
  | { type: "line" | "bar"; title?: string; unit?: string; labels: string[];
      series: { name?: string; values: number[] }[] }
  | { type: "table"; title?: string; columns: string[]; rows: string[][] };

export function InteractiveTask({
  task, onSubmit, busy, timeUp,
}: {
  task: Task;
  onSubmit: (submission: any) => void;
  busy?: boolean;
  /** The exercise's time ran out: send what the candidate has done so far. */
  timeUp?: boolean;
}) {
  const [state, setState] = React.useState<any>(() => initialState(task));
  const sentOnTimeUp = React.useRef(false);
  const quick = task.primitive === "mcq" || task.primitive === "match";

  React.useEffect(() => {
    if (!timeUp || busy || sentOnTimeUp.current) return;
    sentOnTimeUp.current = true;
    onSubmit(state);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeUp]);

  return (
    <div className="flex h-full flex-col rounded-3xl border border-white/15 bg-slate-950/60 p-5">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-indigo-300">
            {quick ? "Quick check" : "Practical exercise"}
          </p>
          <h3 className="text-lg font-semibold text-white">{task.title}</h3>
          {task.based_on && (
            <span className="mt-1.5 inline-flex max-w-full items-start gap-1 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-0.5 text-[11px] text-indigo-200">
              <Sparkles className="mt-0.5 h-3 w-3 shrink-0" /> <span>Based on: {task.based_on}</span>
            </span>
          )}
        </div>
        <span className="shrink-0 pt-1 text-right text-xs text-white/40">
          {quick ? "Pick your answer, then say why" : "Explain your thinking out loud as you work"}
        </span>
      </div>

      <p className="mb-4 text-sm leading-relaxed text-white/85">{task.prompt}</p>

      <div className="min-h-0 flex-1 space-y-3 overflow-auto">
        {task.visuals?.length ? <Visuals visuals={task.visuals} /> : null}
        {task.primitive === "code" && <CodeTask task={task} state={state} set={setState} />}
        {task.primitive === "diagram" && <DiagramTask task={task} state={state} set={setState} />}
        {task.primitive === "ranking" && <RankingTask task={task} state={state} set={setState} />}
        {task.primitive === "allocation" && <AllocationTask task={task} state={state} set={setState} />}
        {task.primitive === "investigate" && <InvestigateTask task={task} state={state} set={setState} />}
        {task.primitive === "decision" && <DecisionTask task={task} state={state} set={setState} />}
        {task.primitive === "roleplay" && <RoleplayTask task={task} />}
        {task.primitive === "mcq" && <McqTask task={task} state={state} set={setState} />}
        {task.primitive === "match" && <MatchTask task={task} state={state} set={setState} />}
      </div>

      <Button
        className="mt-4 h-12 w-full rounded-2xl"
        disabled={busy}
        onClick={() => onSubmit(state)}
      >
        {busy ? "Sending…" : "Done — discuss my approach"} <ArrowRight className="h-4 w-4" />
      </Button>
    </div>
  );
}

function initialState(task: Task): any {
  switch (task.primitive) {
    case "code":
      return { files: task.files ?? [], notes: "", ran: [] };
    case "diagram":
      return { nodes: task.starter_nodes ?? [], edges: [], notes: "" };
    case "ranking":
      return { order: (task.items ?? []).map((i) => i.id), buckets: {}, notes: "" };
    case "allocation":
      return { split: Object.fromEntries((task.options ?? []).map((o) => [o.id, 0])), notes: "" };
    case "investigate":
      return { opened: [], flagged: [], notes: "" };
    case "decision":
      return { choice: null, afterTwist: null, notes: "" };
    case "mcq":
      return { choice: null, notes: "" };
    case "match":
      return { pairs: {}, notes: "" };
    default:
      return { notes: "" };
  }
}

/* ── code ──────────────────────────────────────────────────────────────── */
function CodeTask({ task, state, set }: any) {
  const [active, setActive] = React.useState(0);
  const file = state.files?.[active];
  return (
    <div className="space-y-3">
      {/* An editor window: file tabs on top, CodeMirror below. */}
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#1a1b26] shadow-lg">
        <div className="flex items-center gap-1.5 border-b border-white/10 bg-black/30 px-3 py-2">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
          <div className="ml-3 flex gap-1">
            {(state.files ?? []).map((f: any, i: number) => (
              <button key={f.name} onClick={() => setActive(i)}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-[11px] ${
                  i === active ? "bg-white/10 text-white" : "text-white/50 hover:text-white/80"}`}>
                <FileCode2 className="h-3 w-3" /> {f.name}
              </button>
            ))}
          </div>
        </div>
        <div className="h-64">
          <CodeEditor
            value={file?.content ?? ""}
            lang={file?.language || file?.name?.split(".").pop() || ""}
            onChange={(content) => {
              const files = [...state.files];
              files[active] = { ...files[active], content };
              set({ ...state, files });
            }}
          />
        </div>
      </div>
      {task.failing_output && (
        <div className="overflow-hidden rounded-xl border border-rose-500/30 bg-black/60">
          <p className="flex items-center gap-1.5 border-b border-rose-500/20 bg-rose-950/40 px-3 py-1.5 text-[11px] uppercase tracking-wide text-rose-300">
            <Terminal className="h-3.5 w-3.5" /> What happens when it runs
          </p>
          <pre className="whitespace-pre-wrap px-3 py-2 font-mono text-xs text-rose-200">
            {task.failing_output}
          </pre>
        </div>
      )}
      {/* Deliberately not a real sandbox: running untrusted candidate code
          server-side is a security problem we do not need to own. What is being
          assessed is the reasoning, so the candidate records what they expect
          to happen — which is also a better probe than a green checkmark. */}
      <label className="block text-xs text-white/50">
        What's wrong, and how would you fix it?
      </label>
      <textarea
        value={state.notes}
        onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder="Your diagnosis and the fix you would make…"
        className="h-20 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white"
      />
      <Button
        variant="secondary" size="sm"
        onClick={() => set({ ...state, ran: [...(state.ran ?? []), state.notes] })}
      >
        <Play className="h-3 w-3" /> Record this attempt
      </Button>
    </div>
  );
}

/* ── diagram ───────────────────────────────────────────────────────────── */
function DiagramTask({ task, state, set }: any) {
  const add = (label: string) =>
    set({
      ...state,
      nodes: [...state.nodes, {
        id: `n${state.nodes.length + 1}-${Date.now() % 10000}`, label,
        x: 40 + (state.nodes.length % 4) * 150,
        y: 40 + Math.floor(state.nodes.length / 4) * 100,
      }],
    });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(task.palette ?? []).map((p: any) => (
          <button key={p.id} onClick={() => add(p.label)}
            className="rounded-lg border border-white/10 bg-white/10 px-3 py-1 text-xs text-white/85 hover:bg-white/20">
            <Plus className="mr-1 inline h-3 w-3" />{p.label}
          </button>
        ))}
      </div>
      <div className="h-64 overflow-hidden rounded-xl border border-white/10 bg-black/40">
        <DiagramBoard
          nodes={state.nodes as BoardNode[]}
          edges={state.edges as BoardEdge[]}
          onChange={({ nodes, edges }) => set({ ...state, nodes, edges })}
        />
      </div>
      <p className="text-xs text-white/40">
        Add components above, drag them into place, and drag from one dot to another to connect them.
      </p>
      <textarea value={state.notes} onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder={task.canvas_hint || "Why this shape? What breaks first at scale?"}
        className="h-20 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white" />
    </div>
  );
}

/* ── ranking ───────────────────────────────────────────────────────────── */
function RankingTask({ task, state, set }: any) {
  const items = task.items ?? [];
  const move = (id: string, dir: -1 | 1) => {
    const order = [...state.order];
    const i = order.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    set({ ...state, order });
  };
  return (
    <div className="space-y-2">
      {state.order.map((id: string, idx: number) => {
        const it = items.find((x: any) => x.id === id);
        if (!it) return null;
        return (
          <div key={id} className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
            <span className="mt-0.5 text-sm font-semibold text-indigo-300">{idx + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-white">{it.title}</p>
              {it.detail && <p className="text-xs text-white/60">{it.detail}</p>}
              {task.buckets?.length ? (
                <select
                  value={state.buckets[id] ?? ""}
                  onChange={(e) => set({ ...state, buckets: { ...state.buckets, [id]: e.target.value } })}
                  className="mt-2 rounded-lg bg-slate-800 px-2 py-1 text-xs text-white">
                  <option value="">— severity —</option>
                  {task.buckets.map((b: string) => <option key={b} value={b}>{b}</option>)}
                </select>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <button onClick={() => move(id, -1)} className="rounded bg-white/10 px-2 text-xs text-white">↑</button>
              <button onClick={() => move(id, 1)} className="rounded bg-white/10 px-2 text-xs text-white">↓</button>
            </div>
            <GripVertical className="h-4 w-4 text-white/20" />
          </div>
        );
      })}
      <textarea value={state.notes} onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder="Why this order?"
        className="h-20 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white" />
    </div>
  );
}

/* ── allocation ────────────────────────────────────────────────────────── */
function AllocationTask({ task, state, set }: any) {
  const total = task.total ?? 100;
  const used = Object.values(state.split as Record<string, number>)
    .reduce((a, b) => a + (Number(b) || 0), 0);
  const left = total - used;
  return (
    <div className="space-y-3">
      <div className={`rounded-xl p-3 text-sm ${left < 0 ? "bg-rose-950/40 text-rose-200" : "bg-white/5 text-white/80"}`}>
        {task.currency ?? "$"}{used.toLocaleString()} allocated ·{" "}
        <strong>{task.currency ?? "$"}{left.toLocaleString()}</strong> remaining
        {left < 0 && " — over budget"}
      </div>
      {(task.options ?? []).map((o: any) => (
        <div key={o.id} className="rounded-xl border border-white/10 bg-white/5 p-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-white">{o.label}</p>
            <input type="number" min={0} value={state.split[o.id] ?? 0}
              onChange={(e) => set({ ...state, split: { ...state.split, [o.id]: Number(e.target.value) } })}
              className="w-28 rounded-lg bg-slate-800 px-2 py-1 text-right text-sm text-white" />
          </div>
          {o.detail && <p className="mt-1 text-xs text-white/50">{o.detail}</p>}
        </div>
      ))}
      <textarea value={state.notes} onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder="What is the thinking behind this split?"
        className="h-20 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white" />
    </div>
  );
}

/* ── investigate ───────────────────────────────────────────────────────── */
function InvestigateTask({ task, state, set }: any) {
  const open = (id: string) =>
    set({ ...state, opened: state.opened.includes(id) ? state.opened : [...state.opened, id] });
  const flag = (id: string) =>
    set({
      ...state,
      flagged: state.flagged.includes(id)
        ? state.flagged.filter((f: string) => f !== id)
        : [...state.flagged, id],
    });
  return (
    <div className="space-y-2">
      {task.instruction && <p className="text-xs text-white/50">{task.instruction}</p>}
      {(task.panels ?? []).length > 0 && (
        <p className="text-xs text-white/40">Click a card to open its details. Flag the ones that matter.</p>
      )}
      {(task.panels ?? []).map((p: any) => {
        const isOpen = state.opened.includes(p.id);
        const isFlagged = state.flagged.includes(p.id);
        return (
          <div key={p.id}
            className={`rounded-xl border p-3 ${isFlagged ? "border-amber-400/50 bg-amber-950/20" : "border-white/10 bg-white/5"}`}>
            <div className="flex items-center justify-between gap-3">
              <button onClick={() => open(p.id)} aria-expanded={isOpen}
                className="flex min-w-0 flex-1 items-start gap-2 text-left">
                {p.detail && (
                  <ChevronRight className={`mt-0.5 h-4 w-4 shrink-0 text-white/40 transition-transform ${isOpen ? "rotate-90" : ""}`} />
                )}
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-white">{p.label}</span>
                  {p.value && <span className="block text-xs text-indigo-300">{p.value}</span>}
                </span>
              </button>
              <button onClick={() => flag(p.id)}
                className={`rounded-lg px-2 py-1 text-xs ${isFlagged ? "bg-amber-500 text-black" : "bg-white/10 text-white/70"}`}>
                {isFlagged ? "Flagged" : "Flag"}
              </button>
            </div>
            {/* Opening a panel is itself signal: which evidence a candidate
                reaches for first is recorded and shown to the evaluator. */}
            {isOpen && p.detail && (
              <p className="mt-2 border-t border-white/10 pt-2 text-xs text-white/70">{p.detail}</p>
            )}
          </div>
        );
      })}
      <textarea value={state.notes} onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder="What stands out, and what would you check next?"
        className="h-20 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white" />
    </div>
  );
}

/* ── decision ──────────────────────────────────────────────────────────── */
function DecisionTask({ task, state, set }: any) {
  return (
    <div className="space-y-3">
      {task.situation && (
        <p className="rounded-xl bg-white/5 p-3 text-sm text-white/80">{task.situation}</p>
      )}
      <div className="space-y-2">
        {(task.options ?? []).map((o: any) => {
          const picked = (state.afterTwist ?? state.choice) === o.id;
          return (
            <button key={o.id}
              onClick={() => set(state.choice && task.twist
                ? { ...state, afterTwist: o.id }
                : { ...state, choice: o.id })}
              className={`w-full rounded-xl border p-3 text-left ${
                picked ? "border-indigo-400 bg-indigo-500/20" : "border-white/10 bg-white/5"
              }`}>
              <p className="text-sm font-medium text-white">{o.label}</p>
              {o.detail && <p className="text-xs text-white/55">{o.detail}</p>}
            </button>
          );
        })}
      </div>
      {/* The twist is the actual test: anyone can pick an option, far fewer
          adapt cleanly when the ground moves. It only appears once they have
          committed to a first choice. */}
      {state.choice && task.twist && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-950/20 p-3">
          <p className="text-xs uppercase tracking-wide text-amber-300">Now this happens</p>
          <p className="mt-1 text-sm text-white/85">{task.twist}</p>
          <p className="mt-1 text-xs text-white/50">Choose again above if you would change course.</p>
        </div>
      )}
      <textarea value={state.notes} onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder="Why that call?"
        className="h-20 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white" />
    </div>
  );
}

/* ── quick checks ──────────────────────────────────────────────────────── */
function McqTask({ task, state, set }: any) {
  return (
    <div className="space-y-2.5">
      {(task.options ?? []).map((o: any, i: number) => {
        const picked = state.choice === o.id;
        return (
          <button key={o.id} onClick={() => set({ ...state, choice: o.id })} aria-pressed={picked}
            className={`flex w-full items-center gap-3 rounded-xl border p-3.5 text-left transition-colors ${
              picked ? "border-indigo-400 bg-indigo-500/20" : "border-white/10 bg-white/5 hover:bg-white/10"}`}>
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-xs font-semibold ${
              picked ? "bg-indigo-500 text-white" : "bg-white/10 text-white/70"}`}>
              {picked ? <Check className="h-4 w-4" /> : String.fromCharCode(65 + i)}
            </span>
            <span className="text-sm text-white">{o.label}</span>
          </button>
        );
      })}
      <textarea value={state.notes} onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder="Why that one? (You can also just say it out loud.)"
        className="mt-1 h-16 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white" />
    </div>
  );
}

const MATCH_COLORS = ["#818cf8", "#34d399", "#fbbf24", "#f472b6", "#38bdf8"];

function MatchTask({ task, state, set }: any) {
  const left = task.left ?? [];
  const right = task.right ?? [];
  const [picking, setPicking] = React.useState<string | null>(null);
  const pairs: Record<string, string> = state.pairs ?? {};
  const colorOf = (leftId: string) => MATCH_COLORS[left.findIndex((l: any) => l.id === leftId) % MATCH_COLORS.length];
  const ownerOf = (rightId: string) => Object.keys(pairs).find((l) => pairs[l] === rightId);
  const pick = (rightId: string) => {
    if (!picking) return;
    const next = Object.fromEntries(Object.entries(pairs).filter(([, r]) => r !== rightId));
    next[picking] = rightId;
    set({ ...state, pairs: next });
    setPicking(null);
  };
  const done = Object.keys(pairs).length;
  return (
    <div className="space-y-3">
      <p className="text-xs text-white/50">
        {task.instruction || "Click an item on the left, then its match on the right."}{" "}
        <span className="text-white/70">{done}/{left.length} matched</span>
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          {left.map((l: any) => {
            const matched = pairs[l.id];
            return (
              <button key={l.id} onClick={() => setPicking(picking === l.id ? null : l.id)}
                className={`flex w-full items-center gap-2 rounded-xl border p-3 text-left text-sm text-white transition-colors ${
                  picking === l.id ? "border-indigo-400 bg-indigo-500/20" : "border-white/10 bg-white/5 hover:bg-white/10"}`}
                style={matched ? { borderColor: colorOf(l.id) } : undefined}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: matched ? colorOf(l.id) : "rgba(255,255,255,0.2)" }} />
                {l.label}
              </button>
            );
          })}
        </div>
        <div className="space-y-2">
          {right.map((r: any) => {
            const owner = ownerOf(r.id);
            return (
              <button key={r.id} onClick={() => pick(r.id)} disabled={!picking}
                className={`flex w-full items-center gap-2 rounded-xl border p-3 text-left text-sm text-white transition-colors ${
                  picking ? "border-white/20 bg-white/10 hover:border-indigo-400" : "border-white/10 bg-white/5"}`}
                style={owner ? { borderColor: colorOf(owner) } : undefined}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: owner ? colorOf(owner) : "rgba(255,255,255,0.2)" }} />
                {r.label}
              </button>
            );
          })}
        </div>
      </div>
      <textarea value={state.notes} onChange={(e) => set({ ...state, notes: e.target.value })}
        placeholder="Any match you're unsure about? Say why."
        className="h-16 w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white" />
    </div>
  );
}

/* ── roleplay ──────────────────────────────────────────────────────────── */
function RoleplayTask({ task }: { task: Task }) {
  // No separate UI: the avatar already has voice, so a roleplay is just the
  // normal conversation with the interviewer in character. Showing a chat box
  // here would split the candidate's attention away from the face.
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-indigo-400/30 bg-indigo-950/30 p-4">
        <p className="text-xs uppercase tracking-wide text-indigo-300">
          You are now speaking with
        </p>
        <p className="text-base font-medium text-white">{task.character || "a customer"}</p>
        {task.scenario && <p className="mt-2 text-sm text-white/70">{task.scenario}</p>}
      </div>
      {task.opening_line && (
        <p className="rounded-xl bg-white/5 p-3 text-sm italic text-white/85">
          “{task.opening_line}”
        </p>
      )}
      {task.objectives?.length ? (
        <ul className="space-y-1 text-xs text-white/50">
          {task.objectives.map((o, i) => <li key={i}>• {o}</li>)}
        </ul>
      ) : null}
      <p className="text-xs text-white/40">
        Just speak naturally — answer as you would in the real conversation.
      </p>
    </div>
  );
}

/* ── charts & tables ───────────────────────────────────────────────────── */
const SERIES_COLORS = ["#818cf8", "#fbbf24", "#34d399", "#f87171"];

function fmt(n: number) {
  const a = Math.abs(n);
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
  return `${+n.toFixed(2)}`;
}

function Visuals({ visuals }: { visuals: Visual[] }) {
  return (
    <div className="space-y-3">
      {visuals.map((v, i) => (
        <figure key={i} className="rounded-xl border border-white/10 bg-black/30 p-3">
          {v.title && <figcaption className="mb-2 text-xs font-medium text-white/80">{v.title}</figcaption>}
          {v.type === "table" ? <DataTable v={v} /> : <Chart v={v} />}
        </figure>
      ))}
    </div>
  );
}

function DataTable({ v }: { v: Extract<Visual, { type: "table" }> }) {
  return (
    <div className="max-h-56 overflow-auto rounded-lg border border-white/10">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="sticky top-0 bg-slate-900">
          <tr>
            {v.columns.map((c, i) => (
              <th key={i} className="whitespace-nowrap border-b border-white/15 px-3 py-2 font-semibold uppercase tracking-wide text-[10px] text-white/60">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {v.rows.map((r, i) => (
            <tr key={i} className="odd:bg-white/[0.03] hover:bg-indigo-500/10">
              {r.map((c, j) => (
                <td key={j} className={`border-b border-white/5 px-3 py-2 text-white/85 ${
                  /^[\d.,%$-]+$/.test(c.trim()) ? "text-right font-mono tabular-nums" : ""}`}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Chart({ v }: { v: Extract<Visual, { type: "line" | "bar" }> }) {
  // One row per label, one column per series: the shape Recharts draws from.
  const data = v.labels.map((label, i) => ({
    label, ...Object.fromEntries(v.series.map((s, si) => [`s${si}`, s.values[i]])),
  }));
  const name = (si: number) => v.series[si]?.name || v.title || "Value";
  const unit = v.unit ? ` ${v.unit}` : "";
  const axis = { stroke: "rgba(255,255,255,0.35)", fontSize: 10, tickLine: false };
  const common = (
    <>
      <CartesianGrid stroke="rgba(255,255,255,0.07)" vertical={false} />
      <XAxis dataKey="label" {...axis} interval="preserveStartEnd" />
      <YAxis {...axis} width={44} tickFormatter={(n: number) => fmt(n)}
        // A line keeps its own range so a 97% -> 91% dip (the anomaly the
        // candidate is meant to spot) does not flatten out; bars start at zero.
        domain={v.type === "line" ? ["auto", "auto"] : [0, "auto"]} />
      <Tooltip
        contentStyle={{ background: "rgb(15 23 42)", border: "1px solid rgba(255,255,255,0.15)",
                        borderRadius: 10, fontSize: 12 }}
        labelStyle={{ color: "rgba(255,255,255,0.7)" }}
        formatter={(val: any, key: any) => [`${val}${unit}`, name(Number(String(key).slice(1)))]} />
      {v.series.length > 1 && (
        <Legend wrapperStyle={{ fontSize: 11 }} formatter={(key: any) => name(Number(String(key).slice(1)))} />
      )}
    </>
  );
  return (
    <div className="h-52 w-full" role="img"
      aria-label={`${v.title || "Chart"}: ${v.series.map((s) => s.name).join(", ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        {v.type === "bar" ? (
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            {common}
            {v.series.map((_, si) => (
              <Bar key={si} dataKey={`s${si}`} fill={SERIES_COLORS[si % SERIES_COLORS.length]} radius={[4, 4, 0, 0]} />
            ))}
          </BarChart>
        ) : (
          <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            {common}
            {v.series.map((_, si) => (
              <Line key={si} dataKey={`s${si}`} type="monotone" strokeWidth={2.5}
                stroke={SERIES_COLORS[si % SERIES_COLORS.length]}
                dot={{ r: 3, strokeWidth: 0, fill: SERIES_COLORS[si % SERIES_COLORS.length] }}
                activeDot={{ r: 5 }} />
            ))}
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
