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
 *
 * The candidate keeps talking throughout: `spoken` is the running transcript
 * captured by the parent, and it is submitted with the work because how they
 * explain their choices is what actually gets scored.
 */
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ArrowRight, GripVertical, Play, Plus, X } from "lucide-react";

export type Task = {
  task_id: string;
  key: string;
  primitive: "code" | "diagram" | "ranking" | "allocation" | "investigate" | "roleplay" | "decision";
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
};

export function InteractiveTask({
  task, onSubmit, busy,
}: {
  task: Task;
  onSubmit: (submission: any) => void;
  busy?: boolean;
}) {
  const [state, setState] = React.useState<any>(() => initialState(task));

  return (
    <div className="flex h-full flex-col rounded-3xl border border-white/15 bg-slate-950/60 p-5">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-jazz-300">
            Practical exercise
          </p>
          <h3 className="text-lg font-semibold text-white">{task.title}</h3>
        </div>
        <span className="text-xs text-white/40">
          Explain your thinking out loud as you work
        </span>
      </div>

      <p className="mb-4 text-sm leading-relaxed text-white/80">{task.prompt}</p>

      <div className="min-h-0 flex-1 overflow-auto">
        {task.primitive === "code" && <CodeTask task={task} state={state} set={setState} />}
        {task.primitive === "diagram" && <DiagramTask task={task} state={state} set={setState} />}
        {task.primitive === "ranking" && <RankingTask task={task} state={state} set={setState} />}
        {task.primitive === "allocation" && <AllocationTask task={task} state={state} set={setState} />}
        {task.primitive === "investigate" && <InvestigateTask task={task} state={state} set={setState} />}
        {task.primitive === "decision" && <DecisionTask task={task} state={state} set={setState} />}
        {task.primitive === "roleplay" && <RoleplayTask task={task} />}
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
      <div className="flex gap-2">
        {(state.files ?? []).map((f: any, i: number) => (
          <button
            key={f.name}
            onClick={() => setActive(i)}
            className={`rounded-lg px-3 py-1 text-xs ${
              i === active ? "bg-jazz-500 text-white" : "bg-white/10 text-white/70"
            }`}
          >
            {f.name}
          </button>
        ))}
      </div>
      <textarea
        value={file?.content ?? ""}
        spellCheck={false}
        onChange={(e) => {
          const files = [...state.files];
          files[active] = { ...files[active], content: e.target.value };
          set({ ...state, files });
        }}
        className="h-56 w-full rounded-xl border border-white/10 bg-black/60 p-3 font-mono text-xs text-emerald-200"
      />
      {task.failing_output && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3">
          <p className="mb-1 text-xs uppercase tracking-wide text-rose-300">Current output</p>
          <pre className="whitespace-pre-wrap font-mono text-xs text-rose-200">
            {task.failing_output}
          </pre>
        </div>
      )}
      {/* Deliberately not a real sandbox: running untrusted candidate code
          server-side is a security problem we do not need to own. What is being
          assessed is the reasoning, so the candidate records what they expect
          to happen — which is also a better probe than a green checkmark. */}
      <label className="block text-xs text-white/50">
        What do you expect this to output, and why?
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
  const [connectFrom, setConnectFrom] = React.useState<string | null>(null);
  const add = (label: string) =>
    set({
      ...state,
      nodes: [...state.nodes, {
        id: `n${state.nodes.length + 1}`, label,
        x: 40 + (state.nodes.length % 4) * 130,
        y: 40 + Math.floor(state.nodes.length / 4) * 90,
      }],
    });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {(task.palette ?? []).map((p: any) => (
          <button key={p.id} onClick={() => add(p.label)}
            className="rounded-lg bg-white/10 px-3 py-1 text-xs text-white/80 hover:bg-white/20">
            <Plus className="mr-1 inline h-3 w-3" />{p.label}
          </button>
        ))}
      </div>
      <div className="relative h-56 overflow-hidden rounded-xl border border-white/10 bg-black/40">
        <svg className="absolute inset-0 h-full w-full">
          {state.edges.map((e: any, i: number) => {
            const a = state.nodes.find((n: any) => n.id === e.from);
            const b = state.nodes.find((n: any) => n.id === e.to);
            if (!a || !b) return null;
            return <line key={i} x1={a.x + 45} y1={a.y + 16} x2={b.x + 45} y2={b.y + 16}
              stroke="rgb(129 140 248)" strokeWidth="2" />;
          })}
        </svg>
        {state.nodes.map((n: any) => (
          <button key={n.id} style={{ left: n.x, top: n.y }}
            onClick={() => {
              if (!connectFrom) return setConnectFrom(n.id);
              if (connectFrom !== n.id)
                set({ ...state, edges: [...state.edges, { from: connectFrom, to: n.id }] });
              setConnectFrom(null);
            }}
            className={`absolute rounded-lg border px-3 py-1 text-xs ${
              connectFrom === n.id
                ? "border-jazz-400 bg-jazz-500/30 text-white"
                : "border-white/20 bg-slate-800 text-white/85"
            }`}>
            {n.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-white/40">
        {connectFrom ? "Now click the component it connects to." : "Click a component, then another, to connect them."}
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
            <span className="mt-0.5 text-sm font-semibold text-jazz-300">{idx + 1}</span>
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
      {(task.panels ?? []).map((p: any) => {
        const isOpen = state.opened.includes(p.id);
        const isFlagged = state.flagged.includes(p.id);
        return (
          <div key={p.id}
            className={`rounded-xl border p-3 ${isFlagged ? "border-amber-400/50 bg-amber-950/20" : "border-white/10 bg-white/5"}`}>
            <div className="flex items-center justify-between gap-3">
              <button onClick={() => open(p.id)} className="min-w-0 flex-1 text-left">
                <p className="text-sm font-medium text-white">{p.label}</p>
                {p.value && <p className="text-xs text-jazz-300">{p.value}</p>}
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
                picked ? "border-jazz-400 bg-jazz-500/20" : "border-white/10 bg-white/5"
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

/* ── roleplay ──────────────────────────────────────────────────────────── */
function RoleplayTask({ task }: { task: Task }) {
  // No separate UI: the avatar already has voice, so a roleplay is just the
  // normal conversation with the interviewer in character. Showing a chat box
  // here would split the candidate's attention away from the face.
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-jazz-400/30 bg-jazz-950/30 p-4">
        <p className="text-xs uppercase tracking-wide text-jazz-300">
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
