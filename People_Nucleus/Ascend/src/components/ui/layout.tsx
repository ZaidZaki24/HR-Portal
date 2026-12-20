import clsx from "clsx";
import type { ReactNode } from "react";

/* ==================================================================== *
 * Layout primitives.
 *
 * The architecture is a tinted canvas with content in sheets that float
 * on it. A page composes Page > Section > Rows; a Section is a card by
 * default, because a region of a dashboard is an object you can point at.
 * Sections opt out with `surface="bare"` when they are continuous prose
 * or already sit inside another card.
 * ==================================================================== */

/** The page frame. One per route, directly inside the shell. */
export function Page({
  children,
  className,
  width = "default",
}: {
  children: ReactNode;
  className?: string;
  /** `wide` for matrices and dense tables, `reading` for prose-led pages. */
  width?: "default" | "wide" | "reading";
}) {
  return (
    <div
      className={clsx(
        "mx-auto w-full",
        { default: "max-w-[1240px]", wide: "max-w-[1400px]", reading: "max-w-[820px]" }[width],
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * The page's subject. Exactly one per page, and it is the thing the page is
 * about — never a greeting or a category label.
 */
export function PageIntro({
  eyebrow,
  title,
  description,
  actions,
  className,
  size = "default",
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** `hero` for the one screen where the subject is the whole point. */
  size?: "default" | "hero";
}) {
  return (
    <div className={clsx("flex flex-wrap items-end justify-between gap-x-8 gap-y-4", className)}>
      <div className="min-w-0 flex-1">
        {eyebrow ? <p className="eyebrow mb-2.5">{eyebrow}</p> : null}
        <h1 className={clsx("text-balance", size === "hero" && "sm:text-hero")}>{title}</h1>
        {description ? (
          <p className="mt-3 max-w-[64ch] text-read text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/**
 * A titled region, and the default container on every screen. A card by
 * default: on a tinted canvas a region needs an edge to be an object, and
 * space alone was leaving the old screens as one undifferentiated column.
 */
export function Section({
  title,
  description,
  action,
  meta,
  children,
  className,
  bodyClassName,
  surface = "card",
  compact,
  as: Tag = "section",
}: {
  title?: ReactNode;
  description?: ReactNode;
  /** A link or button aligned with the title. */
  action?: ReactNode;
  /** A figure or status aligned right. */
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** `bare` drops the card for continuous prose or nested regions. */
  surface?: "card" | "bare" | "flat" | "ai";
  /** Rail-width cards, where the display step is too large to sit well. */
  compact?: boolean;
  as?: "section" | "div";
}) {
  const framed = surface !== "bare";
  return (
    <Tag
      className={clsx(
        framed && (compact ? "p-5" : "p-5 sm:p-6"),
        { card: "card", flat: "card-flat", ai: "ai-surface", bare: "" }[surface],
        className,
      )}
    >
      {title || action || meta ? (
        <div
          className={clsx(
            "flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1.5",
            compact ? "mb-3.5" : "mb-4",
          )}
        >
          <div className="min-w-0">
            <h2 className={compact ? "font-sans text-heading" : "text-title"}>{title}</h2>
            {description ? (
              <p className="mt-1.5 max-w-[62ch] text-support text-muted">{description}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-baseline gap-4">
            {meta ? <span className="text-support text-muted">{meta}</span> : null}
            {action}
          </div>
        </div>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </Tag>
  );
}

/** A sub-region inside a Section. Uses the UI face, not the display face. */
export function SubSection({
  title,
  meta,
  children,
  className,
}: {
  title: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h3 className="text-heading">{title}</h3>
        {meta ? <span className="text-support text-muted">{meta}</span> : null}
      </div>
      {children}
    </div>
  );
}

/**
 * Hairline-separated rows. The default way to present a list of anything —
 * one container around many rows, not one container per row. Unframed by
 * default now that a Section supplies the edge.
 */
export function RowList({
  children,
  className,
  framed = false,
}: {
  children: ReactNode;
  className?: string;
  /** `true` adds a frame when the rows are not already inside a surface. */
  framed?: boolean;
}) {
  return (
    <ul
      className={clsx(
        "divide-y divide-rule-soft",
        framed && "overflow-hidden rounded-lg bg-surface shadow-[inset_0_0_0_1px_var(--rule)]",
        className,
      )}
    >
      {children}
    </ul>
  );
}

/** A single row. Interactive rows get a hover surface, not a shadow. */
export function Row({
  children,
  className,
  interactive,
}: {
  children: ReactNode;
  className?: string;
  interactive?: boolean;
}) {
  return (
    <li
      className={clsx(
        "-mx-2 rounded-lg px-2 py-3",
        interactive && "transition-colors duration-150 hover:bg-sunken",
        className,
      )}
    >
      {children}
    </li>
  );
}

/** Main column plus a narrower rail. The rail stacks below on tablet down. */
export function SplitRail({
  main,
  rail,
  className,
}: {
  main: ReactNode;
  rail: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("grid gap-5 lg:grid-cols-[minmax(0,1fr)_336px]", className)}>
      <div className="min-w-0 space-y-5">{main}</div>
      <aside className="min-w-0 space-y-5">{rail}</aside>
    </div>
  );
}

/* =============================== Bento ============================== *
 * A twelve-column grid for dashboard regions of unequal weight. Items
 * declare their span; everything collapses to one column on mobile.
 * ==================================================================== */

export function Bento({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={clsx("grid grid-cols-1 gap-5 md:grid-cols-6 lg:grid-cols-12", className)}>
      {children}
    </div>
  );
}

const SPANS: Record<number, string> = {
  3: "lg:col-span-3 md:col-span-3",
  4: "lg:col-span-4 md:col-span-3",
  5: "lg:col-span-5 md:col-span-6",
  6: "lg:col-span-6 md:col-span-6",
  7: "lg:col-span-7 md:col-span-6",
  8: "lg:col-span-8 md:col-span-6",
  9: "lg:col-span-9 md:col-span-6",
  12: "lg:col-span-12 md:col-span-6",
};

export function BentoItem({
  span = 6,
  children,
  className,
}: {
  span?: 3 | 4 | 5 | 6 | 7 | 8 | 9 | 12;
  children: ReactNode;
  className?: string;
}) {
  return <div className={clsx("min-w-0", SPANS[span], className)}>{children}</div>;
}

/**
 * Fixed bar for a wizard or player. Renders a matching spacer so the bar can
 * never cover the content it acts on — the audit found the old one slicing
 * card text mid-sentence.
 */
export function StickyActionBar({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <>
      <div aria-hidden className="h-[92px] lg:h-[84px]" />
      <div
        className={clsx(
          "fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-surface/95 backdrop-blur-xl",
          className,
        )}
      >
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
          {children}
        </div>
      </div>
    </>
  );
}

/** Horizontal scroll container, so the page body never scrolls sideways. */
export function Scroller({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx("scroll-x -mx-4 px-4 sm:mx-0 sm:px-0", className)}>{children}</div>;
}

/** A labelled figure. Replaces the KPI card in every list context. */
export function Metric({
  label,
  value,
  unit,
  hint,
  tone = "default",
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  tone?: "default" | "brand" | "warning" | "gold";
  className?: string;
}) {
  return (
    <div className={clsx("min-w-0", className)}>
      <p className="eyebrow">{label}</p>
      <p className="mt-2 flex items-baseline gap-1.5">
        <span
          className={clsx(
            "data text-title font-semibold leading-none",
            tone === "brand" && "text-brand-strong",
            tone === "warning" && "text-warning",
            tone === "gold" && "text-gold",
          )}
        >
          {value}
        </span>
        {unit ? <span className="text-support text-muted">{unit}</span> : null}
      </p>
      {hint ? <p className="mt-1.5 text-support leading-snug text-muted">{hint}</p> : null}
    </div>
  );
}

/** A group of metrics on one strip — never a row of bordered cards. */
export function MetricStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={clsx(
        "grid grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-3 lg:grid-cols-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
