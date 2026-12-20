"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Inbox,
  Phone,
  Play,
  RotateCcw,
  Terminal,
  Users,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui";
import { typeOf } from "@/lib/question-scoring";
import { QUESTION_TYPES } from "@/lib/question-types";
import type { BranchNode, DashboardMetric, QuestionAnswer } from "@/lib/types";
import type { FormatProps } from "./formats";
import { ChatBubble, ClockBar, CodeBlock, OptionList, useSimClock } from "./parts";

/* ==================================================================== *
 * Tier 3 — simulations that move.
 *
 * Each runs on its own clock and submits itself when it ends (the outcome
 * is reached, the action is taken, or time runs out), through `onComplete`.
 * Timed ones open behind a start screen so the clock never runs while the
 * candidate is still reading what they are about to do.
 * ==================================================================== */

/** Calls `fn` once, the first time `when` is true. */
function useOnce(when: boolean, fn: () => void) {
  const done = useRef(false);
  useEffect(() => {
    if (when && !done.current) {
      done.current = true;
      fn();
    }
  });
}

export function StartGate({
  icon,
  title,
  detail,
  seconds,
  onStart,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  seconds?: number;
  onStart: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center rounded-xl bg-surface-2 px-6 py-10 text-center shadow-[inset_0_0_0_1px_var(--line)]">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-brand-soft text-brand">{icon}</span>
      <h3 className="mt-4 text-title font-semibold">{title}</h3>
      <p className="mt-2 text-support leading-relaxed text-muted">{detail}</p>
      {seconds ? (
        <p className="mt-3 flex items-center gap-1.5 text-label text-subtle">
          <Clock size={12} /> Runs for about {seconds} seconds once started.
        </p>
      ) : null}
      <Button className="mt-6" onClick={onStart}>
        <Play size={14} /> Start
      </Button>
    </div>
  );
}

/* ------------------------------ live inbox ------------------------------ */

