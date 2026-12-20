"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { ArrowLeft, ArrowRight, Check, Undo2, X } from "lucide-react";
import { Textarea } from "@/components/ui";
import { codeLineId, typeOf, type PublicItem, type Reveal } from "@/lib/question-scoring";
import type { QuestionAnswer } from "@/lib/types";
import {
  AssignBoard,
  ChartView,
  ChatTranscript,
  CodeBlock,
  LineDocument,
  Material,
  OptionList,
  ScreenMock,
  SortableList,
  TableView,
} from "./parts";

/* ==================================================================== *
 * Tier 1 (text) and Tier 2 (activity) formats.
 *
 * Each is controlled: it renders `answer`, reports edits through
 * `onChange`, and once `locked` shows the reveal where the format allows.
 * Submitting is the runner's job, gated by `isComplete`.
 * ==================================================================== */

export interface FormatProps {
  item: PublicItem;
  answer: QuestionAnswer;
  onChange: (answer: QuestionAnswer) => void;
  reveal: Reveal | null;
  locked: boolean;
  /** Simulations finish on their own clock and submit through this. */
  onComplete?: (answer: QuestionAnswer) => void;
}

const SJT_SCALE = [
  { value: 1, label: "Very effective" },
  { value: 2, label: "Effective" },
  { value: 3, label: "Ineffective" },
  { value: 4, label: "Very ineffective" },
];

/** Context the candidate reads before choosing: material, data, code, chat. */
export function Context({ item }: { item: PublicItem }) {
  const a = item.assets ?? {};
  const type = typeOf(item);
  return (
    <div className="space-y-3">
      {a.material?.map((m, i) => <Material key={i} block={m} />)}
      {a.table ? <TableView table={a.table} /> : null}
      {a.chart ? <ChartView chart={a.chart} /> : null}
      {a.chat?.length ? <ChatTranscript chat={a.chat} /> : null}
      {a.code && (type === "code_output" || type === "code_fill") ? (
        <CodeBlock language={a.code.language} lines={a.code.lines} blankLine={a.code.blankLine} />
      ) : null}
    </div>
  );
}

const hasContext = (item: PublicItem) => {
  const a = item.assets ?? {};
  return Boolean(a.material?.length || a.table || a.chart || a.chat?.length || a.code?.lines.length);
};

/* ------------------------------ choices ------------------------------ */

export function ChoiceFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const type = typeOf(item);
  const multiple = type === "multi_select";
  const chosen = answer.selected ?? [];
  const toggle = (id: string) =>
    onChange({
      ...answer,
      selected: multiple ? (chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]) : [id],
    });
  const list = (
    <div>
      <p className="mb-2.5 text-label text-subtle">
        {multiple ? "Select all that apply." : type === "odd_one_out" ? "Pick the one that does not belong." : "Select one answer."}
      </p>
      <OptionList
        options={item.options}
        chosen={chosen}
        onToggle={toggle}
        multiple={multiple}
        correct={reveal?.correct}
        locked={locked}
        mono={type === "code_fill" || type === "code_output" || /SELECT |def |const /.test(item.options[0]?.text ?? "")}
        variant="cards"
      />
    </div>
  );
  if (!hasContext(item)) return <div className="mx-auto max-w-3xl">{list}</div>;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <Context item={item} />
      {list}
    </div>
  );
}

