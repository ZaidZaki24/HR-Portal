"use client";

import {
  CalendarPlus,
  ListChecks,
  MessageSquarePlus,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { VenetianLoader } from "@/components/loaders/venetian-loader";
import { ProgressRing } from "@/components/visuals/progress-ring";
import { Donut } from "@/components/visuals/weight-donut";
import { formatPercent } from "@/lib/format";
import { measureText, monthText } from "@/lib/kpis";
import {
  alignmentOrder,
  goalHref,
  goalKey,
  goalLabel,
  servesText,
  type Alignment,
  type TheirKpi,
  type YourGoal,
} from "@/lib/organisation";
import { initials } from "@/lib/people";
import { cn } from "@/lib/utils";
import { statusText } from "@/lib/views";

type Load = (personRef: string) => Promise<Alignment | null>;

const STATE_TONE: Record<string, string> = {
  active: "text-success bg-success-tint",
  agreed: "text-success bg-success-tint",
  submitted: "text-warning bg-warning-tint",
  drafted: "text-ink-2 bg-muted",
};

/**
 * Someone's goals against yours (A-85), opened by clicking them in the
 * people graph: how much of their weight sits under your goals, each of
 * their KPIs with its progress (A-84), and lines from each KPI to the goals
 * of yours it serves. Every figure is the backend's; the lines only join
 * what it says is joined, and each KPI says the same in words.
 */
export function AlignmentPanel({
  personRef,
  name,
  canBook,
  load,
  onClose,
}: {
  personRef: string;
  name: string;
  canBook: boolean;
  load: Load;
  onClose: () => void;
}) {
  const [data, setData] = useState<Alignment | null | "loading">("loading");
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    load(personRef).then(
      (found) => live && setData(found),
      () => live && setData(null),
    );
    return () => {
      live = false;
    };
  }, [load, personRef]);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <aside
      aria-label={`How ${name}'s goals link to yours`}
      className="align-panel bg-popover/[0.97] border-border shadow-float @container absolute inset-y-0 right-0 z-40 flex w-full flex-col overflow-y-auto border-l backdrop-blur-xl sm:overflow-hidden lg:w-[min(58rem,80%)]"
    >
      <div className="border-border flex items-center gap-3 border-b px-5 py-4">
        <span
          aria-hidden
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-sm font-extrabold text-white shadow-[var(--shadow-brand)]"
          style={{ backgroundImage: "var(--brand-disc)" }}
          dir="auto"
        >
          {initials(name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-ink-3 text-xs font-semibold">
            Their goals and yours
          </p>
          <h2
            className="truncate text-lg leading-tight font-extrabold tracking-[-0.02em]"
            dir="auto"
          >
            {name}
          </h2>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="text-ink-3 hover:bg-surface-2 hover:text-foreground focus-visible:ring-ring/50 flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 md:size-9"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>

      {/* Phones scroll the whole panel, actions last; wider screens pin them. */}
      <div className="px-5 py-5 sm:flex-1 sm:overflow-y-auto">
        {data === "loading" ? (
          <div className="flex flex-col items-center gap-3 py-16">
            <VenetianLoader label={`Loading ${name}'s goals`} />
            <p className="text-ink-3 text-sm">Loading {name}&apos;s goals…</p>
          </div>
        ) : data === null ? (
          <p
            role="alert"
            className="bg-danger-tint text-danger rounded-2xl px-4 py-3 text-sm"
          >
            Their goals could not be loaded just now. Close this and try again.
          </p>
        ) : (
          <AlignmentBody alignment={data} name={name} />
        )}
      </div>

      <div className="border-border flex flex-wrap gap-2 border-t px-5 py-4">
        <Link
          href={`/?owner=${encodeURIComponent(personRef)}`}
          className="bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 inline-flex h-11 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold text-white outline-none focus-visible:ring-3 md:h-9"
        >
          <ListChecks aria-hidden className="size-4" />
          Open their KPIs
        </Link>
        <Link
          href={`/feedback/new?about=${encodeURIComponent(personRef)}`}
          className="border-border-strong hover:bg-surface-2 focus-visible:ring-ring/50 inline-flex h-11 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 md:h-9"
        >
          <MessageSquarePlus aria-hidden className="size-4" />
          Give feedback
        </Link>
        {canBook ? (
          <Link
            href={`/check-ins/new?employee=${encodeURIComponent(personRef)}`}
            className="border-border-strong hover:bg-surface-2 focus-visible:ring-ring/50 inline-flex h-11 items-center gap-1.5 rounded-lg border px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 md:h-9"
          >
            <CalendarPlus aria-hidden className="size-4" />
            Book a check-in
          </Link>
        ) : null}
      </div>
    </aside>
  );
}

