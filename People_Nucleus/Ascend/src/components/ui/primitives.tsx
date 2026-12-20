import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

/* ==================================================================== *
 * Shape language.
 *
 * Pills are for things you press: buttons, chips, badges, icon controls.
 * Soft rectangles are for things you read or type into: cards, wells,
 * inputs, panels. The distinction is the affordance, so it is worth
 * holding to consistently rather than tuning per component.
 * ==================================================================== */

/* ============================== Surfaces ============================ */

export function Card({
  children,
  className,
  variant = "default",
  as: As = "div",
  interactive,
}: {
  children: ReactNode;
  className?: string;
  variant?: "default" | "raised" | "flat" | "ai" | "gold" | "panel";
  as?: "div" | "section" | "article" | "li" | "aside";
  interactive?: boolean;
}) {
  return (
    <As
      className={clsx(
        {
          default: "card",
          raised: "card-raised",
          flat: "card-flat",
          ai: "ai-surface",
          gold: "gold-surface",
          panel: "panel",
        }[variant],
        // A lift rather than a scale: scaling a card resamples the text
        // inside it, and 13px support text cannot afford that.
        interactive &&
          "transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-md focus-within:-translate-y-0.5 focus-within:shadow-md",
        className,
      )}
    >
      {children}
    </As>
  );
}

export function Divider({ className, label }: { className?: string; label?: string }) {
  if (label) {
    return (
      <div className={clsx("flex items-center gap-3", className)}>
        <span className="h-px flex-1 bg-line" />
        <span className="eyebrow">{label}</span>
        <span className="h-px flex-1 bg-line" />
      </div>
    );
  }
  return <hr className={clsx("border-0 border-t border-line", className)} />;
}

/* ============================== Buttons ============================= */

const BUTTON_BASE =
  "relative inline-flex items-center justify-center gap-2 rounded-pill font-semibold " +
  "whitespace-nowrap transition-[background-color,box-shadow,transform,color] duration-150 " +
  "disabled:pointer-events-none disabled:opacity-45 select-none cursor-pointer";

const VARIANTS = {
  primary:
    "bg-brand text-onbrand shadow-sm hover:bg-brand-hover hover:shadow-md active:translate-y-px active:bg-brand-active",
  secondary:
    "bg-surface text-fg shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2 hover:shadow-[inset_0_0_0_1px_var(--line-heavy)] active:translate-y-px",
  ghost: "text-muted hover:bg-sunken hover:text-fg active:bg-surface-3",
  subtle: "bg-sunken text-fg hover:bg-surface-3 active:translate-y-px",
  ai: "bg-ai text-white shadow-sm hover:opacity-90 hover:shadow-md active:translate-y-px",
  gold: "bg-gold text-white shadow-sm hover:opacity-90 hover:shadow-md active:translate-y-px",
  danger:
    "bg-surface text-danger shadow-[inset_0_0_0_1px_var(--danger)] hover:bg-danger-soft active:translate-y-px",
  inverse: "bg-fg text-canvas hover:opacity-90 active:translate-y-px",
} as const;

const SIZES = {
  xs: "h-7 px-3 text-label gap-1.5",
  sm: "h-8 px-3.5 text-support",
  md: "h-10 px-4.5 text-support",
  lg: "h-11.5 px-5.5 text-body",
  xl: "h-13 px-7 text-body",
} as const;

export type ButtonVariant = keyof typeof VARIANTS;
export type ButtonSize = keyof typeof SIZES;

type ButtonProps = {
  children: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  loading?: boolean;
  block?: boolean;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">;

export function Button({
  children,
  variant = "primary",
  size = "md",
  className,
  loading,
  block,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(BUTTON_BASE, VARIANTS[variant], SIZES[size], block && "w-full", className)}
      {...rest}
    >
      {loading ? <Spinner className="shrink-0" /> : null}
      {children}
    </button>
  );
}