export function TrueFalseFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const a = item.assets ?? {};
  const keyTruth = reveal?.key?.truth;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <blockquote className="rounded-lg bg-sunken px-5 py-4 text-body font-medium leading-relaxed">
        “{a.statement}”
      </blockquote>
      <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="True or false">
        {[true, false].map((value) => {
          const picked = answer.truth === value;
          const right = reveal ? keyTruth === value : undefined;
          return (
            <button
              key={String(value)}
              type="button"
              role="radio"
              aria-checked={picked}
              disabled={locked}
              onClick={() => onChange({ ...answer, truth: value })}
              className={clsx(
                "flex h-14 items-center justify-center gap-2 rounded-lg text-body font-semibold transition-colors disabled:cursor-default",
                reveal
                  ? right
                    ? "bg-success-soft text-success shadow-[inset_0_0_0_1.5px_var(--success)]"
                    : picked
                      ? "bg-danger-soft text-danger shadow-[inset_0_0_0_1.5px_var(--danger)]"
                      : "bg-surface text-muted shadow-[inset_0_0_0_1px_var(--line)]"
                  : picked
                    ? "bg-brand-soft text-brand-strong shadow-[inset_0_0_0_1.5px_var(--brand)]"
                    : "bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2",
              )}
            >
              {reveal && right ? <Check size={16} /> : null}
              {value ? "True" : "False"}
            </button>
          );
        })}
      </div>
      <div>
        <p className="mb-2.5 text-label text-subtle">Why?</p>
        <OptionList
          options={a.reasons ?? []}
          chosen={answer.reason ? [answer.reason] : []}
          onToggle={(id) => onChange({ ...answer, reason: id })}
          correct={reveal?.key?.reason ? [reveal.key.reason] : undefined}
          locked={locked}
        />
      </div>
    </div>
  );
}

