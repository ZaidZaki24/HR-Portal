"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { ArrowRight, Check, Minus, Plus, Quote, Timer, X } from "lucide-react";
import { Textarea } from "@/components/ui";
import type { QuestionAnswer, QuestionOption } from "@/lib/types";
import type { Reveal } from "@/lib/question-scoring";
import { colLetter, resolveCell, cellMatches } from "@/lib/sheet";
import { AssignBoard, CodeBlock, useSimClock } from "./parts";
import { ChoiceFormat, Context, OrderFormat, type FormatProps } from "./formats";
import { StartGate } from "./simulations";
import { DiagramView, SceneView, type MarkState } from "./visual";

/* ==================================================================== *
 * The hands-on and visual formats: reasons alongside answers, reverse
 * questions, sliders, matrices, highlighting, sheets, diagrams, pictures,
 * stories, architecture and the lightning round.
 *
 * Same contract as formats.tsx — controlled by `answer` / `onChange`,
 * showing the reveal once `locked`. Everything that is dragged can also be
 * tapped into place, so each one works with a thumb on a phone.
 * ==================================================================== */

const toggle = (list: string[] = [], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/** How a clickable thing looks: picked before answering; right, wrong or missed after. */
function markOf(id: string, picked: string[] = [], reveal: Reveal | null, keyIds?: string[]): MarkState {
  if (!reveal) return picked.includes(id) ? "picked" : undefined;
  const want = keyIds ?? [];
  if (picked.includes(id)) return want.includes(id) ? "right" : "wrong";
  return want.includes(id) ? "missed" : undefined;
}

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="mb-2.5 text-label text-subtle">{children}</p>;
}

function ModelAnswer({ text, label = "A strong answer" }: { text?: string; label?: string }) {
  if (!text) return null;
  return (
    <div className="mt-3 rounded-lg bg-sunken px-4 py-3">
      <p className="text-label font-semibold text-muted">{label}</p>
      <p className="mt-1 text-support leading-relaxed">{text}</p>
    </div>
  );
}

/** The written "why" that goes with an answer. */
function JustifyBox({ item, answer, onChange, reveal, locked }: FormatProps) {
  const prompt = item.assets?.justify;
  if (!prompt) return null;
  return (
    <div data-q="panel" className="mx-auto max-w-3xl rounded-2xl bg-surface-2 p-4 shadow-[inset_0_0_0_1px_var(--line)]">
      <label htmlFor={`why-${item.id}`} className="mb-2 flex items-center gap-2 text-support font-semibold">
        <Quote size={14} className="text-brand" aria-hidden /> {prompt}
      </label>
      <Textarea
        id={`why-${item.id}`}
        rows={3}
        value={answer.text ?? ""}
        disabled={locked}
        onChange={(e) => onChange({ ...answer, text: e.target.value })}
        placeholder="One or two lines…"
      />
      <ModelAnswer text={reveal?.modelAnswer} label="A strong reason" />
    </div>
  );
}

/* ----------------------- answers with a reason ----------------------- */

export function OddOneOutFormat(props: FormatProps) {
  return (
    <div className="space-y-5">
      <ChoiceFormat {...props} />
      <JustifyBox {...props} />
    </div>
  );
}

export function RankFormat(props: FormatProps) {
  return (
    <div className="space-y-5">
      <OrderFormat {...props} />
      <JustifyBox {...props} />
    </div>
  );
}

/* --------------------------- reverse question --------------------------- */

export function ReverseFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div data-q="panel" className="relative overflow-hidden rounded-2xl bg-brand px-6 py-6 text-onbrand shadow-lg">
        <p className="text-label font-semibold uppercase tracking-[0.1em] opacity-80">The answer</p>
        <p className="mt-2 text-title font-semibold leading-snug">{item.assets?.statement}</p>
        <Quote size={88} className="pointer-events-none absolute -bottom-4 -right-3 opacity-15" aria-hidden />
      </div>
      <div data-q="panel">
        <label htmlFor={`rq-${item.id}`} className="mb-2 block text-support font-semibold">
          What was the question? Describe the situation it answers.
        </label>
        <Textarea
          id={`rq-${item.id}`}
          rows={5}
          value={answer.text ?? ""}
          disabled={locked}
          onChange={(e) => onChange({ ...answer, text: e.target.value })}
          placeholder="Write the question, with enough detail that this is clearly the right answer…"
        />
        <ModelAnswer text={reveal?.modelAnswer} label="A question that fits" />
      </div>
    </div>
  );
}

