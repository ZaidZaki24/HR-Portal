"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  Check,
  FileText,
  GripVertical,
  Mail,
  MessageSquare,
  NotebookPen,
  Ticket,
  X,
} from "lucide-react";
import type {
  ChartSpec,
  ChatTurn,
  DataTable,
  MaterialBlock,
  QuestionAssets,
  QuestionOption,
} from "@/lib/types";

/* ==================================================================== *
 * Building blocks for the question formats.
 *
 * Every interactive piece takes a `locked` flag (answered — no more edits)
 * and, where it can, renders the reveal inline: the right lines turn green,
 * wrong picks red. Colour is never the only signal; a tick or cross and a
 * text label go with it.
 * ==================================================================== */

/* ------------------------------ material ----------------------------- */

const MATERIAL_ICON = {
  email: Mail,
  ticket: Ticket,
  note: NotebookPen,
  document: FileText,
  brief: FileText,
  social: AtSign,
} as const;

export function Material({ block }: { block: MaterialBlock }) {
  const Icon = MATERIAL_ICON[block.kind] ?? FileText;
  return (
    <article data-q="panel" className="overflow-hidden rounded-xl bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]">
      <header className="flex items-start gap-3 border-b border-line bg-surface-2 px-4 py-3">
        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md bg-sunken text-muted">
          <Icon size={14} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          {block.title ? <p className="text-support font-semibold leading-snug">{block.title}</p> : null}
          <p className="text-label text-muted">
            {[block.from && `From: ${block.from}`, block.to && `To: ${block.to}`, block.meta]
              .filter(Boolean)
              .join(" · ") || block.kind}
          </p>
        </div>
      </header>
      <p className="whitespace-pre-line px-4 py-3.5 text-support leading-relaxed">{block.body}</p>
    </article>
  );
}

/* ------------------------------- tables ------------------------------ */

