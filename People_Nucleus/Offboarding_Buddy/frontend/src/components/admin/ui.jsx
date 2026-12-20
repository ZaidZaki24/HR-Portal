import React, { useEffect, useState } from "react";
import { animate, motion, useReducedMotion } from "framer-motion";
import { getInitials } from "./derive.js";

/* ---- motion ---------------------------------------------------------------- */

export const EASE = [0.16, 1, 0.3, 1];

export const gridVariants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07 } }
};

export const itemVariants = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE } }
};

/** Counts from 0 to `target` once on mount (and again if the target changes). */
export function useCountUp(target, { duration = 1.1, decimals = 0 } = {}) {
  const reduce = useReducedMotion();
  const end = Number(target) || 0;
  const [value, setValue] = useState(reduce ? end : 0);

  useEffect(() => {
    if (reduce) {
      setValue(end);
      return undefined;
    }
    const controls = animate(0, end, {
      duration,
      ease: EASE,
      onUpdate: v => setValue(v)
    });
    return () => controls.stop();
  }, [end, duration, reduce]);

  return decimals ? value.toFixed(decimals) : Math.round(value);
}

export function CountUp({ value, decimals = 0, prefix = "", suffix = "", signed = false }) {
  const v = useCountUp(value, { decimals });
  const n = Number(v);
  const sign = signed && n > 0 ? "+" : "";
  return (
    <span className="tabular-nums">
      {prefix}
      {sign}
      {v}
      {suffix}
    </span>
  );
}

/* ---- surfaces -------------------------------------------------------------- */

/** The soft colour field behind the console that the glass surfaces frost over. */
export function GlassField() {
  return (
    <div className="glass-field pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#EEF0F4]" aria-hidden="true">
      <span className="glass-field-blob -left-40 -top-40 h-[620px] w-[620px] bg-ember-300/45" />
      <span className="glass-field-blob -right-32 top-[12%] h-[560px] w-[560px] bg-sky-300/35" />
      <span className="glass-field-blob bottom-[-18%] left-[22%] h-[640px] w-[640px] bg-rose-300/30" />
      <span className="glass-field-blob bottom-[-10%] right-[6%] h-[460px] w-[460px] bg-amber-200/45" />
    </div>
  );
}

/** White bento card: staggered entrance + hover lift. */
export function Card({ className = "", children, onClick, as = "div", lift = true, ...rest }) {
  const Comp = motion[as] || motion.div;
  return (
    <Comp
      variants={itemVariants}
      whileHover={lift ? { y: -4, transition: { duration: 0.2 } } : undefined}
      onClick={onClick}
      className={`glass glass-hover rounded-2xl p-6 ${className}`}
      {...rest}
    >
      {children}
    </Comp>
  );
}

export function CardHeader({ title, subtitle, action, eyebrow }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && <Label className="mb-1.5 block">{eyebrow}</Label>}
        <h3 className="text-base font-semibold text-zinc-800">{title}</h3>
        {subtitle && <p className="mt-0.5 text-sm text-zinc-400">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Label({ children, className = "" }) {
  return <span className={`text-xs font-medium uppercase tracking-wider text-zinc-400 ${className}`}>{children}</span>;
}

/* ---- semantic bits --------------------------------------------------------- */

const DOT = {
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  ember: "bg-ember-500",
  zinc: "bg-zinc-400"
};

export function StatusDot({ tone = "zinc", className = "" }) {
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${DOT[tone] || DOT.zinc} ${className}`} aria-hidden="true" />;
}

const PILL = {
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  amber: "bg-amber-50 text-amber-700 ring-amber-100",
  rose: "bg-rose-50 text-rose-600 ring-rose-100",
  ember: "bg-ember-50 text-ember-600 ring-ember-100",
  zinc: "bg-slate-100 text-zinc-600 ring-slate-200/70",
  dark: "bg-zinc-900 text-white ring-zinc-900"
};

export function Pill({ tone = "zinc", children, className = "", dot = false, ...rest }) {
  return (
    <span
      {...rest}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${PILL[tone] || PILL.zinc} ${className}`}
    >
      {dot && <StatusDot tone={tone === "dark" ? "ember" : tone} className="h-1.5 w-1.5" />}
      {children}
    </span>
  );
}

const BAR = {
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  ember: "bg-gradient-to-r from-ember-400 to-ember-500",
  zinc: "bg-zinc-800"
};

/** Animated horizontal meter. */
export function Bar({ pct, tone = "ember", className = "h-2" }) {
  return (
    <div className={`w-full overflow-hidden rounded-full bg-slate-900/[0.06] ${className}`}>
      <motion.div
        className={`h-full rounded-full ${BAR[tone] || BAR.ember}`}
        initial={{ width: 0 }}
        animate={{ width: `${Math.max(0, Math.min(100, pct || 0))}%` }}
        transition={{ duration: 0.9, ease: EASE, delay: 0.15 }}
      />
    </div>
  );
}

export function Chip({ children, count }) {
  return (
    <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/80 bg-white/55 px-3 py-1.5 text-xs font-medium text-zinc-600">
      <span className="truncate">{children}</span>
      {count != null && <span className="rounded-full bg-white px-1.5 text-[11px] font-bold text-zinc-900 ring-1 ring-slate-200">{count}</span>}
    </span>
  );
}

export function Empty({ children }) {
  return <p className="rounded-xl border border-dashed border-slate-300/60 bg-white/35 px-4 py-6 text-center text-sm text-zinc-400">{children}</p>;
}

/* ---- people ---------------------------------------------------------------- */

const AVATAR = {
  emerald: "bg-emerald-100 text-emerald-700",
  amber: "bg-amber-100 text-amber-700",
  rose: "bg-rose-100 text-rose-600",
  ember: "bg-ember-100 text-ember-700",
  zinc: "bg-slate-100 text-zinc-600"
};

export function Avatar({ name, tone = "zinc", size = "h-9 w-9 text-xs", ring = "" }) {
  return (
    <span
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold ${AVATAR[tone] || AVATAR.zinc} ${size} ${ring}`}
      title={name || undefined}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}

export function AvatarStack({ people, max = 4, ring = "ring-2 ring-white" }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <div className="flex -space-x-2.5">
      {shown.map((p, i) => (
        <Avatar key={p.id || i} name={p.employeeName} tone={p.tone || "zinc"} size="h-9 w-9 text-[11px]" ring={ring} />
      ))}
      {extra > 0 && (
        <span className={`inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/25 text-[11px] font-bold text-white backdrop-blur ${ring}`}>
          +{extra}
        </span>
      )}
    </div>
  );
}

/* ---- states ---------------------------------------------------------------- */

export function LoadingState({ label = "Loading…" }) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-sm text-zinc-400">
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-ember-500" />
      {label}
    </div>
  );
}

export function ErrorState({ title, message }) {
  return (
    <div className="mx-auto my-12 max-w-lg rounded-2xl border border-rose-100 bg-rose-50/60 p-6 text-center">
      <p className="font-semibold text-rose-600">{title}</p>
      {message && <p className="mt-1 text-sm text-rose-500/80">{message}</p>}
    </div>
  );
}