function AlignmentBody({
  alignment,
  name,
}: {
  alignment: Alignment;
  name: string;
}) {
  const theirs = useMemo(() => alignmentOrder(alignment), [alignment]);
  const linkedCount = theirs.filter((kpi) => kpi.feeds.length > 0).length;

  return (
    <>
      <section
        aria-label="Share of their weight under your goals"
        className="relative mb-6 flex flex-col items-center gap-5 overflow-hidden rounded-2xl px-5 py-5 text-white @lg:flex-row @lg:gap-7"
      >
        <span
          aria-hidden
          className="absolute inset-0"
          style={{ backgroundImage: "var(--brand-gradient)" }}
        />
        <span
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(420px 180px at 0% 0%, rgb(255 255 255 / 0.2), transparent 65%)",
          }}
        />
        <Donut
          size={128}
          onBrand
          layered
          className="relative"
          segments={[
            { value: alignment.allocated_percent, tone: "faint" },
            { value: alignment.linked_weight_percent, tone: "white" },
          ]}
        >
          <span className="text-[1.7rem] leading-none font-extrabold tracking-[-0.04em] tabular-nums">
            {alignment.linked_weight_percent}%
          </span>
          <span className="mt-1 text-xs leading-tight font-semibold text-white/90">
            under your goals
          </span>
        </Donut>
        <div className="relative min-w-0 text-center @lg:text-left">
          <p className="text-xl leading-snug font-extrabold tracking-[-0.02em]">
            <span className="tabular-nums">
              {alignment.linked_weight_percent}%
            </span>{" "}
            of <span dir="auto">{name}</span>&apos;s weight sits under your
            goals
          </p>
          <p className="mt-1.5 text-sm font-semibold text-white/90">
            <span className="tabular-nums">{alignment.allocated_percent}%</span>{" "}
            of their 100% is allocated for {alignment.plan_year}.{" "}
            {theirs.length === 0
              ? "They have no KPIs for this plan year yet."
              : `${linkedCount} of their ${theirs.length} ${theirs.length === 1 ? "KPI serves" : "KPIs serve"} your goals.`}
          </p>
        </div>
      </section>

      {theirs.length === 0 ? null : (
        <AlignmentMap theirs={theirs} yours={alignment.yours} />
      )}
      {alignment.yours.length === 0 ? (
        <p className="text-ink-3 mt-4 text-sm">
          You have no goals of your own for {alignment.plan_year} yet, so
          nothing of theirs can sit under them.
        </p>
      ) : null}
    </>
  );
}

type Line = { key: string; kpi: string; goal: string; d: string };

