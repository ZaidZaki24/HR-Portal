import clsx from "clsx";
import { ArrowRight, Sparkle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/* ==================================================================== *
 * AI presentation.
 *
 * The intelligence is a property of objects, not a chat window. There is no
 * assistant persona and no exposed reasoning — only concise, user-facing
 * explanation attached to the thing it explains.
 *
 * Marker discipline: a single small glyph and a label. No gradient, no
 * purple, no sparkle storm.
 * ==================================================================== */

/** The marker that distinguishes agent-authored content from platform copy. */
export function AiMark({ label = "AI", className }: { label?: string; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex shrink-0 items-center gap-1 rounded-pill bg-ai-soft px-2 py-0.5 text-label font-semibold uppercase tracking-[0.06em] text-ai",
        className,
      )}
    >
      <Sparkle size={9} strokeWidth={2.4} aria-hidden />
      {label}
    </span>
  );
}

/**
 * Why an activity or plan was chosen. Sits directly beneath the object it
 * explains, never in a separate panel — the explanation is worthless if the
 * learner has to go looking for it.
 */
export function WhyThis({
  children,
  className,
  compact,
}: {
  children: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <p
      className={clsx(
        "flex gap-2 text-muted",
        compact ? "text-support" : "text-read",
        className,
      )}
    >
      <span
        aria-hidden
        className="mt-[0.45em] h-[3px] w-[3px] shrink-0 rounded-full bg-ai"
      />
      <span className="min-w-0">
        <span className="sr-only">Why this was recommended: </span>
        {children}
      </span>
    </p>
  );
}

/**
 * A change the platform made to the plan, in the learner's language. This is
 * what makes the journey feel alive rather than a static document.
 */
export function AdaptationNotice({
  message,
  when,
  className,
}: {
  message: string;
  when?: string;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "flex gap-3 rounded-lg bg-ai-soft px-4 py-3 shadow-[inset_0_0_0_1px_var(--ai-line)]",
        className,
      )}
    >
      <span className="mt-0.5 shrink-0 text-ai" aria-hidden>
        <Sparkle size={14} strokeWidth={2.2} />
      </span>
      <div className="min-w-0">
        <p className="text-support leading-relaxed text-fg">{message}</p>
        {when ? <p className="tnum mt-1 text-label text-subtle">{when}</p> : null}
      </div>
    </div>
  );
}

/**
 * A short diagnostic statement about the learner, drawn from their own
 * record. Used on results and competency detail.
 */
export function AiInsight({
  title,
  children,
  className,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("border-l-2 border-ai pl-4", className)}>
      <div className="mb-1.5 flex items-center gap-2">
        <AiMark />
        {title ? <span className="text-support font-semibold">{title}</span> : null}
      </div>
      <div className="max-w-[64ch] text-read leading-relaxed text-muted">{children}</div>
    </div>
  );
}

/**
 * Entry point to the coach, carrying the object it was invoked from. Never a
 * bare glyph — the audit found a promo card whose copy explained where to
 * find an unlabelled icon.
 */
export function AskCoach({
  question,
  className,
  size = "sm",
}: {
  /** Pre-fills the coach with a question about the object in view. */
  question: string;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <Link
      href={`/coach?q=${encodeURIComponent(question)}`}
      className={clsx(
        "inline-flex items-center gap-1.5 rounded-pill font-medium text-brand-strong transition-colors hover:bg-brand-soft",
        size === "sm" ? "px-2 py-1 text-support" : "px-2.5 py-1.5 text-body",
        className,
      )}
    >
      <Sparkle size={12} strokeWidth={2.2} aria-hidden />
      {question}
    </Link>
  );
}

/**
 * The one emphatic object in the product: what to do now, and why. Rendered
 * on the elevated surface, with the only primary action on the page.
 */
export function NextStep({
  eyebrow,
  title,
  meta,
  why,
  href,
  cta,
  secondary,
  footer,
  aside,
  className,
  as: Heading = "h2",
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  why?: ReactNode;
  href: string;
  cta: string;
  secondary?: ReactNode;
  footer?: ReactNode;
  /** The measurement this step is closing. Fills the right of the card at
   *  desktop widths and stacks under the copy on narrow screens. */
  aside?: ReactNode;
  className?: string;
  /** `h1` where this object is the page's subject, which it is on Today. */
  as?: "h1" | "h2";
}) {
  return (
    <div className={clsx("card-raised overflow-hidden", className)}>
      <div className="grid gap-6 p-5 sm:p-7 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-10">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <AiMark label="Recommended next" />
            <span className="eyebrow">{eyebrow}</span>
          </div>

          <Heading className="mt-3 text-balance text-display">{title}</Heading>

          {meta ? <p className="mt-2.5 text-support text-muted">{meta}</p> : null}
          {why ? <WhyThis className="mt-4 max-w-[58ch]">{why}</WhyThis> : null}

          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <Link
              href={href}
              className="inline-flex h-11.5 items-center gap-2 rounded-pill bg-brand px-6 text-body font-semibold text-onbrand shadow-sm transition-[background-color,box-shadow,transform] hover:bg-brand-hover hover:shadow-md active:translate-y-px active:bg-brand-active"
            >
              {cta}
              <ArrowRight size={16} aria-hidden />
            </Link>
            {secondary}
          </div>
        </div>

        {aside ? <div className="min-w-0 lg:w-[268px] lg:shrink-0">{aside}</div> : null}
      </div>

      {footer ? (
        <div className="border-t border-rule-soft bg-sunken/60 px-5 py-3.5 sm:px-7">{footer}</div>
      ) : null}
    </div>
  );
}