export function LinkButton({
  children,
  href,
  variant = "primary",
  size = "md",
  className,
  block,
  external,
  ...rest
}: {
  children: ReactNode;
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  block?: boolean;
  external?: boolean;
} & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "href">) {
  const classes = clsx(BUTTON_BASE, VARIANTS[variant], SIZES[size], block && "w-full", className);
  if (external) {
    return (
      <a href={href} target="_blank" rel="noreferrer noopener" className={classes} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={classes} {...rest}>
      {children}
    </Link>
  );
}

export function IconButton({
  children,
  label,
  size = "md",
  variant = "ghost",
  className,
  badge,
  ...rest
}: {
  children: ReactNode;
  label: string;
  size?: "sm" | "md";
  variant?: "ghost" | "secondary" | "subtle";
  className?: string;
  badge?: number;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  return (
    <button
      aria-label={label}
      title={label}
      className={clsx(
        "relative inline-flex cursor-pointer items-center justify-center rounded-full transition-colors duration-150",
        size === "sm" ? "h-8 w-8" : "h-9.5 w-9.5",
        {
          ghost: "text-muted hover:bg-sunken hover:text-fg",
          secondary:
            "bg-surface text-fg shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2",
          subtle: "bg-sunken text-muted hover:bg-surface-3 hover:text-fg",
        }[variant],
        className,
      )}
      {...rest}
    >
      {children}
      {badge && badge > 0 ? (
        <span className="data absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-label font-bold text-white shadow-sm">
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </button>
  );
}

/* =============================== Badges ============================= */

const TONES = {
  neutral: "bg-sunken text-muted",
  outline: "text-muted shadow-[inset_0_0_0_1px_var(--line)]",
  brand: "bg-brand-soft text-brand-strong",
  ai: "bg-ai-soft text-ai shadow-[inset_0_0_0_1px_var(--ai-line)]",
  gold: "bg-gold-soft text-gold shadow-[inset_0_0_0_1px_var(--gold-line)]",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
  solid: "bg-fg text-canvas",
} as const;

export function Badge({
  children,
  tone = "neutral",
  className,
  size = "md",
}: {
  children: ReactNode;
  tone?: keyof typeof TONES;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <span
      className={clsx(
        "inline-flex shrink-0 items-center gap-1 rounded-pill font-semibold uppercase tracking-[0.045em]",
        size === "sm" ? "px-2 py-[1.5px] text-label" : "px-2.5 py-[3px] text-label",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Chip({
  children,
  className,
  tone = "default",
  onClick,
  active,
  as,
}: {
  children: ReactNode;
  className?: string;
  tone?: "default" | "brand";
  onClick?: () => void;
  active?: boolean;
  as?: "span";
}) {
  const classes = clsx(
    "inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-label font-medium transition-colors duration-150",
    active
      ? "bg-brand text-onbrand shadow-sm"
      : tone === "brand"
        ? "bg-brand-soft text-brand-strong"
        : "bg-surface text-muted shadow-[inset_0_0_0_1px_var(--line)]",
    onClick && "cursor-pointer",
    onClick && !active && "hover:bg-sunken hover:text-fg",
    className,
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={classes}>
        {children}
      </button>
    );
  }
  if (as === "span") return <span className={classes}>{children}</span>;
  return <span className={classes}>{children}</span>;
}

/* =============================== Avatar ============================= */

export function Avatar({
  initials,
  size = 36,
  tone = "brand",
  className,
}: {
  initials: string;
  size?: number;
  tone?: "brand" | "neutral" | "inverse" | "gold";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={clsx(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
        {
          brand: "bg-brand text-onbrand",
          neutral: "bg-sunken text-muted shadow-[inset_0_0_0_1px_var(--rule)]",
          inverse: "bg-fg text-canvas",
          gold: "bg-gold text-white",
        }[tone],
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initials}
    </span>
  );
}

/**
 * Overlapping avatars for the people attached to something. Caps at four and
 * counts the rest, because a row of twelve circles stops being information.
 */
export function AvatarStack({
  people,
  size = 26,
  max = 4,
  className,
}: {
  people: { initials: string; name?: string }[];
  size?: number;
  max?: number;
  className?: string;
}) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <span
      className={clsx("inline-flex items-center", className)}
      aria-label={
        people.length === 1
          ? (people[0].name ?? "1 person")
          : `${people.length} people`
      }
    >
      {shown.map((person, i) => (
        <span
          key={`${person.initials}-${i}`}
          className="inline-flex rounded-full ring-2 ring-[var(--surface)]"
          style={{ marginLeft: i === 0 ? 0 : -size * 0.3 }}
        >
          <Avatar initials={person.initials} size={size} tone="neutral" />
        </span>
      ))}
      {extra > 0 ? (
        <span
          className="data inline-flex items-center justify-center rounded-full bg-sunken font-semibold text-muted ring-2 ring-[var(--surface)]"
          style={{
            width: size,
            height: size,
            marginLeft: -size * 0.3,
            fontSize: Math.round(size * 0.36),
          }}
        >
          +{extra}
        </span>
      ) : null}
    </span>
  );
}

/* ============================= Step mark ============================ *
 * An ordinal, used only where the content genuinely is a sequence: the
 * weeks of a plan and the three phases inside a week. Never as decoration
 * on an unordered list.
 * ==================================================================== */

export function StepMark({
  n,
  label = "wk",
  tone = "brand",
  className,
}: {
  n: number;
  label?: string;
  tone?: "brand" | "neutral" | "done";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={clsx(
        "flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-lg",
        {
          brand: "bg-brand text-onbrand",
          neutral: "bg-sunken text-muted shadow-[inset_0_0_0_1px_var(--rule)]",
          done: "bg-success-soft text-success",
        }[tone],
        className,
      )}
    >
      <span className="text-[9px] font-bold uppercase leading-none tracking-[0.1em] opacity-75">
        {label}
      </span>
      <span className="data mt-0.5 text-support font-bold leading-none">{n}</span>
    </span>
  );
}

/* ============================== Spinner ============================= */

export function Spinner({ className, size = 15 }: { className?: string; size?: number }) {
  return (
    <svg
      className={clsx("spinner", className)}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
    >
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path
        d="M14.5 8A6.5 6.5 0 0 0 8 1.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/* ============================= Skeletons ============================ */

export function Skeleton({
  className,
  width,
  height = 12,
}: {
  className?: string;
  width?: number | string;
  height?: number | string;
}) {
  return <span aria-hidden className={clsx("skeleton block", className)} style={{ width, height }} />;
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="card p-5" aria-hidden>
      <Skeleton width="45%" height={11} />
      <Skeleton className="mt-4" width="80%" height={16} />
      <div className="mt-4 space-y-2">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} width={`${100 - i * 12}%`} height={10} />
        ))}
      </div>
    </div>
  );
}

/* ============================== Headings ============================ */

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={clsx("flex flex-wrap items-end justify-between gap-x-6 gap-y-4", className)}>
      <div className="min-w-0 max-w-2xl">
        {eyebrow ? <div className="eyebrow mb-2">{eyebrow}</div> : null}
        <h1>{title}</h1>
        {description ? (
          <p className="mt-2.5 text-body leading-relaxed text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}

export function SectionHeader({
  title,
  description,
  action,
  className,
  level = 2,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  level?: 2 | 3;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div
      className={clsx("mb-4 flex flex-wrap items-end justify-between gap-x-5 gap-y-2", className)}
    >
      <div className="min-w-0">
        <Heading className={level === 2 ? "text-heading" : "text-body"}>{title}</Heading>
        {description ? (
          <p className="mt-1 max-w-2xl text-support leading-relaxed text-muted">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/* ============================ Key / value =========================== */

export function KeyValue({
  label,
  value,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("flex items-baseline justify-between gap-4 py-2", className)}>
      <dt className="text-support text-muted">{label}</dt>
      <dd className="text-right text-support font-medium text-fg">{value}</dd>
    </div>
  );
}