export function TableView({ table }: { table: DataTable }) {
  return (
    <div data-q="panel" className="overflow-x-auto rounded-lg shadow-[inset_0_0_0_1px_var(--line-strong)]">
      <table className="w-full min-w-[420px] border-collapse text-support">
        {table.caption ? (
          <caption className="border-b border-line bg-surface-2 px-4 py-2.5 text-left text-label font-semibold text-muted">
            {table.caption}
          </caption>
        ) : null}
        <thead>
          <tr className="border-b border-line text-label uppercase tracking-[0.05em] text-subtle">
            {table.columns.map((c, i) => (
              <th key={i} className={clsx("px-4 py-2.5 font-semibold", i === 0 ? "text-left" : "text-right")}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule-soft">
          {table.rows.map((row, r) => (
            <tr key={r} className={r === table.rows.length - 1 && /total/i.test(row[0] ?? "") ? "font-semibold" : undefined}>
              {row.map((cell, i) => (
                <td key={i} className={clsx("px-4 py-2.5", i === 0 ? "text-left" : "tnum text-right")}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ------------------------------- charts ------------------------------ */

const SERIES_COLOURS = ["var(--brand)", "var(--ai)", "var(--warning)", "var(--success)"];

/**
 * A plain bar or line chart. The value axis starts wherever the item says —
 * a truncated axis is sometimes the point of the question, so it is drawn
 * faithfully rather than "corrected".
 */
export function ChartView({ chart }: { chart: ChartSpec }) {
  const W = 560;
  const H = 260;
  const pad = { l: 48, r: 16, t: 16, b: 44 };
  const all = chart.series.flatMap((s) => s.values);
  const min = chart.axisFrom ?? Math.min(0, ...all);
  const max = Math.max(...all, min + 1);
  const span = max - min || 1;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - (v - min) / span);
  const n = chart.labels.length;
  const band = (W - pad.l - pad.r) / Math.max(1, n);
  const ticks = Array.from({ length: 5 }, (_, i) => min + (span * i) / 4);
  const fmt = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : Number(v.toFixed(1)).toString());

  return (
    <figure data-q="panel" className="rounded-lg bg-surface p-4 shadow-[inset_0_0_0_1px_var(--line-strong)]">
      <figcaption className="mb-2 text-support font-semibold">
        {chart.title}
        {chart.unit ? <span className="font-normal text-muted"> ({chart.unit})</span> : null}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={chart.title}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--text-subtle)">
              {fmt(t)}
            </text>
          </g>
        ))}
        {chart.kind === "bar"
          ? chart.series.map((s, si) =>
              s.values.map((v, i) => {
                const width = (band * 0.7) / chart.series.length;
                const x = pad.l + band * i + band * 0.15 + width * si;
                return (
                  <rect
                    key={`${si}-${i}`}
                    x={x}
                    y={Math.min(y(v), y(min))}
                    width={width}
                    height={Math.abs(y(min) - y(v))}
                    rx={3}
                    fill={SERIES_COLOURS[si % SERIES_COLOURS.length]}
                  >
                    <title>{`${chart.labels[i]}: ${v}`}</title>
                  </rect>
                );
              }),
            )
          : chart.series.map((s, si) => (
              <polyline
                key={si}
                fill="none"
                stroke={SERIES_COLOURS[si % SERIES_COLOURS.length]}
                strokeWidth={2.5}
                strokeLinejoin="round"
                points={s.values.map((v, i) => `${pad.l + band * i + band / 2},${y(v)}`).join(" ")}
              />
            ))}
        {chart.labels.map((label, i) => (
          <text
            key={i}
            x={pad.l + band * i + band / 2}
            y={H - pad.b + 18}
            textAnchor="middle"
            fontSize={11}
            fill="var(--text-muted)"
          >
            {label.length > 22 ? `${label.slice(0, 21)}…` : label}
          </text>
        ))}
      </svg>
      {chart.series.length > 1 ? (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-label text-muted">
          {chart.series.map((s, i) => (
            <li key={s.name} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES_COLOURS[i % SERIES_COLOURS.length] }} />
              {s.name}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}

/* -------------------------------- code ------------------------------- */

export function CodeBlock({
  language,
  lines,
  clickable,
  selected = [],
  correct,
  locked,
  onToggle,
  blankLine,
  blankText,
  lineId = (i) => `L${i + 1}`,
}: {
  language: string;
  lines: string[];
  clickable?: boolean;
  selected?: string[];
  /** After answering: the line ids that were right to pick. */
  correct?: string[];
  locked?: boolean;
  onToggle?: (id: string) => void;
  blankLine?: number;
  blankText?: string;
  lineId?: (index: number) => string;
}) {
  return (
    <div data-q="panel" className="overflow-hidden rounded-lg bg-[#0f1117] text-[13px] leading-[1.65] text-[#e6e6ef] shadow-sm">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-[11px] uppercase tracking-[0.08em] text-white/50">
        <span>{language}</span>
        {clickable && !locked ? <span>Click a line to select it</span> : null}
      </div>
      <ol className="overflow-x-auto py-2 font-mono">
        {lines.map((text, i) => {
          const id = lineId(i);
          const picked = selected.includes(id);
          const isKey = correct?.includes(id) ?? false;
          const tone = correct
            ? isKey
              ? "bg-[rgba(34,197,94,0.18)] shadow-[inset_3px_0_0_#22c55e]"
              : picked
                ? "bg-[rgba(239,68,68,0.18)] shadow-[inset_3px_0_0_#ef4444]"
                : ""
            : picked
              ? "bg-[rgba(99,102,241,0.25)] shadow-[inset_3px_0_0_#818cf8]"
              : "";
          const content =
            blankLine === i ? (
              <span className="rounded bg-white/10 px-2 py-0.5 text-[#fbbf24]">{blankText ?? "____"}</span>
            ) : (
              <span className="whitespace-pre">{text || " "}</span>
            );
          return (
            <li key={i}>
              {clickable ? (
                <button
                  type="button"
                  disabled={locked}
                  aria-pressed={picked}
                  onClick={() => onToggle?.(id)}
                  className={clsx("flex w-full gap-4 px-4 text-left transition-colors hover:bg-white/5 disabled:cursor-default", tone)}
                >
                  <span className="w-6 shrink-0 select-none text-right text-white/35">{i + 1}</span>
                  {content}
                  {correct && isKey ? <Check size={13} className="ml-auto mt-1 shrink-0 text-[#22c55e]" aria-label="the right line" /> : null}
                </button>
              ) : (
                <div className={clsx("flex gap-4 px-4", tone)}>
                  <span className="w-6 shrink-0 select-none text-right text-white/35">{i + 1}</span>
                  {content}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* -------------------------------- chat ------------------------------- */

export function ChatBubble({ turn, typing }: { turn: ChatTurn; typing?: boolean }) {
  const mine = turn.from === "you";
  return (
    <div className={clsx("flex anim-rise", mine ? "justify-end" : "justify-start")}>
      <div className={clsx("max-w-[82%]", mine ? "items-end" : "items-start")}>
        <p className={clsx("mb-1 text-label text-subtle", mine && "text-right")}>{turn.name}</p>
        <div
          className={clsx(
            "rounded-2xl px-4 py-2.5 text-support leading-relaxed",
            mine ? "rounded-br-md bg-brand text-onbrand" : "rounded-bl-md bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]",
          )}
        >
          {typing ? <TypingDots /> : turn.text}
        </div>
      </div>
    </div>
  );
}

export function TypingDots() {
  return (
    <span className="flex h-5 items-center gap-1" aria-label="typing">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-1.5 w-1.5 rounded-full bg-current opacity-60"
          style={{ animation: `pulse-soft 1s ${i * 0.15}s infinite` }}
        />
      ))}
    </span>
  );
}

export function ChatTranscript({ chat }: { chat: ChatTurn[] }) {
  return (
    <div data-q="panel" className="space-y-3 rounded-lg bg-sunken p-4">
      <p className="flex items-center gap-1.5 text-label text-muted">
        <MessageSquare size={12} aria-hidden /> Conversation
      </p>
      {chat.map((turn, i) => (
        <ChatBubble key={i} turn={turn} />
      ))}
    </div>
  );
}

/* ------------------------------ options ------------------------------ */

export function OptionList({
  options,
  chosen,
  onToggle,
  multiple,
  correct,
  locked,
  mono,
  variant = "list",
}: {
  options: QuestionOption[];
  chosen: string[];
  onToggle: (id: string) => void;
  multiple?: boolean;
  /** After answering: the right options. */
  correct?: string[];
  locked?: boolean;
  /** Code-styled option text. */
  mono?: boolean;
  /**
   * "cards": a hand of action cards dealt onto the table — for the main
   * decision of a question. "list": compact rows — for secondary choices
   * inside an activity (a reason, a fix, an action button).
   */
  variant?: "list" | "cards";
}) {
  const cards = variant === "cards";
  const anyPicked = chosen.length > 0;
  return (
    <ul className={cards ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : "flex flex-col gap-2.5"}>
      {options.map((option, index) => {
        const picked = chosen.includes(option.id);
        const isKey = correct?.includes(option.id) ?? false;
        const wrongPick = Boolean(correct) && picked && !isKey;
        const state = correct ? (isKey ? "right" : wrongPick ? "wrong" : undefined) : undefined;
        const badge = (
          <span
            aria-hidden
            className={clsx(
              "flex shrink-0 items-center justify-center font-bold",
              cards ? "h-8 w-8 text-support" : "h-[22px] w-[22px] text-label",
              multiple ? "rounded-md" : "rounded-full",
              correct && isKey
                ? "bg-success text-white"
                : correct && wrongPick
                  ? "bg-danger text-white"
                  : picked
                    ? "bg-brand text-onbrand"
                    : "text-subtle shadow-[inset_0_0_0_1.5px_var(--line-heavy)]",
            )}
          >
            {correct && isKey ? (
              <Check size={cards ? 15 : 12} strokeWidth={3} />
            ) : correct && wrongPick ? (
              <X size={cards ? 15 : 12} strokeWidth={3} />
            ) : (
              String.fromCharCode(65 + index)
            )}
          </span>
        );
        return (
          <li key={option.id} data-q={cards ? "card" : "row"}>
            <button
              type="button"
              onClick={() => onToggle(option.id)}
              disabled={locked}
              aria-pressed={picked}
              role={multiple ? "checkbox" : undefined}
              aria-checked={multiple ? picked : undefined}
              data-q-state={state}
              className={clsx(
                "q-press w-full text-left disabled:cursor-default",
                cards
                  ? "flex h-full min-h-[108px] flex-col items-start gap-3 rounded-2xl p-4 text-support font-medium transition-[transform,box-shadow,background-color,opacity] duration-200 ease-out"
                  : "flex items-center gap-3 rounded-xl px-4 py-3.5 text-support transition-colors duration-150",
                correct
                  ? isKey
                    ? "bg-success-soft shadow-[inset_0_0_0_1.5px_var(--success)]"
                    : wrongPick
                      ? "bg-danger-soft shadow-[inset_0_0_0_1.5px_var(--danger)]"
                      : "bg-surface text-muted opacity-70 shadow-[inset_0_0_0_1px_var(--line)]"
                  : picked
                    ? clsx("bg-brand-soft shadow-[inset_0_0_0_2px_var(--brand)]", cards && "-translate-y-1 shadow-lg")
                    : clsx(
                        "bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2",
                        cards && "shadow-sm hover:-translate-y-1 hover:shadow-md",
                        cards && anyPicked && !multiple && "opacity-75",
                      ),
              )}
            >
              {badge}
              <span className={clsx("leading-relaxed", !cards && "flex-1", mono && "font-mono text-[13px]")}>{option.text}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------------------------- selectable lines ---------------------------- */

/** A document whose lines can be clicked — document review, spot the difference. */
export function LineDocument({
  title,
  lines,
  selected,
  onToggle,
  correct,
  locked,
  clickable = true,
}: {
  title: string;
  lines: QuestionOption[];
  selected: string[];
  onToggle?: (id: string) => void;
  correct?: string[];
  locked?: boolean;
  clickable?: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-lg bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]">
      <p className="flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2.5 text-support font-semibold">
        <FileText size={14} className="text-muted" aria-hidden /> {title}
      </p>
      <ol className="divide-y divide-rule-soft">
        {lines.map((line, i) => {
          const picked = selected.includes(line.id);
          const isKey = correct?.includes(line.id) ?? false;
          const wrong = Boolean(correct) && picked && !isKey;
          const body = (
            <>
              <span className="w-5 shrink-0 text-right text-label text-subtle tnum">{i + 1}</span>
              <span className="flex-1 leading-relaxed">{line.text}</span>
              {correct && isKey ? <Check size={14} className="shrink-0 text-success" aria-label="should be flagged" /> : null}
              {wrong ? <X size={14} className="shrink-0 text-danger" aria-label="flagged in error" /> : null}
            </>
          );
          const tone = correct
            ? isKey
              ? "bg-success-soft"
              : wrong
                ? "bg-danger-soft"
                : ""
            : picked
              ? "bg-brand-soft shadow-[inset_3px_0_0_var(--brand)]"
              : "";
          return (
            <li key={line.id} data-q="row">
              {clickable ? (
                <button
                  type="button"
                  disabled={locked}
                  aria-pressed={picked}
                  onClick={() => onToggle?.(line.id)}
                  data-q-state={correct ? (isKey ? "right" : wrong ? "wrong" : undefined) : undefined}
                  className={clsx("q-press flex w-full items-start gap-3 px-4 py-2.5 text-left text-support transition-colors hover:bg-surface-2 disabled:cursor-default", tone)}
                >
                  {body}
                </button>
              ) : (
                <div className={clsx("flex items-start gap-3 px-4 py-2.5 text-support", tone)}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A mocked system screen whose fields can be clicked. */
export function ScreenMock({
  screen,
  selected,
  onToggle,
  correct,
  locked,
}: {
  screen: NonNullable<QuestionAssets["screen"]>;
  selected: string[];
  onToggle: (id: string) => void;
  correct?: string[];
  locked?: boolean;
}) {
  return (
    <div data-q="panel" className="overflow-hidden rounded-xl bg-surface shadow-md ring-1 ring-[var(--line-strong)]">
      <div className="flex items-center gap-2 border-b border-line bg-surface-3 px-4 py-2">
        <span className="flex gap-1.5" aria-hidden>
          <span className="h-2.5 w-2.5 rounded-full bg-[#ef4444]/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#f59e0b]/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#22c55e]/70" />
        </span>
        <span className="ml-2 text-label font-semibold text-muted">{screen.title}</span>
      </div>
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        {screen.sections.map((section) => (
          <section key={section.title} className="rounded-lg bg-surface-2 p-3">
            <h4 className="mb-2 text-label font-semibold uppercase tracking-[0.06em] text-subtle">{section.title}</h4>
            <dl className="space-y-1.5">
              {section.fields.map((field) => {
                const picked = selected.includes(field.id);
                const isKey = correct?.includes(field.id) ?? false;
                const wrong = Boolean(correct) && picked && !isKey;
                return (
                  <button
                    key={field.id}
                    type="button"
                    disabled={locked}
                    aria-pressed={picked}
                    onClick={() => onToggle(field.id)}
                    className={clsx(
                      "q-press flex w-full items-baseline justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-support transition-colors disabled:cursor-default",
                      correct
                        ? isKey
                          ? "bg-success-soft shadow-[inset_0_0_0_1.5px_var(--success)]"
                          : wrong
                            ? "bg-danger-soft shadow-[inset_0_0_0_1.5px_var(--danger)]"
                            : ""
                        : picked
                          ? "bg-brand-soft shadow-[inset_0_0_0_1.5px_var(--brand)]"
                          : "hover:bg-surface hover:shadow-[inset_0_0_0_1px_var(--line-strong)]",
                    )}
                  >
                    <dt className="text-muted">{field.label}</dt>
                    <dd className="font-medium">{field.value}</dd>
                  </button>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------ ordering ------------------------------ */

/**
 * A list put in order by dragging, or with the arrow buttons — which also
 * makes it work by keyboard and on touch screens, where HTML drag-and-drop
 * does not.
 */
export function SortableList({
  items,
  order,
  onChange,
  locked,
  correctOrder,
  renderItem,
  mono,
}: {
  items: QuestionOption[];
  order: string[];
  onChange: (order: string[]) => void;
  locked?: boolean;
  correctOrder?: string[];
  renderItem?: (item: QuestionOption, index: number) => ReactNode;
  mono?: boolean;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const byId = new Map(items.map((i) => [i.id, i]));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };

  return (
    <ol className="flex flex-col gap-2">
      {order.map((id, index) => {
        const item = byId.get(id);
        if (!item) return null;
        const right = correctOrder ? correctOrder[index] === id : undefined;
        return (
          <li
            key={id}
            draggable={!locked}
            onDragStart={() => setDragging(id)}
            onDragEnd={() => setDragging(null)}
            onDragOver={(e) => {
              e.preventDefault();
              if (!dragging || dragging === id) return;
              move(order.indexOf(dragging), index);
            }}
            data-q="row"
            className={clsx(
              "flex items-center gap-2 rounded-xl bg-surface px-2 py-2 text-support shadow-[inset_0_0_0_1px_var(--line-strong)] transition-shadow",
              dragging === id && "opacity-60 shadow-md",
              right === true && "bg-success-soft shadow-[inset_0_0_0_1.5px_var(--success)]",
              right === false && "bg-warning-soft shadow-[inset_0_0_0_1.5px_var(--warning)]",
              !locked && "cursor-grab active:cursor-grabbing",
            )}
          >
            <GripVertical size={15} className="shrink-0 text-subtle" aria-hidden />
            <span className="tnum w-6 shrink-0 text-center text-label font-semibold text-muted">{index + 1}</span>
            <span className={clsx("min-w-0 flex-1 leading-relaxed", mono && "whitespace-pre font-mono text-[13px]")}>
              {renderItem ? renderItem(item, index) : item.text}
            </span>
            {correctOrder && right === false ? (
              <span className="shrink-0 text-label text-warning">should be #{correctOrder.indexOf(id) + 1}</span>
            ) : null}
            {!locked ? (
              <span className="flex shrink-0 flex-col">
                <button
                  type="button"
                  onClick={() => move(index, index - 1)}
                  disabled={index === 0}
                  aria-label={`Move "${item.text.slice(0, 40)}" up`}
                  className="grid h-6 w-7 place-items-center rounded text-muted hover:bg-sunken hover:text-fg disabled:opacity-30"
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => move(index, index + 1)}
                  disabled={index === order.length - 1}
                  aria-label={`Move "${item.text.slice(0, 40)}" down`}
                  className="grid h-6 w-7 place-items-center rounded text-muted hover:bg-sunken hover:text-fg disabled:opacity-30"
                >
                  <ArrowDown size={13} />
                </button>
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------ assigning ------------------------------ */

/**
 * Put items into targets: buckets for categorising, partners for matching.
 * Tap an item, then a target — or drag it there. Tapping a placed item
 * returns it to the tray.
 */
export function AssignBoard({
  items,
  targets,
  pairs,
  onChange,
  locked,
  correct,
  oneEach,
}: {
  items: QuestionOption[];
  targets: QuestionOption[];
  pairs: Record<string, string>;
  onChange: (pairs: Record<string, string>) => void;
  locked?: boolean;
  correct?: Record<string, string>;
  /** Matching: a target holds at most one item. */
  oneEach?: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const place = (itemId: string, targetId: string) => {
    const next = { ...pairs };
    if (oneEach) {
      for (const [k, v] of Object.entries(next)) if (v === targetId) delete next[k];
    }
    next[itemId] = targetId;
    onChange(next);
    setPicked(null);
  };
  const unplace = (itemId: string) => {
    const next = { ...pairs };
    delete next[itemId];
    onChange(next);
  };
  const tray = items.filter((i) => !pairs[i.id]);

  const chip = (item: QuestionOption, placed: boolean) => {
    const right = correct ? correct[item.id] === pairs[item.id] : undefined;
    return (
      <button
        key={item.id}
        type="button"
        data-q="card"
        draggable={!locked}
        onDragStart={(e) => e.dataTransfer.setData("text/plain", item.id)}
        disabled={locked}
        aria-pressed={picked === item.id}
        onClick={() => (placed ? unplace(item.id) : setPicked(picked === item.id ? null : item.id))}
        className={clsx(
          "q-press flex w-full items-start gap-2 rounded-xl px-3 py-2 text-left text-support leading-snug transition-colors disabled:cursor-default",
          right === true
            ? "bg-success-soft shadow-[inset_0_0_0_1.5px_var(--success)]"
            : right === false
              ? "bg-danger-soft shadow-[inset_0_0_0_1.5px_var(--danger)]"
              : picked === item.id
                ? "bg-brand-soft shadow-[inset_0_0_0_1.5px_var(--brand)]"
                : "bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)] hover:shadow-[inset_0_0_0_1px_var(--line-heavy)]",
          !locked && "cursor-grab",
        )}
      >
        <span className="flex-1">{item.text}</span>
        {right === true ? <Check size={13} className="mt-0.5 shrink-0 text-success" aria-label="right" /> : null}
        {right === false ? <X size={13} className="mt-0.5 shrink-0 text-danger" aria-label="wrong" /> : null}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {!locked ? (
        <div className="rounded-lg bg-sunken p-3">
          <p className="mb-2 text-label text-muted">
            {tray.length
              ? picked
                ? "Now choose where it goes."
                : "Tap an item, then where it belongs — or drag it."
              : "All placed. Tap a placed item to take it back."}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">{tray.map((i) => chip(i, false))}</div>
        </div>
      ) : null}
      <div className={clsx("grid gap-3", targets.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {targets.map((target) => {
          const inside = items.filter((i) => pairs[i.id] === target.id);
          const expected = correct ? items.filter((i) => correct[i.id] === target.id && pairs[i.id] !== target.id) : [];
          return (
            <div
              key={target.id}
              role="group"
              aria-label={target.text}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const id = e.dataTransfer.getData("text/plain");
                if (id && !locked) place(id, target.id);
              }}
              onClick={() => picked && !locked && place(picked, target.id)}
              className={clsx(
                "min-h-[88px] rounded-lg p-3 transition-colors",
                picked && !locked
                  ? "cursor-pointer bg-brand-soft outline-dashed outline-[1.5px] -outline-offset-2 outline-[var(--brand)]"
                  : "bg-surface-2 shadow-[inset_0_0_0_1px_var(--line)]",
              )}
            >
              <p className="mb-2 text-support font-semibold">{target.text}</p>
              <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                {inside.map((i) => chip(i, true))}
                {expected.map((i) => (
                  <p key={i.id} className="rounded-md px-3 py-1.5 text-label text-success outline-dashed outline-1 -outline-offset-1 outline-[var(--success)]">
                    Belongs here: {i.text}
                  </p>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------ simulation clock ------------------------------ */

/**
 * Seconds elapsed on a simulation's clock, ticking only while `running`.
 * Pausing (a decision moment) holds the clock where it is.
 */
export function useSimClock(running: boolean, stepMs = 200) {
  const [elapsed, setElapsed] = useState(0);
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!running) {
      last.current = null;
      return;
    }
    const id = setInterval(() => {
      const now = performance.now();
      if (last.current !== null) {
        const delta = (now - last.current) / 1000;
        setElapsed((e) => e + delta);
      }
      last.current = now;
    }, stepMs);
    return () => clearInterval(id);
  }, [running, stepMs]);
  return elapsed;
}

export function ClockBar({ elapsed, duration, label }: { elapsed: number; duration: number; label?: string }) {
  const left = Math.max(0, duration - elapsed);
  const pct = duration ? Math.min(100, (elapsed / duration) * 100) : 0;
  const urgent = left <= Math.min(10, duration * 0.2);
  return (
    <div className="flex items-center gap-3" aria-live="off">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? "Time elapsed"}>
        <div
          className={clsx("h-full rounded-full transition-[width] duration-200 ease-linear", urgent ? "bg-danger" : "bg-brand")}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className={clsx("tnum w-14 text-right text-support font-semibold", urgent ? "text-danger" : "text-muted")}>
        {Math.floor(left / 60)}:{String(Math.floor(left % 60)).padStart(2, "0")}
      </span>
    </div>
  );
}