/** Their KPIs on the left, your goals on the right, joined by lines. */
function AlignmentMap({
  theirs,
  yours,
}: {
  theirs: TheirKpi[];
  yours: YourGoal[];
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [hot, setHot] = useState<string | null>(null);

  const measure = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const box = stage.getBoundingClientRect();
    const next: Line[] = [];
    for (const kpi of theirs) {
      const from = stage.querySelector(
        `[data-anchor="their:${CSS.escape(kpi.id)}"]`,
      );
      for (const goal of kpi.feeds) {
        const to = stage.querySelector(
          `[data-anchor="${CSS.escape(goalKey(goal))}"]`,
        );
        if (!from || !to) continue;
        const a = from.getBoundingClientRect();
        const b = to.getBoundingClientRect();
        // Side by side only: on a narrow screen the words say it instead.
        if (b.left < a.right) continue;
        const x1 = a.right - box.left;
        const y1 = a.top + a.height / 2 - box.top;
        const x2 = b.left - box.left;
        const y2 = b.top + b.height / 2 - box.top;
        const bend = (x2 - x1) * 0.55;
        next.push({
          key: `${kpi.id}>${goalKey(goal)}`,
          kpi: kpi.id,
          goal: goalKey(goal),
          d: `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`,
        });
      }
    }
    setLines(next);
  }, [theirs]);

  useLayoutEffect(() => {
    measure();
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [measure]);

  // What the pointer or focus is on, and everything joined to it.
  const lit = useMemo(() => {
    if (!hot) return null;
    const items = new Set<string>([hot]);
    for (const line of lines) {
      if (`their:${line.kpi}` === hot) items.add(line.goal);
      if (line.goal === hot) items.add(`their:${line.kpi}`);
    }
    return items;
  }, [hot, lines]);
  const isHot = (key: string) => (lit ? lit.has(key) : false);
  const follow = (key: string) => ({
    onPointerEnter: () => setHot(key),
    onPointerLeave: () =>
      setHot((current) => (current === key ? null : current)),
    onFocus: () => setHot(key),
    onBlur: () => setHot((current) => (current === key ? null : current)),
  });

  return (
    <div
      ref={stageRef}
      className="align-stage relative grid gap-x-0 gap-y-6 @2xl:grid-cols-[minmax(0,1fr)_6rem_minmax(0,0.8fr)]"
      data-focus={lit ? "true" : "false"}
    >
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 size-full overflow-visible"
      >
        {lines.map((line, index) => {
          const on =
            lit !== null && lit.has(`their:${line.kpi}`) && lit.has(line.goal);
          return (
            <g key={line.key}>
              <path
                d={line.d}
                pathLength={1}
                className="align-link"
                data-hot={on ? "true" : "false"}
                style={{ "--i": index } as React.CSSProperties}
              />
              {on ? <path d={line.d} className="align-flow" /> : null}
            </g>
          );
        })}
      </svg>

      <div className="min-w-0">
        <h3 className="text-ink-3 mb-2 text-xs font-bold tracking-wide uppercase">
          Their KPIs
        </h3>
        <ul className="flex flex-col gap-2.5">
          {theirs.map((kpi, index) => {
            const key = `their:${kpi.id}`;
            const target = measureText(kpi.target, kpi.unit);
            return (
              <li
                key={kpi.id}
                data-anchor={key}
                data-align-item
                data-hot={isHot(key) ? "true" : "false"}
                className="glass stagger-in relative flex gap-3 rounded-2xl border p-3"
                style={{ "--i": index } as React.CSSProperties}
                {...follow(key)}
              >
                <ProgressRing
                  value={kpi.progress_percent}
                  size={54}
                  thickness={4.5}
                  label="Progress"
                />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/kpis/${kpi.id}`}
                    className="focus-visible:ring-ring/50 line-clamp-2 rounded-sm text-sm leading-snug font-bold outline-none hover:underline focus-visible:ring-3"
                    dir="auto"
                  >
                    {kpi.name}
                  </Link>
                  <p className="text-ink-3 truncate text-xs" dir="auto">
                    {kpi.path.length > 0
                      ? kpi.path.join(" › ")
                      : "Its parent is outside your view"}
                  </p>
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 font-bold",
                        STATE_TONE[kpi.status] ?? "text-ink-2 bg-muted",
                      )}
                    >
                      {statusText(kpi.status)}
                    </span>
                    <span className="text-ink-2 bg-muted rounded-full px-2 py-0.5 font-bold tabular-nums">
                      {kpi.weight_percent
                        ? `Weight ${formatPercent(kpi.weight_percent)}`
                        : "Weight not counted yet"}
                    </span>
                  </p>
                  <p className="text-ink-2 mt-1.5 text-xs tabular-nums">
                    {kpi.latest_actual && kpi.latest_period ? (
                      <>
                        <span className="text-foreground font-bold" dir="auto">
                          {measureText(kpi.latest_actual, kpi.unit)}
                        </span>
                        {target ? <> of {target}</> : null} ·{" "}
                        {monthText(kpi.latest_period)}
                      </>
                    ) : target ? (
                      <>Target {target} · no month recorded yet</>
                    ) : (
                      "No month recorded yet"
                    )}
                  </p>
                  <p
                    className={cn(
                      "mt-1.5 text-xs font-semibold",
                      kpi.feeds.length > 0 ? "text-brand-strong" : "text-ink-3",
                    )}
                    dir="auto"
                  >
                    {servesText(kpi)}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <span aria-hidden className="hidden @2xl:block" />

      {yours.length > 0 ? (
        <div className="min-w-0 @2xl:self-center">
          <h3 className="text-ink-3 mb-2 text-xs font-bold tracking-wide uppercase">
            Your goals
          </h3>
          <ul className="flex flex-col gap-2.5">
            {yours.map((goal, index) => {
              const key = goalKey(goal);
              const feeding = theirs.filter((kpi) =>
                kpi.feeds.some((fed) => goalKey(fed) === key),
              ).length;
              return (
                <li
                  key={key}
                  data-anchor={key}
                  data-align-item
                  data-hot={isHot(key) ? "true" : "false"}
                  className="glass stagger-in relative flex items-center gap-3 rounded-2xl border p-3"
                  style={{ "--i": index + 2 } as React.CSSProperties}
                  {...follow(key)}
                >
                  {goal.type === "kpi" ? (
                    <ProgressRing
                      value={goal.progress_percent}
                      size={42}
                      thickness={5}
                      label="Your progress"
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="bg-brand-tint text-brand-strong flex size-[42px] shrink-0 items-center justify-center rounded-full"
                    >
                      {goal.type === "scorecard_line" ? (
                        <ListChecks className="size-4" />
                      ) : (
                        <Users className="size-4" />
                      )}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-ink-3 text-xs font-semibold">
                      {goalLabel(goal)}
                    </p>
                    <Link
                      href={goalHref(goal)}
                      className="focus-visible:ring-ring/50 line-clamp-2 rounded-sm text-sm leading-snug font-bold outline-none hover:underline focus-visible:ring-3"
                      dir="auto"
                    >
                      {goal.name}
                    </Link>
                    <p className="text-ink-2 text-xs tabular-nums">
                      {feeding === 0
                        ? "None of theirs under it"
                        : `${feeding} of theirs under it`}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