export function LiveInboxSim({ item, answer, onChange, reveal, locked, onComplete }: FormatProps) {
  const a = item.assets ?? {};
  const duration = a.durationSeconds ?? 60;
  const messages = a.messages ?? [];
  const actions = a.actions ?? [];
  const arrivals = useMemo(
    () => new Map((item.timeline ?? []).filter((e) => e.kind === "message").map((e) => [e.ref!, e.at])),
    [item.timeline],
  );
  const [started, setStarted] = useState(locked);
  const pairs = answer.pairs ?? {};
  const allArrived = (elapsed: number) => [...arrivals.values()].every((at) => at <= elapsed);
  const [finished, setFinished] = useState(false);
  const elapsed = useSimClock(started && !finished && !locked);
  const allHandled = messages.every((m) => pairs[m.id]);

  useOnce(started && !locked && (elapsed >= duration || (allArrived(elapsed) && allHandled)), () => {
    setFinished(true);
    onComplete?.(answer);
  });

  if (!started) {
    return (
      <StartGate
        icon={<Inbox size={20} />}
        title="Live inbox"
        detail="Messages arrive one after another. Choose an action for each as it comes in — some are urgent, and how quickly you handle them counts."
        seconds={duration}
        onStart={() => setStarted(true)}
      />
    );
  }

  const visible = messages
    .filter((m) => locked || (arrivals.get(m.id) ?? 0) <= elapsed)
    .sort((x, y) => (arrivals.get(y.id) ?? 0) - (arrivals.get(x.id) ?? 0));

  const act = (messageId: string, actionId: string) => {
    if (locked || finished || pairs[messageId]) return;
    const after = Math.round(elapsed - (arrivals.get(messageId) ?? 0));
    onChange({
      ...answer,
      pairs: { ...pairs, [messageId]: actionId },
      handledAfter: { ...(answer.handledAfter ?? {}), [messageId]: after },
    });
  };

  return (
    <div className="space-y-4">
      {!locked ? <ClockBar elapsed={elapsed} duration={duration} label="Time left in the simulation" /> : null}
      <div className="overflow-hidden rounded-xl bg-surface shadow-md ring-1 ring-[var(--line-strong)]">
        <div className="flex items-center justify-between border-b border-line bg-surface-3 px-4 py-2.5">
          <span className="flex items-center gap-2 text-support font-semibold">
            <Inbox size={15} /> Inbox
          </span>
          <span className="text-label text-muted tnum">
            {Object.keys(pairs).length}/{messages.length} handled
          </span>
        </div>
        <ul className="divide-y divide-rule-soft" aria-live="polite">
          {visible.length === 0 ? (
            <li className="px-4 py-10 text-center text-support text-muted">Waiting for the first message…</li>
          ) : null}
          {visible.map((m) => {
            const handled = pairs[m.id];
            const age = Math.max(0, Math.floor(elapsed - (arrivals.get(m.id) ?? 0)));
            const keyAction = reveal?.key?.pairs?.[m.id];
            const deadline = reveal?.key?.deadlines?.[m.id];
            return (
              <li key={m.id} className={clsx("anim-rise px-4 py-3.5", !handled && !locked && "bg-brand-soft/40")}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <p className="text-support font-semibold">{m.subject}</p>
                  <p className="text-label text-muted">
                    {[m.from, m.meta].filter(Boolean).join(" · ")}
                    {!handled && !locked ? <span className="ml-2 tnum text-warning">{age}s waiting</span> : null}
                  </p>
                </div>
                <p className="mt-1 text-support leading-relaxed text-muted">{m.body}</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {actions.map((x) => {
                    const picked = handled === x.id;
                    const isKey = keyAction === x.id;
                    return (
                      <button
                        key={x.id}
                        type="button"
                        disabled={Boolean(handled) || locked || finished}
                        onClick={() => act(m.id, x.id)}
                        className={clsx(
                          "rounded-pill px-3 py-1.5 text-label font-medium transition-colors disabled:cursor-default",
                          reveal
                            ? isKey
                              ? "bg-success-soft text-success shadow-[inset_0_0_0_1.5px_var(--success)]"
                              : picked
                                ? "bg-danger-soft text-danger"
                                : "bg-sunken text-subtle"
                            : picked
                              ? "bg-brand text-onbrand"
                              : handled
                                ? "bg-sunken text-subtle"
                                : "bg-surface text-fg shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2",
                        )}
                      >
                        {x.text}
                      </button>
                    );
                  })}
                </div>
                {reveal && deadline ? (
                  <p className="mt-1.5 text-label text-muted">
                    Urgent — needed handling within {deadline}s
                    {answer.handledAfter?.[m.id] !== undefined ? `; you took ${answer.handledAfter[m.id]}s.` : "; not handled."}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/* --------------------------- branching (chat & story) --------------------------- */

export function BranchingSim({ item, answer, onChange, locked, onComplete }: FormatProps) {
  const nodes = item.branches ?? [];
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const isChat = typeOf(item) === "live_chat";
  const path = answer.path ?? [];
  const [typing, setTyping] = useState(false);

  // Replay the path to find where we are and what has been said.
  const steps: { node: BranchNode; choice?: BranchNode["choices"][number] }[] = [];
  let node: BranchNode | undefined = nodes[0];
  for (const id of path) {
    if (!node) break;
    const choice: BranchNode["choices"][number] | undefined = node.choices.find((c) => c.id === id);
    steps.push({ node, choice });
    node = choice?.next ? byId.get(choice.next) : undefined;
  }
  const current = node;
  const ended = Boolean(current?.ending);

  useOnce(ended && !typing && !locked, () => onComplete?.(answer));

  const choose = (choiceId: string) => {
    if (locked || typing) return;
    onChange({ ...answer, path: [...path, choiceId] });
    if (isChat) {
      setTyping(true);
      setTimeout(() => setTyping(false), 1300);
    }
  };

  if (isChat) {
    const other = nodes[0]?.speaker ?? "Customer";
    return (
      <div className="mx-auto max-w-3xl overflow-hidden rounded-xl bg-surface shadow-md ring-1 ring-[var(--line-strong)]">
        <div className="flex items-center gap-2 border-b border-line bg-surface-3 px-4 py-2.5 text-support font-semibold">
          <span className="h-2 w-2 rounded-full bg-success" aria-hidden /> Live chat · {other}
        </div>
        <div className="space-y-3 bg-sunken/50 p-4" aria-live="polite">
          {steps.map((s, i) => (
            <div key={i} className="space-y-3">
              <ChatBubble turn={{ from: "them", name: s.node.speaker ?? other, text: s.node.text }} />
              {s.choice ? <ChatBubble turn={{ from: "you", name: "You", text: s.choice.text }} /> : null}
            </div>
          ))}
          {current ? (
            typing ? (
              <ChatBubble turn={{ from: "them", name: current.speaker ?? other, text: "" }} typing />
            ) : (
              <ChatBubble turn={{ from: "them", name: current.speaker ?? other, text: current.text }} />
            )
          ) : null}
          {ended && !typing ? (
            <p className="pt-1 text-center text-label text-muted">Conversation ended.</p>
          ) : null}
        </div>
        {!ended && current && !typing && !locked ? (
          <div className="border-t border-line p-4">
            <p className="mb-2 text-label text-subtle">Your reply</p>
            <OptionList options={current.choices.map(({ id, text }) => ({ id, text }))} chosen={[]} onToggle={choose} />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {steps.length ? (
        <ol className="space-y-2">
          {steps.map((s, i) => (
            <li key={i} className="rounded-lg bg-sunken px-4 py-3 text-support">
              <p className="text-muted">{s.node.text}</p>
              {s.choice ? <p className="mt-1.5 font-medium">→ {s.choice.text}</p> : null}
            </li>
          ))}
        </ol>
      ) : null}
      {current ? (
        <div
          key={current.id}
          className={clsx(
            "anim-rise rounded-xl p-5",
            ended ? "bg-surface-2 shadow-[inset_0_0_0_1.5px_var(--line-heavy)]" : "bg-surface shadow-md ring-1 ring-[var(--line-strong)]",
          )}
        >
          <p className="eyebrow mb-2">{ended ? "Outcome" : `Step ${steps.length + 1}`}</p>
          <p className="text-body leading-relaxed">{current.text}</p>
          {!ended && !locked ? (
            <div className="mt-4">
              <OptionList options={current.choices.map(({ id, text }) => ({ id, text }))} chosen={[]} onToggle={choose} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* --------------------------- meeting & phone call --------------------------- */

export function ConversationSim({ item, answer, onChange, locked, onComplete }: FormatProps) {
  const isPhone = typeOf(item) === "phone_call";
  const events = useMemo(() => [...(item.timeline ?? [])].sort((x, y) => x.at - y.at), [item.timeline]);
  const nodes = useMemo(() => new Map((item.branches ?? []).map((n) => [n.id, n])), [item.branches]);
  const participants = item.assets?.participants ?? [];
  const nameOf = (id?: string) => participants.find((p) => p.id === id)?.name ?? id ?? "";
  const choices = answer.choices ?? {};
  const [started, setStarted] = useState(locked);
  const end = (events[events.length - 1]?.at ?? 0) + 3;

  // The clock stops at an undecided moment and waits for the candidate.
  const [paused, setPaused] = useState(false);
  const elapsed = useSimClock(started && !paused && !locked);
  const openMoment = events.find((e) => e.kind === "moment" && e.at <= elapsed && !choices[e.ref!]);
  useEffect(() => setPaused(Boolean(openMoment)), [openMoment]);

  const finished = !locked && started && elapsed >= end && !openMoment;
  useOnce(finished, () => onComplete?.(answer));

  if (!started) {
    return (
      <StartGate
        icon={isPhone ? <Phone size={20} /> : <Users size={20} />}
        title={isPhone ? "Incoming call" : "Meeting"}
        detail={`The ${isPhone ? "call" : "meeting"} plays out on its own. At key moments it pauses and you choose what to say.`}
        seconds={Math.round(end)}
        onStart={() => setStarted(true)}
      />
    );
  }

  const shown = events.filter((e) => locked || e.at <= elapsed);
  const lastSay = [...shown].reverse().find((e) => e.kind === "say");

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {isPhone ? (
        <div className="flex items-center justify-between rounded-xl bg-[#0f1117] px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-success/90"><Phone size={18} /></span>
            <div>
              <p className="font-semibold">{participants[0]?.name ?? "Caller"}</p>
              <p className="text-label text-white/60">{participants[0]?.role}</p>
            </div>
          </div>
          <span className="tnum text-support text-white/70">
            {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, "0")}
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          {participants.map((p) => {
            const speaking = lastSay?.speaker === p.id && !openMoment && !locked;
            return (
              <div key={p.id} className="flex items-center gap-2.5 rounded-pill bg-surface-2 py-1.5 pl-1.5 pr-4 shadow-[inset_0_0_0_1px_var(--line)]">
                <span className={clsx("grid h-9 w-9 place-items-center rounded-full bg-brand-soft text-support font-bold text-brand-strong transition-shadow", speaking && "shadow-[0_0_0_3px_var(--brand)]")}>
                  {p.name.slice(0, 1)}
                </span>
                <span>
                  <span className="block text-support font-semibold leading-tight">{p.name}</span>
                  <span className="block text-label text-muted">{p.role}</span>
                </span>
              </div>
            );
          })}
          <div className="flex items-center gap-2.5 rounded-pill bg-brand py-1.5 pl-1.5 pr-4 text-onbrand">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-white/20 text-support font-bold">Y</span>
            <span className="text-support font-semibold">You</span>
          </div>
        </div>
      )}

      <div className="space-y-3 rounded-xl bg-sunken/60 p-4" aria-live="polite">
        {shown.map((e, i) => {
          if (e.kind === "say") {
            const typed = isPhone && !locked && e === lastSay ? Math.max(1, Math.floor((elapsed - e.at) * 45)) : undefined;
            return (
              <ChatBubble
                key={i}
                turn={{ from: "them", name: nameOf(e.speaker), text: typed ? (e.text ?? "").slice(0, typed) : (e.text ?? "") }}
              />
            );
          }
          if (e.kind === "moment") {
            const n = nodes.get(e.ref!);
            const chosen = n?.choices.find((c) => c.id === choices[e.ref!]);
            return chosen ? <ChatBubble key={i} turn={{ from: "you", name: "You", text: chosen.text }} /> : null;
          }
          return null;
        })}
      </div>

      {openMoment && !locked ? (
        <div className="anim-rise rounded-xl bg-surface p-5 shadow-md ring-1 ring-[var(--brand-line)]">
          <p className="eyebrow mb-2 text-brand">Your moment — the {isPhone ? "call" : "meeting"} is paused</p>
          <p className="mb-3 text-body font-medium">{nodes.get(openMoment.ref!)?.text}</p>
          <OptionList
            options={(nodes.get(openMoment.ref!)?.choices ?? []).map(({ id, text }) => ({ id, text }))}
            chosen={[]}
            onToggle={(id) => onChange({ ...answer, choices: { ...choices, [openMoment.ref!]: id } })}
          />
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------ live dashboard ------------------------------ */

function Sparkline({ metric, upto }: { metric: DashboardMetric; upto: number }) {
  const values = metric.values.slice(0, upto + 1);
  const all = metric.values;
  const min = Math.min(...all, metric.warnBelow ?? Infinity);
  const max = Math.max(...all, metric.warnAbove ?? -Infinity);
  const span = max - min || 1;
  const W = 240;
  const H = 56;
  const x = (i: number) => (i / Math.max(1, all.length - 1)) * W;
  const y = (v: number) => H - 4 - ((v - min) / span) * (H - 8);
  const warnY = metric.warnAbove !== undefined ? y(metric.warnAbove) : metric.warnBelow !== undefined ? y(metric.warnBelow) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-14 w-full" aria-hidden>
      {warnY !== null ? <line x1={0} x2={W} y1={warnY} y2={warnY} stroke="var(--danger)" strokeDasharray="4 4" strokeWidth={1} opacity={0.6} /> : null}
      <polyline
        fill="none"
        stroke="var(--brand)"
        strokeWidth={2}
        strokeLinejoin="round"
        points={values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
      />
      {values.length ? <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={3} fill="var(--brand)" /> : null}
    </svg>
  );
}

export function DashboardSim({ item, answer, onChange, reveal, locked, onComplete }: FormatProps) {
  const a = item.assets ?? {};
  const metrics = a.metrics ?? [];
  const tick = a.tickSeconds ?? 3;
  const duration = a.durationSeconds ?? tick * (metrics[0]?.values.length ?? 10);
  const [started, setStarted] = useState(locked);
  const [acted, setActed] = useState(false);
  const elapsed = useSimClock(started && !acted && !locked);
  const upto = locked ? (metrics[0]?.values.length ?? 1) - 1 : Math.min((metrics[0]?.values.length ?? 1) - 1, Math.floor(elapsed / tick));
  const alerts = (item.timeline ?? []).filter((e) => e.kind === "escalate" && (locked || e.at <= elapsed));

  useOnce(started && !locked && !acted && elapsed >= duration, () => onComplete?.(answer));

  if (!started) {
    return (
      <StartGate
        icon={<Activity size={20} />}
        title="Live dashboard"
        detail="The metrics move in real time. You get one action: taking it too early is a guess, too late and the damage is done."
        seconds={duration}
        onStart={() => setStarted(true)}
      />
    );
  }

  const act = (id: string) => {
    if (acted || locked) return;
    setActed(true);
    const next = { ...answer, action: id, actedAt: Math.round(elapsed) };
    onChange(next);
    onComplete?.(next);
  };

  return (
    <div className="space-y-4">
      {!locked ? <ClockBar elapsed={elapsed} duration={duration} label="Time left on the dashboard" /> : null}
      <div className="rounded-xl bg-[#0f1117] p-4 text-[#e6e6ef] shadow-md">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {metrics.map((m) => {
            const v = m.values[upto];
            const bad = (m.warnAbove !== undefined && v >= m.warnAbove) || (m.warnBelow !== undefined && v <= m.warnBelow);
            return (
              <div key={m.id} className={clsx("rounded-lg bg-white/5 p-3 ring-1 transition-colors", bad ? "ring-[#ef4444]/70" : "ring-white/10")}>
                <p className="text-label text-white/60">{m.label}</p>
                <p className={clsx("tnum mt-0.5 text-title font-semibold", bad ? "text-[#f87171]" : "text-white")}>
                  {v?.toLocaleString()}
                  {m.unit ? <span className="ml-1 text-label font-normal text-white/50">{m.unit}</span> : null}
                </p>
                <Sparkline metric={m} upto={upto} />
              </div>
            );
          })}
        </div>
        {alerts.length ? (
          <ul className="mt-3 space-y-1.5" aria-live="assertive">
            {[...alerts].reverse().map((e, i) => (
              <li key={i} className="anim-rise flex items-center gap-2 rounded-md bg-[#f59e0b]/15 px-3 py-2 text-support text-[#fbbf24]">
                <AlertTriangle size={14} className="shrink-0" /> <span className="tnum text-label opacity-70">{e.at}s</span> {e.text}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div>
        <p className="mb-2 text-label text-subtle">Your action (one only)</p>
        <OptionList
          options={a.actions ?? []}
          chosen={answer.action ? [answer.action] : []}
          onToggle={act}
          correct={reveal?.key?.action ? [reveal.key.action] : undefined}
          locked={locked || acted}
        />
        {reveal?.key?.window ? (
          <p className="mt-2 text-label text-muted">
            The right moment was between {reveal.key.window[0]}s and {reveal.key.window[1]}s.
            {answer.action ? ` You acted at ${answer.actedAt}s.` : " You did not act."}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------ timed decision ------------------------------ */

export function TimedDecisionSim({ item, answer, onChange, reveal, locked, onComplete }: FormatProps) {
  const duration = item.assets?.durationSeconds ?? 45;
  const [started, setStarted] = useState(locked);
  const [decided, setDecided] = useState(false);
  const elapsed = useSimClock(started && !decided && !locked);
  const events = (item.timeline ?? []).filter((e) => e.kind === "escalate" && (locked || e.at <= elapsed));

  useOnce(started && !locked && !decided && elapsed >= duration, () => onComplete?.(answer));

  if (!started) {
    return (
      <StartGate
        icon={<Clock size={20} />}
        title="Timed decision"
        detail="A countdown runs, and the situation gets worse every few seconds until you decide."
        seconds={duration}
        onStart={() => setStarted(true)}
      />
    );
  }

  const decide = (id: string) => {
    if (decided || locked) return;
    setDecided(true);
    const next = { ...answer, action: id, actedAt: Math.round(elapsed) };
    onChange(next);
    onComplete?.(next);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      {!locked ? <ClockBar elapsed={elapsed} duration={duration} label="Time left to decide" /> : null}
      <ol className="space-y-2" aria-live="assertive">
        {events.map((e, i) => (
          <li
            key={i}
            className={clsx(
              "anim-rise rounded-lg px-4 py-3 text-support leading-relaxed",
              i === events.length - 1 && !locked ? "bg-warning-soft shadow-[inset_3px_0_0_var(--warning)]" : "bg-sunken text-muted",
            )}
          >
            <span className="tnum mr-2 text-label text-subtle">{e.at}s</span>
            {e.text}
          </li>
        ))}
      </ol>
      <OptionList
        options={item.options}
        chosen={answer.action ? [answer.action] : []}
        onToggle={decide}
        correct={reveal?.correct}
        locked={locked || decided}
      />
      {locked && !answer.action ? <p className="text-label text-danger">Time ran out before a decision was made.</p> : null}
    </div>
  );
}

/* ------------------------------ live code run ------------------------------ */

export function CodeRunSim({ item, answer, onChange, reveal, locked, onComplete }: FormatProps) {
  const a = item.assets ?? {};
  const attempts = answer.attempts ?? [];
  const [log, setLog] = useState<string[]>(locked ? (a.initialRun ?? []) : []);
  const [running, setRunning] = useState(false);
  const [phase, setPhase] = useState<"ready" | "choose" | "result">(locked ? "result" : "ready");
  const [pick, setPick] = useState<string | null>(null);

  const play = (lines: string[], after: () => void) => {
    setRunning(true);
    setLog([]);
    lines.forEach((line, i) =>
      setTimeout(() => {
        setLog((l) => [...l, line]);
        if (i === lines.length - 1) {
          setRunning(false);
          after();
        }
      }, 350 * (i + 1)),
    );
  };

  const last = attempts[attempts.length - 1];
  const tried = new Set(attempts);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <div className="space-y-3">
        <CodeBlock language={a.code?.language ?? ""} lines={a.code?.lines ?? []} />
        {last ? (
          <p className="rounded-md bg-brand-soft px-3 py-2 text-label text-brand-strong">
            Fix applied: {item.options.find((o) => o.id === last)?.text}
          </p>
        ) : null}
      </div>
      <div className="space-y-3">
        <div className="min-h-[180px] overflow-hidden rounded-lg bg-[#0b0d12] font-mono text-[12.5px] leading-relaxed text-[#d1d5db] shadow-sm">
          <div className="flex items-center gap-2 border-b border-white/10 px-3 py-1.5 text-[11px] uppercase tracking-[0.08em] text-white/50">
            <Terminal size={12} /> Output
          </div>
          <pre className="whitespace-pre-wrap px-3 py-2" aria-live="polite">
            {log.map((line, i) => (
              <span key={i} className={clsx("block anim-rise", /error|traceback|fail/i.test(line) && "text-[#f87171]", /✓|pass|exited 0/i.test(line) && "text-[#4ade80]")}>
                {line}
              </span>
            ))}
            {running ? <span className="animate-pulse">▍</span> : null}
          </pre>
        </div>

        {!locked && phase === "ready" ? (
          <Button onClick={() => play(a.initialRun ?? [], () => setPhase("choose"))} disabled={running}>
            <Play size={14} /> Run
          </Button>
        ) : null}

        {!locked && phase === "choose" && !running ? (
          <div className="anim-rise space-y-2.5">
            <p className="text-label text-subtle">Choose a fix to apply, then run again.</p>
            <OptionList
              options={item.options.filter((o) => !tried.has(o.id))}
              chosen={pick ? [pick] : []}
              onToggle={setPick}
            />
            <Button
              disabled={!pick}
              onClick={() => {
                if (!pick) return;
                const next = { ...answer, attempts: [...attempts, pick] };
                onChange(next);
                play(a.runOutputs?.[pick] ?? [], () => setPhase("result"));
                setPick(null);
              }}
            >
              <RotateCcw size={14} /> Apply & run again
            </Button>
          </div>
        ) : null}

        {!locked && phase === "result" && !running ? (
          <div className="anim-rise flex flex-wrap gap-2">
            <Button onClick={() => onComplete?.(answer)}>
              <Check size={14} /> It works — submit
            </Button>
            {item.options.some((o) => !tried.has(o.id)) ? (
              <Button variant="secondary" onClick={() => setPhase("choose")}>
                <X size={14} /> Not fixed — try another
              </Button>
            ) : null}
          </div>
        ) : null}

        {reveal ? (
          <div>
            <p className="mb-2 text-label text-subtle">Fixes {attempts.length ? `(you tried ${attempts.length})` : ""}</p>
            <OptionList options={item.options} chosen={attempts} onToggle={() => {}} correct={reveal.correct} locked />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------ resource juggling ------------------------------ */

export function JugglingSim({ item, answer, onChange, reveal, locked, onComplete }: FormatProps) {
  const spec = item.assets?.allocation;
  if (!spec) return null;
  const allocation = answer.allocation ?? {};
  const used = spec.targets.reduce((s, t) => s + (allocation[t.id] ?? 0), 0);
  const left = spec.total - used;
  const weights = reveal?.key?.weights;

  const set = (id: string, value: number) => {
    const others = used - (allocation[id] ?? 0);
    const capped = Math.max(0, Math.min(value, spec.total - others));
    onChange({ ...answer, allocation: { ...allocation, [id]: capped } });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between rounded-lg bg-surface-2 px-4 py-3 shadow-[inset_0_0_0_1px_var(--line)]">
        <span className="text-support font-semibold">{spec.resource}</span>
        <span className={clsx("tnum text-support font-semibold", left === 0 ? "text-success" : "text-brand")}>
          {left} of {spec.total} {spec.unit} left
        </span>
      </div>
      {spec.targets.map((t) => {
        const value = allocation[t.id] ?? 0;
        const cover = t.need ? Math.round((value / t.need) * 100) : 0;
        return (
          <div key={t.id} className="rounded-lg bg-surface p-4 shadow-[inset_0_0_0_1px_var(--line-strong)]">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-support font-semibold">{t.label}</p>
              <p className="text-label text-muted">
                needs {t.need} {spec.unit}
                {weights ? <span className="ml-2 font-semibold text-fg">importance {weights[t.id]}</span> : null}
              </p>
            </div>
            <p className="mt-1 text-label leading-relaxed text-muted">{t.description}</p>
            <div className="mt-3 flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={t.need}
                step={1}
                value={value}
                disabled={locked}
                onChange={(e) => set(t.id, Number(e.target.value))}
                aria-label={`${spec.unit} for ${t.label}`}
                className="flex-1 accent-[var(--brand)]"
              />
              <span className="tnum w-16 text-right text-support font-semibold">{value}</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <div
                className={clsx("h-full rounded-full transition-[width] duration-500", cover >= 100 ? "bg-success" : cover >= 50 ? "bg-brand" : "bg-warning")}
                style={{ width: `${Math.min(100, cover)}%` }}
              />
            </div>
            <p className="mt-1 text-label text-subtle tnum">{cover}% of the need covered</p>
          </div>
        );
      })}
      {!locked ? (
        <div className="flex justify-end">
          <Button onClick={() => onComplete?.(answer)} disabled={used === 0}>
            <Check size={14} /> Commit this allocation
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export const SIMULATION_LABEL = (item: FormatProps["item"]) => QUESTION_TYPES[typeOf(item)].label;

export type { QuestionAnswer };

/* ------------------------------ quick-fire ------------------------------ */

/**
 * Short rounds against a per-round clock. Tapping locks the call in and the
 * next round slides in; running out of time moves on with no answer. Nothing
 * is marked during play — the score comes at the end, like any question.
 */
export function QuickFireSim({ item, answer, onChange, reveal, locked, onComplete }: FormatProps) {
  const rounds = item.assets?.rounds ?? [];
  const secs = item.assets?.secondsPerRound ?? 8;
  const [started, setStarted] = useState(locked);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [roundStart, setRoundStart] = useState(0);
  const latest = useRef<QuestionAnswer>(answer);
  latest.current = answer;
  const finished = index >= rounds.length;
  const elapsed = useSimClock(started && !locked && !finished && picked === null, 100);
  const left = Math.max(0, secs - (elapsed - roundStart));

  const done = useRef(false);
  const advance = (next: QuestionAnswer) => {
    setPicked(null);
    setRoundStart(elapsed);
    const n = index + 1;
    setIndex(n);
    // Outside the state updater: updaters can run twice in development, and
    // this must submit exactly once.
    if (n >= rounds.length && !done.current) {
      done.current = true;
      onComplete?.(next);
    }
  };

  // Time ran out on this round.
  useEffect(() => {
    if (!started || locked || finished || picked !== null || left > 0) return;
    advance(latest.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left <= 0]);

  if (!started) {
    return (
      <StartGate
        icon={<Zap size={20} />}
        title="Quick-fire rounds"
        detail={`${rounds.length} rounds, ${secs} seconds each. Read the one-liner and tap the right call before the ring runs out.`}
        seconds={rounds.length * secs}
        onStart={() => setStarted(true)}
      />
    );
  }

  if (locked || finished) {
    return (
      <ol className="mx-auto max-w-2xl space-y-2">
        {rounds.map((r, i) => {
          const chose = answer.pairs?.[r.id];
          const right = reveal?.key?.pairs?.[r.id];
          const ok = reveal ? chose === right : undefined;
          return (
            <li
              key={r.id}
              className={clsx(
                "q-pop flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl px-4 py-3 text-support",
                ok === true ? "bg-success-soft" : ok === false ? "bg-danger-soft" : "bg-surface-2",
              )}
              style={{ animationDelay: `${i * 60}ms` }}
            >
              <span className="tnum text-label text-subtle">{i + 1}</span>
              <span className="flex-1 font-medium">{r.prompt}</span>
              <span className="text-label">
                {chose ? r.options.find((o) => o.id === chose)?.text : <em className="text-muted">no answer</em>}
                {ok === false && right ? <span className="ml-2 font-semibold text-success">→ {r.options.find((o) => o.id === right)?.text}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    );
  }

  const round = rounds[index];
  const R = 34;
  const C = 2 * Math.PI * R;
  const urgent = left <= 3;

  const pick = (id: string) => {
    if (picked) return;
    setPicked(id);
    const next: QuestionAnswer = {
      ...latest.current,
      pairs: { ...(latest.current.pairs ?? {}), [round.id]: id },
      handledAfter: { ...(latest.current.handledAfter ?? {}), [round.id]: Math.round(elapsed - roundStart) },
    };
    onChange(next);
    setTimeout(() => advance(next), 420);
  };

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex items-center justify-center gap-1.5" aria-label={`Round ${index + 1} of ${rounds.length}`}>
        {rounds.map((r, i) => (
          <span
            key={r.id}
            className={clsx(
              "h-2 rounded-full transition-all duration-300",
              i < index ? "w-6 bg-brand" : i === index ? "w-10 bg-ai" : "w-6 bg-sunken",
            )}
          />
        ))}
      </div>

      <div key={round.id} className="q-pop rounded-2xl bg-surface p-6 text-center shadow-lg ring-1 ring-[var(--line-strong)]">
        <span className="relative mx-auto mb-4 grid h-[84px] w-[84px] place-items-center">
          <svg width={84} height={84} className="-rotate-90" aria-hidden>
            <circle cx={42} cy={42} r={R} fill="none" stroke="var(--line)" strokeWidth={6} />
            <circle
              cx={42}
              cy={42}
              r={R}
              fill="none"
              stroke={urgent ? "var(--danger)" : "var(--ai)"}
              strokeWidth={6}
              strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C * (1 - left / secs)}
              style={{ transition: "stroke-dashoffset 0.1s linear" }}
            />
          </svg>
          <span className={clsx("tnum absolute text-title font-bold", urgent ? "q-tick text-danger" : "text-fg")}>{Math.ceil(left)}</span>
        </span>
        <p className="text-title font-semibold leading-snug">{round.prompt}</p>
        <div className={clsx("mt-5 grid gap-2.5", round.options.length === 2 ? "grid-cols-2" : round.options.length === 4 ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-3")}>
          {round.options.map((o, i) => (
            <button
              key={o.id}
              type="button"
              onClick={() => pick(o.id)}
              disabled={Boolean(picked)}
              className={clsx(
                "q-press q-pop rounded-xl px-4 py-4 text-body font-semibold transition-colors",
                picked === o.id
                  ? "bg-ai text-white"
                  : picked
                    ? "bg-sunken text-subtle"
                    : "bg-surface-2 shadow-[inset_0_0_0_1.5px_var(--line-strong)] hover:bg-ai-soft hover:text-ai hover:shadow-[inset_0_0_0_1.5px_var(--ai)]",
              )}
              style={{ animationDelay: `${80 + i * 60}ms` }}
            >
              {o.text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
