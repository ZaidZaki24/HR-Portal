import React from "react";
import { useLanguage } from "../i18n.js";

const FALLBACK_PHASES = [
  { key: "why", label: "Departure Driver", done: 0, total: 1 },
  { key: "work", label: "The Work & Role", done: 0, total: 1 },
  { key: "people", label: "People & Team", done: 0, total: 1 },
  { key: "growth", label: "Growth & Rewards", done: 0, total: 1 },
  { key: "next", label: "Future & Goodwill", done: 0, total: 1 }
];

/**
 * StoryProgress: Minimalist progress rail along top of interview pane.
 * Features:
 * - Active phase badge (e.g. "DEPARTURE DRIVER")
 * - 5 segmented pill progress bars representing interview phases
 * - "X of 14 topics" counter. Topics, not questions: one question usually covers
 *   two or three topics, so a question number here would jump and mislead.
 */
export default function StoryProgress({ progress }) {
  const { lang, t } = useLanguage();
  // English keeps the labels the backend sends; other languages name the phases by key
  const label = p => (t.phases && t.phases[p.key]) || p.label;
  const [count, rest] = t.topicsOf(Math.min(progress?.done ?? 0, progress?.total || 14), progress?.total || 14);
  const phases = progress?.phases?.length ? progress.phases : FALLBACK_PHASES;
  const done = progress?.done ?? 0;
  const total = progress?.total ?? 14;

  const active =
    phases.find(p => (p.done || 0) < (p.total || 0)) || phases[phases.length - 1] || null;

  return (
    <div
      className="absolute inset-x-0 top-0 z-[5] flex items-center justify-between gap-4 px-[clamp(22px,4.5vw,60px)] pt-6"
      role="progressbar"
      aria-label="Interview progress"
      aria-valuemin={0}
      aria-valuemax={total || undefined}
      aria-valuenow={done}
      lang={lang}
      dir={t.dir}
    >
      <div className="jw-glass inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5">
        <span className="jw-dot h-1.5 w-1.5 rounded-full" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#760a4e]">{(active && label(active)) || t.interview}</span>
      </div>

      <div className="flex max-w-xs flex-1 items-center gap-1.5">
        {phases.map((p, i) => {
          const phaseTotal = Math.max(1, Number(p.total) || 1);
          const phaseDone = Math.max(0, Math.min(Number(p.done) || 0, phaseTotal));
          const isActive = active && (p.key || i) === (active.key || i);
          const isComplete = phaseDone >= phaseTotal;
          const pct = Math.round((phaseDone / phaseTotal) * 100);

          return (
            <div
              key={p.key || p.label || i}
              className={`h-1.5 flex-1 overflow-hidden rounded-full ${isActive ? "bg-[#960e42]/15" : "bg-[#760a4e]/10"}`}
              title={`${label(p)}: ${phaseDone}/${phaseTotal}`}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-700 ${isComplete ? "bg-[#760a4e]" : "jw-progress"}`}
                style={{ width: isComplete ? "100%" : isActive ? `${Math.max(15, pct)}%` : `${pct}%` }}
              />
            </div>
          );
        })}
      </div>

      <div className="jw-dark-pill shrink-0 rounded-full px-3 py-1.5 text-[11px] font-medium text-white/70">
        <span><b className="font-bold text-white">{count}</b>{rest}</span>
      </div>
    </div>
  );
}