/* ------------------------------ code fill ------------------------------ */

export function CodeFillFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const code = item.assets?.code;
  const chosen = answer.selected?.[0];
  const [held, setHeld] = useState<string | null>(null);
  const place = (id: string) => {
    onChange({ ...answer, selected: [id] });
    setHeld(null);
  };
  const chosenText = item.options.find((o) => o.id === chosen)?.text;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div
        onDragOver={(e) => !locked && e.preventDefault()}
        onDrop={(e) => {
          const id = e.dataTransfer.getData("text/plain");
          if (id && !locked) place(id);
        }}
        onClick={() => held && !locked && place(held)}
        className={clsx("rounded-lg transition-shadow", held && !locked && "cursor-pointer shadow-[0_0_0_3px_var(--brand)]")}
      >
        {code ? <CodeBlock language={code.language} lines={code.lines} blankLine={code.blankLine} blankText={chosenText} /> : null}
      </div>
      <div>
        <Hint>{locked ? "The pieces" : held ? "Now tap the code to drop it into the gap." : "Drag a piece into the gap — or tap it, then tap the code."}</Hint>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {item.options.map((o) => {
            const isRight = reveal?.correct.includes(o.id);
            const state = reveal ? (o.id === chosen ? (isRight ? "right" : "wrong") : isRight ? "missed" : undefined) : o.id === chosen ? "in" : held === o.id ? "held" : undefined;
            return (
              <button
                key={o.id}
                type="button"
                data-q="card"
                draggable={!locked}
                onDragStart={(e) => e.dataTransfer.setData("text/plain", o.id)}
                disabled={locked}
                onClick={() => setHeld(held === o.id ? null : o.id)}
                className={clsx(
                  "q-press flex items-center gap-2 rounded-lg px-3 py-2.5 text-left font-mono text-[13px] transition-colors disabled:cursor-default",
                  state === "right"
                    ? "bg-success-soft shadow-[inset_0_0_0_1.5px_var(--success)]"
                    : state === "wrong"
                      ? "bg-danger-soft shadow-[inset_0_0_0_1.5px_var(--danger)]"
                      : state === "missed"
                        ? "bg-surface shadow-[inset_0_0_0_1.5px_var(--success)]"
                        : state === "in"
                          ? "bg-sunken text-subtle line-through decoration-transparent shadow-[inset_0_0_0_1px_var(--line)]"
                          : state === "held"
                            ? "bg-brand-soft shadow-[inset_0_0_0_1.5px_var(--brand)]"
                            : "cursor-grab bg-[#0f1117] text-[#e6e6ef] hover:shadow-[0_0_0_2px_var(--brand)]",
                )}
              >
                <span className="flex-1 whitespace-pre-wrap break-all">{o.text}</span>
                {state === "in" ? <span className="font-sans text-label text-brand">in the gap</span> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- estimate ------------------------------- */

const fmt = (n: number, step: number) => {
  const decimals = step < 1 ? Math.min(3, String(step).split(".")[1]?.length ?? 1) : 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
};

export function EstimateFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const e = item.assets?.estimate;
  if (!e) return null;
  const value = answer.value;
  const set = (v: number) => onChange({ ...answer, value: Math.min(e.max, Math.max(e.min, Math.round(v / e.step) * e.step)) });
  const pct = (v: number) => ((v - e.min) / (e.max - e.min)) * 100;
  const target = reveal?.key?.target;
  const tol = reveal?.key?.tolerance ?? 0;
  const close = target !== undefined && value !== undefined && Math.abs(value - target) <= tol;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <Context item={item} />
      <div data-q="panel" className="rounded-2xl bg-surface-2 p-5 shadow-[inset_0_0_0_1px_var(--line)]">
        <p className="text-support font-semibold">{e.label}</p>
        <p className={clsx("mt-3 text-center text-[2.6rem] font-bold leading-none tracking-tight tnum", value === undefined && "text-subtle")}>
          {value === undefined ? "—" : fmt(value, e.step)}
          <span className="ml-1.5 text-title font-semibold text-muted">{e.unit}</span>
        </p>
        <div className="relative mt-6">
          {target !== undefined ? (
            <span
              className="absolute -top-6 -translate-x-1/2 whitespace-nowrap rounded-pill bg-success px-2 py-0.5 text-[11px] font-semibold text-white"
              style={{ left: `${pct(target)}%` }}
            >
              Answer {fmt(target, e.step)}
            </span>
          ) : null}
          {target !== undefined && tol ? (
            <span
              className="absolute top-1/2 h-3 -translate-y-1/2 rounded-full bg-success/25"
              style={{ left: `${pct(Math.max(e.min, target - tol))}%`, width: `${pct(Math.min(e.max, target + tol)) - pct(Math.max(e.min, target - tol))}%` }}
              aria-hidden
            />
          ) : null}
          <input
            type="range"
            aria-label={e.label}
            min={e.min}
            max={e.max}
            step={e.step}
            value={value ?? (e.min + e.max) / 2}
            disabled={locked}
            onChange={(ev) => set(Number(ev.target.value))}
            className={clsx("q-range relative w-full", value === undefined && "opacity-60")}
          />
        </div>
        <div className="mt-1 flex justify-between text-label text-subtle tnum">
          <span>
            {fmt(e.min, e.step)} {e.unit}
          </span>
          <span>
            {fmt(e.max, e.step)} {e.unit}
          </span>
        </div>
        {!locked ? (
          <div className="mt-4 flex items-center justify-center gap-3">
            <button type="button" onClick={() => set((value ?? (e.min + e.max) / 2) - e.step)} aria-label="Decrease" className="q-press grid h-10 w-10 place-items-center rounded-full bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]">
              <Minus size={16} />
            </button>
            <span className="text-label text-subtle">{value === undefined ? "Drag the slider to set your estimate" : "Fine-tune"}</span>
            <button type="button" onClick={() => set((value ?? (e.min + e.max) / 2) + e.step)} aria-label="Increase" className="q-press grid h-10 w-10 place-items-center rounded-full bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]">
              <Plus size={16} />
            </button>
          </div>
        ) : target !== undefined ? (
          <p className={clsx("mt-4 rounded-lg px-3 py-2 text-center text-support font-semibold", close ? "bg-success-soft text-success" : "bg-sunken")}>
            {close ? "Within the margin — full marks." : `The answer is ${fmt(target, e.step)} ${e.unit}; within ±${fmt(tol, e.step)} earns full marks.`}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ---------------------------- priority matrix ---------------------------- */

export function MatrixFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const m = item.assets?.matrix;
  if (!m) return null;
  // Laid out as on a whiteboard: high on the vertical axis at the top, high on the horizontal on the right.
  const quadrants: QuestionOption[] = [
    { id: "lh", text: `${m.y.high} · ${m.x.low}` },
    { id: "hh", text: `${m.y.high} · ${m.x.high}` },
    { id: "ll", text: `${m.y.low} · ${m.x.low}` },
    { id: "hl", text: `${m.y.low} · ${m.x.high}` },
  ];
  return (
    <div className="mx-auto max-w-4xl">
      <div className="flex gap-2">
        <div className="hidden w-6 shrink-0 items-center justify-center sm:flex" aria-hidden>
          <span className="-rotate-90 whitespace-nowrap text-label font-semibold uppercase tracking-[0.08em] text-subtle">
            {m.y.label} ↑
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <AssignBoard
            items={item.assets?.items ?? []}
            targets={quadrants}
            pairs={answer.pairs ?? {}}
            onChange={(pairs) => onChange({ ...answer, pairs })}
            locked={locked}
            correct={reveal?.key?.pairs}
          />
          <p className="mt-2 text-center text-label font-semibold uppercase tracking-[0.08em] text-subtle" aria-hidden>
            {m.x.label} →
          </p>
        </div>
      </div>
    </div>
  );
}

/* --------------------------- highlight mistakes --------------------------- */

export function HighlightFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const p = item.assets?.passage;
  if (!p) return null;
  const picked = answer.selected ?? [];
  const pick = (id: string) => !locked && onChange({ ...answer, selected: toggle(picked, id) });
  const sentence = (s: QuestionOption, i: number) => {
    const state = markOf(s.id, picked, reveal, reveal?.key?.lines);
    return (
      <button
        key={s.id}
        type="button"
        data-q="row"
        disabled={locked}
        onClick={() => pick(s.id)}
        aria-pressed={picked.includes(s.id)}
        className={clsx(
          "rounded-[4px] px-0.5 text-left transition-colors disabled:cursor-default",
          p.kind === "policy" ? "flex w-full gap-3 px-3 py-2" : "inline",
          state === "picked"
            ? "bg-[color-mix(in_srgb,var(--gold)_45%,transparent)] underline decoration-[var(--gold)] decoration-2 underline-offset-4"
            : state === "right"
              ? "bg-success-soft underline decoration-[var(--success)] decoration-2 underline-offset-4"
              : state === "wrong"
                ? "bg-danger-soft line-through decoration-[var(--danger)]"
                : state === "missed"
                  ? "underline decoration-[var(--success)] decoration-wavy decoration-2 underline-offset-4"
                  : !locked && "hover:bg-[color-mix(in_srgb,var(--gold)_18%,transparent)]",
        )}
      >
        {p.kind === "policy" ? <span className="tnum shrink-0 text-label font-semibold text-subtle">{i + 1}.</span> : null}
        <span>{s.text}</span>{" "}
      </button>
    );
  };
  return (
    <div className="mx-auto max-w-3xl">
      <Hint>{locked ? "Underlined in green: the mistakes." : "Tap each sentence that is wrong — it lights up like a highlighter. Tap again to clear."}</Hint>
      <article data-q="panel" className="overflow-hidden rounded-2xl bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)]">
        <header className="border-b border-line bg-surface-2 px-5 py-3">
          {p.kind === "email" || p.kind === "message" ? (
            <>
              {p.from ? <p className="text-label text-subtle">From: <span className="font-semibold text-fg">{p.from}</span></p> : null}
              <p className="text-support font-semibold">{p.title}</p>
            </>
          ) : (
            <p className="text-support font-semibold">{p.title}</p>
          )}
        </header>
        <div className={clsx("px-3 py-4 text-body leading-[1.95] sm:px-5", p.kind === "policy" ? "space-y-1" : "")}>
          {p.sentences.map(sentence)}
        </div>
      </article>
    </div>
  );
}

/* ------------------------------ spreadsheet ------------------------------ */

export function SheetFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const sheet = item.assets?.sheet;
  if (!sheet) return null;
  const inputs = answer.cells ?? {};
  const set = (ref: string, v: string) => onChange({ ...answer, cells: { ...inputs, [ref]: v } });
  return (
    <div className="mx-auto max-w-4xl">
      <Hint>Type a value or a formula (start with =, e.g. =C2-B2 or =SUM(B2:B4)) in the highlighted cells.</Hint>
      <div data-q="panel" className="overflow-hidden rounded-xl shadow-[inset_0_0_0_1px_var(--line-strong)]">
        <p className="border-b border-line bg-surface-2 px-4 py-2.5 text-support font-semibold">{sheet.title}</p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-support">
            <thead>
              <tr className="bg-sunken text-label text-subtle">
                <th className="w-9 border-b border-r border-line px-2 py-1 font-medium" aria-label="Row" />
                {sheet.columns.map((_, c) => (
                  <th key={c} className="border-b border-r border-line px-2 py-1 font-medium">
                    {colLetter(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border-b border-r border-line bg-sunken px-2 text-center text-label text-subtle tnum">1</td>
                {sheet.columns.map((title, c) => (
                  <td key={c} className="border-b border-r border-line bg-surface-2 px-3 py-2 font-semibold">
                    {title}
                  </td>
                ))}
              </tr>
              {sheet.rows.map((row, r) => (
                <tr key={r}>
                  <td className="border-b border-r border-line bg-sunken px-2 text-center text-label text-subtle tnum">{r + 2}</td>
                  {row.map((value, c) => {
                    const ref = `${colLetter(c)}${r + 2}`;
                    if (!sheet.inputs.includes(ref)) {
                      return (
                        <td key={c} className="border-b border-r border-line px-3 py-2 tnum">
                          {value}
                        </td>
                      );
                    }
                    const typed = inputs[ref] ?? "";
                    const resolved = typed ? resolveCell(sheet, inputs, ref) : null;
                    const accepted = reveal?.key?.cells?.[ref];
                    const ok = accepted ? cellMatches(resolved, accepted) : undefined;
                    return (
                      <td key={c} className="min-w-[120px] border-b border-r border-line p-1">
                        <input
                          aria-label={`Cell ${ref}`}
                          value={typed}
                          disabled={locked}
                          onChange={(e) => set(ref, e.target.value)}
                          placeholder={ref}
                          className={clsx(
                            "w-full rounded-md px-2 py-1.5 font-mono text-[13px] outline-none",
                            ok === true
                              ? "bg-success-soft shadow-[inset_0_0_0_1.5px_var(--success)]"
                              : ok === false
                                ? "bg-danger-soft shadow-[inset_0_0_0_1.5px_var(--danger)]"
                                : "bg-brand-soft/60 shadow-[inset_0_0_0_1.5px_var(--brand)] focus:bg-surface",
                          )}
                        />
                        {typed.trim().startsWith("=") ? (
                          <span className="mt-0.5 block px-1 text-[11px] text-subtle tnum">
                            = {typeof resolved === "number" ? +resolved.toFixed(4) : "can't work that out"}
                          </span>
                        ) : null}
                        {ok === false && accepted ? <span className="mt-0.5 block px-1 text-[11px] font-semibold text-success">Expected {accepted[0]}</span> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- diagrams ------------------------------- */

export function DiagramLabelFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const diagram = item.assets?.diagram;
  const chips = item.assets?.items ?? [];
  const pairs = answer.pairs ?? {};
  const [held, setHeld] = useState<string | null>(null);
  if (!diagram) return null;
  const placedChips = new Set(Object.values(pairs));
  const place = (node: string, chip: string) => {
    const next: Record<string, string> = {};
    // A label sits in one box only.
    for (const [k, v] of Object.entries(pairs)) if (v !== chip && k !== node) next[k] = v;
    next[node] = chip;
    onChange({ ...answer, pairs: next });
    setHeld(null);
  };
  const clear = (node: string) => {
    const next = { ...pairs };
    delete next[node];
    onChange({ ...answer, pairs: next });
  };
  const key = reveal?.key?.pairs;
  return (
    <div className="space-y-4">
      {!locked ? (
        <div className="rounded-lg bg-sunken p-3">
          <Hint>{held ? "Now tap the empty box it belongs in." : "Drag each label onto its box — or tap a label, then the box. One label is spare."}</Hint>
          <div className="flex flex-wrap gap-2">
            {chips.map((c) => (
              <button
                key={c.id}
                type="button"
                data-q="card"
                draggable
                onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)}
                onClick={() => setHeld(held === c.id ? null : c.id)}
                aria-pressed={held === c.id}
                className={clsx(
                  "q-press rounded-pill px-3.5 py-2 text-support font-semibold transition-colors",
                  held === c.id
                    ? "bg-brand text-onbrand"
                    : placedChips.has(c.id)
                      ? "bg-surface text-subtle shadow-[inset_0_0_0_1px_var(--line)]"
                      : "cursor-grab bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)] hover:shadow-[inset_0_0_0_1.5px_var(--brand)]",
                )}
              >
                {c.text}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <DiagramView
        diagram={diagram}
        slotActive={Boolean(held)}
        slotText={(id) => chips.find((c) => c.id === pairs[id])?.text}
        stateOf={(id) => (key && id in key ? (pairs[id] === key[id] ? "right" : "wrong") : undefined)}
        onNodeClick={(id) => {
          if (locked) return;
          if (held) place(id, held);
          else if (pairs[id]) clear(id);
        }}
        onSlotDrop={locked ? undefined : place}
      />
      {key ? (
        <ul className="space-y-1 text-support">
          {Object.entries(key)
            .filter(([node, chip]) => pairs[node] !== chip)
            .map(([node, chip]) => (
              <li key={node} className="flex items-center gap-2">
                <Check size={14} className="text-success" aria-hidden />
                <span>
                  {chips.find((c) => c.id === pairs[node])?.text ? <s className="text-subtle">{chips.find((c) => c.id === pairs[node])?.text}</s> : "Empty box"} →{" "}
                  <strong>{chips.find((c) => c.id === chip)?.text}</strong>
                </span>
              </li>
            ))}
        </ul>
      ) : null}
    </div>
  );
}

export function DiagramClickFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const diagram = item.assets?.diagram;
  if (!diagram) return null;
  const picked = answer.selected ?? [];
  return (
    <div className="space-y-3">
      <Hint>{locked ? "Green is the answer." : "Click the box (or boxes) that answer the question. Click again to clear."}</Hint>
      <DiagramView
        diagram={diagram}
        clickable={!locked}
        stateOf={(id) => markOf(id, picked, reveal, reveal?.key?.lines)}
        onNodeClick={(id) => !locked && onChange({ ...answer, selected: toggle(picked, id) })}
      />
    </div>
  );
}

export function ArchitectureFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const diagram = item.assets?.diagram;
  if (!diagram) return null;
  const picked = answer.selected ?? [];
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
      <div className="space-y-2">
        <Hint>
          <span className="font-semibold text-fg">Step 1.</span> Click the weak component.
        </Hint>
        <DiagramView
          diagram={diagram}
          clickable={!locked}
          stateOf={(id) => markOf(id, picked, reveal, reveal?.key?.lines)}
          onNodeClick={(id) => !locked && onChange({ ...answer, selected: toggle(picked, id) })}
        />
      </div>
      <div>
        <Hint>
          <span className="font-semibold text-fg">Step 2.</span> Choose the fix.
        </Hint>
        <div className="space-y-2">
          {item.options.map((o) => {
            const chosen = answer.fix === o.id;
            const right = reveal?.correct.includes(o.id);
            return (
              <button
                key={o.id}
                type="button"
                data-q="card"
                data-q-state={reveal ? (right ? "right" : chosen ? "wrong" : undefined) : undefined}
                disabled={locked}
                onClick={() => onChange({ ...answer, fix: o.id })}
                className={clsx(
                  "q-press flex w-full items-start gap-2.5 rounded-xl px-4 py-3 text-left text-support transition-colors disabled:cursor-default",
                  reveal && right
                    ? "bg-success-soft shadow-[inset_0_0_0_1.5px_var(--success)]"
                    : reveal && chosen
                      ? "bg-danger-soft shadow-[inset_0_0_0_1.5px_var(--danger)]"
                      : chosen
                        ? "bg-brand-soft shadow-[inset_0_0_0_1.5px_var(--brand)]"
                        : "bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)] hover:shadow-[inset_0_0_0_1.5px_var(--brand)]",
                )}
              >
                <span className="flex-1">{o.text}</span>
                {reveal && right ? <Check size={15} className="mt-0.5 text-success" aria-label="right" /> : null}
                {reveal && chosen && !right ? <X size={15} className="mt-0.5 text-danger" aria-label="wrong" /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- pictures ------------------------------- */

export function PictureFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const scene = item.assets?.scene;
  if (!scene) return null;
  const picked = answer.selected ?? [];
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <Hint>{locked ? "Green rings are the answer." : "Tap everything in the picture the question asks for. Tap again to clear."}</Hint>
      <SceneView
        scene={scene}
        locked={locked}
        stateOf={(id) => markOf(id, picked, reveal, reveal?.key?.lines)}
        onPick={(id) => !locked && onChange({ ...answer, selected: toggle(picked, id) })}
      />
    </div>
  );
}

/* -------------------------------- stories -------------------------------- */

export function StoryFormat({ item, answer, onChange, reveal, locked }: FormatProps) {
  const story = item.assets?.story;
  const qs = item.assets?.subQuestions ?? [];
  if (!story) return null;
  const moment = answer.selected?.[0];
  const prompt = (kind: string) => qs.find((q) => q.kind === kind)?.prompt ?? "";
  const factAccepted = reveal?.key?.answers?.fact;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <article data-q="panel" className="rounded-2xl bg-surface p-5 shadow-[inset_0_0_0_1px_var(--line-strong)]">
        <p className="text-label font-semibold uppercase tracking-[0.08em] text-subtle">A story</p>
        <h3 className="mt-1 text-heading">{story.title}</h3>
        <div className="mt-3 space-y-2">
          {story.paragraphs.map((p, i) => {
            const state = markOf(p.id, moment ? [moment] : [], reveal, reveal?.key?.lines);
            return (
              <button
                key={p.id}
                type="button"
                data-q="row"
                disabled={locked}
                onClick={() => onChange({ ...answer, selected: [p.id] })}
                aria-pressed={moment === p.id}
                className={clsx(
                  "flex w-full gap-3 rounded-xl px-3 py-2.5 text-left text-body leading-relaxed transition-colors disabled:cursor-default",
                  state === "picked"
                    ? "bg-brand-soft shadow-[inset_3px_0_0_var(--brand)]"
                    : state === "right"
                      ? "bg-success-soft shadow-[inset_3px_0_0_var(--success)]"
                      : state === "wrong"
                        ? "bg-danger-soft shadow-[inset_3px_0_0_var(--danger)]"
                        : state === "missed"
                          ? "shadow-[inset_3px_0_0_var(--success)]"
                          : !locked && "hover:bg-sunken",
                )}
              >
                <span className="tnum mt-0.5 text-label font-semibold text-subtle">{i + 1}</span>
                <span>{p.text}</span>
              </button>
            );
          })}
        </div>
      </article>

      <div className="space-y-3">
        <section data-q="card" className="rounded-2xl bg-surface-2 p-4 shadow-[inset_0_0_0_1px_var(--line)]">
          <p className="text-label font-semibold text-brand">Question 1</p>
          <p className="mt-0.5 text-support font-semibold">{prompt("moment")}</p>
          <p className={clsx("mt-2 text-support", moment ? "text-fg" : "text-subtle")}>
            {moment ? `You chose paragraph ${story.paragraphs.findIndex((p) => p.id === moment) + 1}.` : "Tap a paragraph in the story."}
          </p>
        </section>
        <section data-q="card" className="rounded-2xl bg-surface-2 p-4 shadow-[inset_0_0_0_1px_var(--line)]">
          <label htmlFor={`fact-${item.id}`} className="block">
            <span className="text-label font-semibold text-brand">Question 2</span>
            <span className="mt-0.5 block text-support font-semibold">{prompt("fact")}</span>
          </label>
          <input
            id={`fact-${item.id}`}
            value={answer.texts?.fact ?? ""}
            disabled={locked}
            onChange={(e) => onChange({ ...answer, texts: { ...(answer.texts ?? {}), fact: e.target.value } })}
            className="mt-2 w-full rounded-md bg-surface px-3 py-2 text-support shadow-[inset_0_0_0_1.5px_var(--line-strong)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--brand)]"
            placeholder="Type the answer"
          />
          {factAccepted ? <p className="mt-1.5 text-label">Accepted: <strong>{factAccepted[0]}</strong></p> : null}
        </section>
        <section data-q="card" className="rounded-2xl bg-surface-2 p-4 shadow-[inset_0_0_0_1px_var(--line)]">
          <label htmlFor={`say-${item.id}`} className="block">
            <span className="text-label font-semibold text-brand">Question 3</span>
            <span className="mt-0.5 block text-support font-semibold">{prompt("written")}</span>
          </label>
          <Textarea
            id={`say-${item.id}`}
            rows={3}
            value={answer.text ?? ""}
            disabled={locked}
            onChange={(e) => onChange({ ...answer, text: e.target.value })}
            placeholder="One or two sentences…"
            className="mt-2"
          />
          <ModelAnswer text={reveal?.modelAnswer} />
        </section>
      </div>
    </div>
  );
}

/* ---------------------------- lightning round ---------------------------- */

export function LightningSim({ item, answer, onChange, reveal, locked, onComplete }: FormatProps) {
  const rounds = item.assets?.rounds ?? [];
  const secs = item.assets?.secondsPerRound ?? 10;
  const [started, setStarted] = useState(locked);
  const [index, setIndex] = useState(0);
  const [roundStart, setRoundStart] = useState(0);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef<QuestionAnswer>(answer);
  latest.current = answer;
  const finished = index >= rounds.length;
  const elapsed = useSimClock(started && !locked && !finished, 100);
  const left = Math.max(0, secs - (elapsed - roundStart));
  const done = useRef(false);

  const commit = () => {
    const round = rounds[index];
    if (!round) return;
    const next: QuestionAnswer = { ...latest.current, texts: { ...(latest.current.texts ?? {}), [round.id]: draft.trim() } };
    onChange(next);
    setDraft("");
    setRoundStart(elapsed);
    const n = index + 1;
    setIndex(n);
    if (n >= rounds.length && !done.current) {
      done.current = true;
      onComplete?.(next);
    }
  };

  // The clock ran out: whatever is typed is the answer.
  useEffect(() => {
    if (!started || locked || finished || left > 0) return;
    commit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left <= 0]);

  useEffect(() => {
    if (started && !finished) input.current?.focus();
  }, [started, index, finished]);

  if (!started) {
    return (
      <StartGate
        icon={<Timer size={20} />}
        title="Lightning round"
        detail={`${rounds.length} questions, ${secs} seconds each. Type the answer and press Enter — when the ring runs out, it moves on.`}
        seconds={rounds.length * secs}
        onStart={() => setStarted(true)}
      />
    );
  }

  if (locked || finished) {
    return (
      <ol className="mx-auto max-w-2xl space-y-2">
        {rounds.map((r, i) => {
          const typed = answer.texts?.[r.id];
          const accepted = reveal?.key?.answers?.[r.id];
          const ok = accepted ? accepted.some((a) => a.trim().toLowerCase() === (typed ?? "").trim().toLowerCase()) : undefined;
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
                {typed ? <span className="font-mono">{typed}</span> : <em className="text-muted">no answer</em>}
                {ok === false && accepted ? <span className="ml-2 font-semibold text-success">→ {accepted[0]}</span> : null}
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
  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-4 flex items-center justify-center gap-1.5" aria-label={`Question ${index + 1} of ${rounds.length}`}>
        {rounds.map((r, i) => (
          <span key={r.id} className={clsx("h-2 rounded-full transition-all duration-300", i < index ? "w-6 bg-brand" : i === index ? "w-10 bg-ai" : "w-6 bg-sunken")} />
        ))}
      </div>
      <form
        key={round.id}
        onSubmit={(e) => {
          e.preventDefault();
          commit();
        }}
        className="q-pop rounded-2xl bg-surface p-6 text-center shadow-lg ring-1 ring-[var(--line-strong)]"
      >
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
        <div className="mx-auto mt-5 flex max-w-sm gap-2">
          <input
            ref={input}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="Your answer"
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl bg-surface-2 px-4 py-3 text-center text-body font-semibold shadow-[inset_0_0_0_1.5px_var(--line-strong)] outline-none focus:shadow-[inset_0_0_0_2px_var(--ai)]"
            placeholder="Type & press Enter"
          />
          <button type="submit" aria-label="Next" className="q-press grid w-12 place-items-center rounded-xl bg-ai text-white">
            <ArrowRight size={18} />
          </button>
        </div>
      </form>
    </div>
  );
}