export function JudgmentFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const actions = item.assets?.actions ?? [];
  const ratings = answer.ratings ?? {};
  return (
    <div className="space-y-3">
      {actions.map((action, i) => {
        const keyRating = reveal?.key?.ratings?.[action.id];
        return (
          <fieldset key={action.id} className="rounded-lg bg-surface p-4 shadow-[inset_0_0_0_1px_var(--line-strong)]">
            <legend className="sr-only">Rate action {i + 1}</legend>
            <p className="mb-3 text-support font-medium leading-relaxed">
              <span className="mr-2 text-muted">{String.fromCharCode(65 + i)}.</span>
              {action.text}
            </p>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {SJT_SCALE.map((step) => {
                const picked = ratings[action.id] === step.value;
                const isKey = keyRating === step.value;
                return (
                  <button
                    key={step.value}
                    type="button"
                    disabled={locked}
                    aria-pressed={picked}
                    onClick={() => onChange({ ...answer, ratings: { ...ratings, [action.id]: step.value } })}
                    className={clsx(
                      "rounded-md px-2 py-2 text-label font-medium transition-colors disabled:cursor-default",
                      reveal
                        ? isKey
                          ? "bg-success-soft text-success shadow-[inset_0_0_0_1.5px_var(--success)]"
                          : picked
                            ? "bg-danger-soft text-danger shadow-[inset_0_0_0_1.5px_var(--danger)]"
                            : "bg-sunken text-subtle"
                        : picked
                          ? "bg-brand text-onbrand"
                          : "bg-sunken text-muted hover:bg-surface-3 hover:text-fg",
                    )}
                  >
                    {step.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

export function WrittenFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const words = (answer.text ?? "").trim().split(/\s+/).filter(Boolean).length;
  return (
    <div className={clsx(hasContext(item) ? "grid grid-cols-1 gap-5 lg:grid-cols-2" : "mx-auto max-w-3xl")}>
      {hasContext(item) ? <Context item={item} /> : null}
      <div>
        <label htmlFor={`w-${item.id}`} className="mb-2 block text-label text-subtle">
          {typeOf(item) === "chat_reply" ? "Write your reply." : "Write two or three sentences."}
        </label>
        <Textarea
          id={`w-${item.id}`}
          rows={7}
          value={answer.text ?? ""}
          disabled={locked}
          onChange={(e) => onChange({ ...answer, text: e.target.value })}
          placeholder="Type your answer…"
        />
        <p className="mt-1.5 text-right text-label text-subtle tnum">{words} words</p>
        {reveal?.modelAnswer ? (
          <div className="mt-3 rounded-lg bg-sunken px-4 py-3">
            <p className="text-label font-semibold text-muted">A strong answer</p>
            <p className="mt-1 text-support leading-relaxed">{reveal.modelAnswer}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function FillBlankFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const [before, after = ""] = item.stem.split("___");
  const right = reveal ? reveal.key?.accepted?.[0] : undefined;
  return (
    <div className="mx-auto max-w-3xl">
      <p className="rounded-lg bg-sunken px-5 py-5 text-body leading-[2.2]">
        {before}
        <input
          aria-label="Your answer"
          value={answer.text ?? ""}
          disabled={locked}
          onChange={(e) => onChange({ ...answer, text: e.target.value })}
          className="mx-1 inline-block w-40 rounded-md bg-surface px-2.5 py-1 text-center font-semibold shadow-[inset_0_0_0_1.5px_var(--brand)] focus-visible:outline-2 focus-visible:outline-[var(--brand)] disabled:shadow-[inset_0_0_0_1px_var(--line-strong)]"
        />
        {after}
      </p>
      {right ? (
        <p className="mt-3 text-support">
          Accepted answer: <span className="font-semibold">{right}</span>
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------ ordering ------------------------------ */

export function OrderFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const items = item.assets?.items ?? [];
  const isCode = typeOf(item) === "code_order";
  return (
    <div className="mx-auto max-w-3xl">
      <p className="mb-2.5 text-label text-subtle">
        {isCode ? "Drag the lines (or use the arrows) into working order." : "Drag (or use the arrows) — most important at the top."}
      </p>
      <div className={isCode ? "rounded-lg bg-[#0f1117] p-2 [&_li]:bg-[#171a22] [&_li]:text-[#e6e6ef] [&_li]:shadow-none" : undefined}>
        <SortableList
          items={items}
          order={answer.order ?? items.map((i) => i.id)}
          onChange={(order) => onChange({ ...answer, order })}
          locked={locked}
          correctOrder={reveal?.key?.order}
          mono={isCode}
        />
      </div>
    </div>
  );
}

export function TriageFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const messages = item.assets?.messages ?? [];
  const actions = item.assets?.actions ?? [];
  const pairs = answer.pairs ?? {};
  return (
    <div>
      <p className="mb-2.5 text-label text-subtle">
        Order the messages (first to handle at the top) and choose an action for each.
      </p>
      <SortableList
        items={messages.map((m) => ({ id: m.id, text: m.subject }))}
        order={answer.order ?? messages.map((m) => m.id)}
        onChange={(order) => onChange({ ...answer, order })}
        locked={locked}
        correctOrder={reveal?.key?.order}
        renderItem={(entry) => {
          const m = messages.find((x) => x.id === entry.id)!;
          const keyAction = reveal?.key?.pairs?.[m.id];
          return (
            <div className="py-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="font-semibold">{m.subject}</p>
                <p className="text-label text-muted">{[m.from, m.meta].filter(Boolean).join(" · ")}</p>
              </div>
              <p className="mt-0.5 text-label leading-relaxed text-muted">{m.body}</p>
              <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Action for ${m.subject}`}>
                {actions.map((x) => {
                  const picked = pairs[m.id] === x.id;
                  const isKey = keyAction === x.id;
                  return (
                    <button
                      key={x.id}
                      type="button"
                      role="radio"
                      aria-checked={picked}
                      disabled={locked}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => onChange({ ...answer, pairs: { ...pairs, [m.id]: x.id } })}
                      className={clsx(
                        "rounded-pill px-3 py-1 text-label font-medium transition-colors disabled:cursor-default",
                        reveal
                          ? isKey
                            ? "bg-success-soft text-success shadow-[inset_0_0_0_1.5px_var(--success)]"
                            : picked
                              ? "bg-danger-soft text-danger"
                              : "bg-sunken text-subtle"
                          : picked
                            ? "bg-brand text-onbrand"
                            : "bg-sunken text-muted hover:bg-surface-3 hover:text-fg",
                      )}
                    >
                      {x.text}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }}
      />
    </div>
  );
}

/* ------------------------------ clicking ------------------------------ */

const toggleIn = (list: string[] | undefined, id: string) =>
  (list ?? []).includes(id) ? (list ?? []).filter((x) => x !== id) : [...(list ?? []), id];

export function DocumentFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const doc = item.assets?.document;
  if (!doc) return null;
  return (
    <div className="mx-auto max-w-3xl">
      <p className="mb-2.5 text-label text-subtle">Click every line that is wrong. Click again to unselect.</p>
      <LineDocument
        title={doc.title}
        lines={doc.lines}
        selected={answer.selected ?? []}
        onToggle={(id) => onChange({ ...answer, selected: toggleIn(answer.selected, id) })}
        correct={reveal?.key?.lines}
        locked={locked}
      />
    </div>
  );
}

export function DifferenceFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const a = item.assets ?? {};
  if (!a.document || !a.revised) return null;
  return (
    <div>
      <p className="mb-2.5 text-label text-subtle">Compare the versions. Click the lines in the new version that changed in a way that matters.</p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <LineDocument title={a.document.title} lines={a.document.lines} selected={[]} clickable={false} />
        <LineDocument
          title={a.revised.title}
          lines={a.revised.lines}
          selected={answer.selected ?? []}
          onToggle={(id) => onChange({ ...answer, selected: toggleIn(answer.selected, id) })}
          correct={reveal?.key?.lines}
          locked={locked}
        />
      </div>
    </div>
  );
}

export function HotspotFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const screen = item.assets?.screen;
  if (!screen) return null;
  return (
    <div className="mx-auto max-w-4xl">
      <p className="mb-2.5 text-label text-subtle">Click the problem area(s) on the screen.</p>
      <ScreenMock
        screen={screen}
        selected={answer.selected ?? []}
        onToggle={(id) => onChange({ ...answer, selected: toggleIn(answer.selected, id) })}
        correct={reveal?.key?.lines}
        locked={locked}
      />
    </div>
  );
}

export function DebugFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const code = item.assets?.code;
  if (!code) return null;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <div>
        <p className="mb-2.5 text-label text-subtle">1 · Click the line with the bug.</p>
        <CodeBlock
          language={code.language}
          lines={code.lines}
          clickable
          selected={answer.selected ?? []}
          onToggle={(id) => onChange({ ...answer, selected: toggleIn(answer.selected, id) })}
          correct={reveal?.key?.lines}
          locked={locked}
          lineId={codeLineId}
        />
      </div>
      <div>
        <p className="mb-2.5 text-label text-subtle">2 · Choose the fix.</p>
        <OptionList
          options={item.options}
          chosen={answer.fix ? [answer.fix] : []}
          onToggle={(id) => onChange({ ...answer, fix: id })}
          correct={reveal?.correct}
          locked={locked}
        />
      </div>
    </div>
  );
}

/* ------------------------------ assigning ------------------------------ */

export function AssignFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const a = item.assets ?? {};
  return (
    <AssignBoard
      items={a.items ?? []}
      targets={a.targets ?? []}
      pairs={answer.pairs ?? {}}
      onChange={(pairs) => onChange({ ...answer, pairs })}
      locked={locked}
      correct={reveal?.key?.pairs}
      oneEach={typeOf(item) === "matching"}
    />
  );
}

export function FormFillFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const form = item.assets?.form;
  if (!form) return null;
  const fields = answer.fields ?? {};
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <div className="space-y-3">{item.assets?.material?.map((m, i) => <Material key={i} block={m} />)}</div>
      <div className="overflow-hidden rounded-lg bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]">
        <p className="border-b border-line bg-surface-2 px-4 py-2.5 text-support font-semibold">{form.title}</p>
        <div className="space-y-3 p-4">
          {form.fields.map((f) => {
            const blank = !f.value;
            const accepted = reveal?.key?.fields?.[f.id];
            const id = `ff-${item.id}-${f.id}`;
            return (
              <div key={f.id}>
                <label htmlFor={id} className="mb-1 block text-label font-medium text-muted">
                  {f.label}
                  {blank && !locked ? <span className="ml-1 text-brand">*</span> : null}
                </label>
                {!blank ? (
                  <p id={id} className="rounded-md bg-sunken px-3 py-2 text-support">{f.value}</p>
                ) : f.choices?.length ? (
                  <select
                    id={id}
                    value={fields[f.id] ?? ""}
                    disabled={locked}
                    onChange={(e) => onChange({ ...answer, fields: { ...fields, [f.id]: e.target.value } })}
                    className="h-10 w-full rounded-md bg-surface px-3 text-support shadow-[inset_0_0_0_1.5px_var(--brand-line)] disabled:shadow-[inset_0_0_0_1px_var(--line-strong)]"
                  >
                    <option value="">Choose…</option>
                    {f.choices.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={id}
                    value={fields[f.id] ?? ""}
                    disabled={locked}
                    onChange={(e) => onChange({ ...answer, fields: { ...fields, [f.id]: e.target.value } })}
                    className="h-10 w-full rounded-md bg-surface px-3 text-support shadow-[inset_0_0_0_1.5px_var(--brand-line)] focus-visible:outline-2 focus-visible:outline-[var(--brand)] disabled:shadow-[inset_0_0_0_1px_var(--line-strong)]"
                  />
                )}
                {accepted ? (
                  <p className="mt-1 flex items-center gap-1 text-label text-success">
                    <Check size={12} /> {accepted[0]}
                    {fields[f.id] && !accepted.some((v) => v.toLowerCase() === (fields[f.id] ?? "").toLowerCase()) ? (
                      <span className="ml-2 flex items-center gap-1 text-danger"><X size={12} /> you wrote “{fields[f.id]}”</span>
                    ) : null}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ swipe cards ------------------------------ */

/**
 * A deck of one-line cards, each swiped to one of two calls. Drag the top
 * card, press the buttons, or use the arrow keys; the card flies off the
 * side it was sent to. Undo takes the last one back.
 */
export function SwipeFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const a = item.assets ?? {};
  const cards = a.items ?? [];
  const [left, right] = a.targets ?? [];
  const pairs = answer.pairs ?? {};
  const remaining = cards.filter((c) => !pairs[c.id]);
  const top = remaining[0];
  const [dx, setDx] = useState(0);
  const [flying, setFlying] = useState<"left" | "right" | null>(null);
  const start = useRef<number | null>(null);

  const decide = (side: "left" | "right") => {
    if (!top || locked || flying) return;
    setFlying(side);
    setTimeout(() => {
      onChange({ ...answer, pairs: { ...pairs, [top.id]: side } });
      setFlying(null);
      setDx(0);
    }, 260);
  };
  const undo = () => {
    const keys = Object.keys(pairs);
    if (!keys.length || locked) return;
    const next = { ...pairs };
    delete next[keys[keys.length - 1]];
    onChange({ ...answer, pairs: next });
  };

  useEffect(() => {
    if (locked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") decide("left");
      if (e.key === "ArrowRight") decide("right");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (locked) {
    return (
      <div className="mx-auto grid max-w-3xl gap-2 sm:grid-cols-2">
        {cards.map((c, i) => {
          const chose = pairs[c.id];
          const right_ = reveal?.key?.pairs?.[c.id];
          const ok = reveal ? chose === right_ : undefined;
          return (
            <div
              key={c.id}
              className={clsx(
                "q-pop flex items-start gap-2 rounded-xl px-3.5 py-3 text-support",
                ok === true ? "bg-success-soft" : ok === false ? "bg-danger-soft" : "bg-surface shadow-[inset_0_0_0_1px_var(--line)]",
              )}
              style={{ animationDelay: `${i * 50}ms` }}
            >
              <span className="flex-1">{c.text}</span>
              <span className={clsx("shrink-0 text-label font-semibold", ok === false ? "text-danger" : "text-success")}>
                {ok === false ? <>→ {a.targets?.find((t) => t.id === right_)?.text}</> : a.targets?.find((t) => t.id === chose)?.text}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  const tilt = flying ? (flying === "left" ? -24 : 24) : dx / 14;
  const shift = flying ? (flying === "left" ? -520 : 520) : dx;
  const leaning = flying ?? (dx < -40 ? "left" : dx > 40 ? "right" : null);

  return (
    <div className="mx-auto max-w-xl select-none">
      <div className="mb-3 flex items-center justify-between text-label font-semibold">
        <span className={clsx("flex items-center gap-1 rounded-pill px-3 py-1 transition-colors", leaning === "left" ? "bg-danger text-white" : "bg-danger-soft text-danger")}>
          <ArrowLeft size={13} /> {left?.text}
        </span>
        <span className="tnum text-muted">
          {cards.length - remaining.length} / {cards.length}
        </span>
        <span className={clsx("flex items-center gap-1 rounded-pill px-3 py-1 transition-colors", leaning === "right" ? "bg-success text-white" : "bg-success-soft text-success")}>
          {right?.text} <ArrowRight size={13} />
        </span>
      </div>

      <div className="relative h-[210px]">
        {remaining.length === 0 ? (
          <div className="q-pop grid h-full place-items-center rounded-2xl bg-success-soft text-center">
            <div>
              <Check size={26} className="mx-auto text-success" />
              <p className="mt-2 text-support font-semibold">All sorted — submit when you&rsquo;re happy.</p>
            </div>
          </div>
        ) : null}
        {remaining
          .slice(0, 3)
          .reverse()
          .map((c, i, list) => {
            const depth = list.length - 1 - i;
            const isTop = depth === 0;
            return (
              <div
                key={c.id}
                role={isTop ? "group" : undefined}
                aria-label={isTop ? `Card: ${c.text}` : undefined}
                onPointerDown={isTop ? (e) => {
                  start.current = e.clientX;
                  (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                } : undefined}
                onPointerMove={isTop ? (e) => {
                  if (start.current !== null) setDx(e.clientX - start.current);
                } : undefined}
                onPointerUp={isTop ? () => {
                  start.current = null;
                  if (dx < -90) decide("left");
                  else if (dx > 90) decide("right");
                  else setDx(0);
                } : undefined}
                className={clsx(
                  "absolute inset-0 flex items-center justify-center rounded-2xl bg-surface px-7 text-center shadow-lg ring-1 ring-[var(--line-strong)]",
                  isTop ? "cursor-grab touch-none active:cursor-grabbing" : "pointer-events-none",
                  isTop && start.current === null && "transition-transform duration-300 ease-out",
                  isTop && flying && "opacity-0 transition-[transform,opacity] duration-300",
                )}
                style={{
                  transform: isTop
                    ? `translateX(${shift}px) rotate(${tilt}deg)`
                    : `translateY(${depth * 10}px) scale(${1 - depth * 0.05})`,
                  zIndex: 10 - depth,
                }}
              >
                <p className="text-body font-semibold leading-snug">{c.text}</p>
                {isTop && leaning ? (
                  <span
                    className={clsx(
                      "absolute top-4 rounded-md px-2 py-0.5 text-label font-bold uppercase tracking-[0.08em] ring-2",
                      leaning === "left" ? "left-4 -rotate-12 text-danger ring-[var(--danger)]" : "right-4 rotate-12 text-success ring-[var(--success)]",
                    )}
                  >
                    {leaning === "left" ? left?.text : right?.text}
                  </span>
                ) : null}
              </div>
            );
          })}
      </div>

      <div className="mt-5 flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => decide("left")}
          disabled={!top}
          aria-label={`Swipe left: ${left?.text}`}
          className="q-press grid h-14 w-14 place-items-center rounded-full bg-danger-soft text-danger shadow-sm transition-colors hover:bg-danger hover:text-white disabled:opacity-40"
        >
          <X size={22} strokeWidth={2.5} />
        </button>
        <button
          type="button"
          onClick={undo}
          disabled={!Object.keys(pairs).length}
          aria-label="Undo last swipe"
          className="q-press grid h-10 w-10 place-items-center rounded-full bg-sunken text-muted hover:text-fg disabled:opacity-40"
        >
          <Undo2 size={16} />
        </button>
        <button
          type="button"
          onClick={() => decide("right")}
          disabled={!top}
          aria-label={`Swipe right: ${right?.text}`}
          className="q-press grid h-14 w-14 place-items-center rounded-full bg-success-soft text-success shadow-sm transition-colors hover:bg-success hover:text-white disabled:opacity-40"
        >
          <Check size={22} strokeWidth={2.5} />
        </button>
      </div>
      <p className="mt-2 text-center text-label text-subtle">Drag the card, tap the buttons, or use ← → keys.</p>
    </div>
  );
}
