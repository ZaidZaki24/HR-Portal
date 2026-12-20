"use client";

import clsx from "clsx";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { LEVELS } from "@/lib/types";

/* =============================== Field ============================== */

export function Field({
  label,
  hint,
  error,
  children,
  className,
  optional,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
  optional?: boolean;
  htmlFor?: string;
}) {
  return (
    <div className={clsx("min-w-0", className)}>
      <label htmlFor={htmlFor} className="mb-1.5 flex items-baseline gap-2">
        <span className="text-support font-medium text-fg">{label}</span>
        {optional ? <span className="text-label text-subtle">optional</span> : null}
      </label>
      {hint ? <p className="mb-2 text-support leading-relaxed text-muted">{hint}</p> : null}
      {children}
      {error ? (
        <p role="alert" className="mt-1.5 text-support font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/* =============================== Inputs ============================= */

const CONTROL =
  "w-full rounded-md bg-surface text-support text-fg outline-none transition-shadow duration-150 " +
  "shadow-[inset_0_0_0_1px_var(--line-strong)] " +
  "hover:shadow-[inset_0_0_0_1px_var(--line-heavy)] " +
  "focus:shadow-[inset_0_0_0_1.5px_var(--brand)] " +
  "disabled:cursor-not-allowed disabled:bg-sunken disabled:text-subtle disabled:shadow-[inset_0_0_0_1px_var(--line)]";

export function Input({
  className,
  invalid,
  leading,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; leading?: ReactNode }) {
  if (leading) {
    return (
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle">
          {leading}
        </span>
        <input
          aria-invalid={invalid || undefined}
          className={clsx(
            CONTROL,
            "h-9.5 pl-9 pr-3",
            invalid && "shadow-[inset_0_0_0_1.5px_var(--danger)]",
            className,
          )}
          {...rest}
        />
      </div>
    );
  }
  return (
    <input
      aria-invalid={invalid || undefined}
      className={clsx(
        CONTROL,
        "h-9.5 px-3",
        invalid && "shadow-[inset_0_0_0_1.5px_var(--danger)]",
        className,
      )}
      {...rest}
    />
  );
}

export function Textarea({
  className,
  invalid,
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return (
    <textarea
      aria-invalid={invalid || undefined}
      className={clsx(
        CONTROL,
        "resize-y px-3 py-2.5 leading-relaxed",
        invalid && "shadow-[inset_0_0_0_1.5px_var(--danger)]",
        className,
      )}
      {...rest}
    />
  );
}

export function Select({
  className,
  children,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        className={clsx(CONTROL, "h-9.5 cursor-pointer appearance-none pl-3 pr-9", className)}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        size={15}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-subtle"
      />
    </div>
  );
}

/* ============================== Choices ============================= */

/** Large selectable card — used for competency and preference selection. */
export function ChoiceCard({
  selected,
  onToggle,
  title,
  description,
  meta,
  footer,
  disabled,
  className,
}: {
  selected: boolean;
  onToggle: () => void;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  footer?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      disabled={disabled}
      onClick={onToggle}
      className={clsx(
        "group flex w-full flex-col rounded-lg p-4 text-left transition-all duration-150",
        "disabled:cursor-not-allowed disabled:opacity-50",
        selected
          ? "bg-brand-soft shadow-[inset_0_0_0_1.5px_var(--brand)]"
          : "bg-surface shadow-[inset_0_0_0_1px_var(--line)] hover:shadow-[inset_0_0_0_1px_var(--line-heavy)] hover:bg-surface-2",
        className,
      )}
    >
      <span className="flex w-full items-start justify-between gap-3">
        <span
          className={clsx(
            "text-body font-medium leading-snug",
            selected ? "text-brand" : "text-fg",
          )}
        >
          {title}
        </span>
        <span
          aria-hidden
          className={clsx(
            "mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-sm transition-colors",
            selected
              ? "bg-brand text-onbrand"
              : "shadow-[inset_0_0_0_1.5px_var(--line-heavy)] group-hover:shadow-[inset_0_0_0_1.5px_var(--brand)]",
          )}
        >
          {selected ? <Check size={12} strokeWidth={3} /> : null}
        </span>
      </span>
      {description ? (
        <span className="mt-1.5 text-support leading-relaxed text-muted">{description}</span>
      ) : null}
      {meta ? <span className="mt-3 flex flex-wrap gap-1.5">{meta}</span> : null}
      {footer ? <span className="mt-3 w-full">{footer}</span> : null}
    </button>
  );
}

/** Segmented control — for a small set of mutually exclusive options. */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  className,
  size = "md",
  label,
}: {
  options: { value: T; label: string; hint?: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  size?: "sm" | "md";
  label?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={clsx(
        "inline-flex w-full gap-1 rounded-lg bg-sunken p-1",
        className,
      )}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option.value)}
            className={clsx(
              "flex-1 rounded-md font-medium transition-all duration-150",
              size === "sm" ? "px-2 py-1 text-label" : "px-3 py-1.5 text-support",
              on
                ? "bg-surface text-fg shadow-xs"
                : "text-muted hover:text-fg",
            )}
          >
            {option.label}
            {option.hint ? (
              <span className="ml-1 text-label font-normal opacity-70">{option.hint}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Toggle-pill group for multi-select preferences. */
export function PillGroup<T extends string>({
  options,
  values,
  onChange,
  label,
  className,
}: {
  options: { value: T; label: string }[];
  values: T[];
  onChange: (values: T[]) => void;
  label?: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={clsx("flex flex-wrap gap-2", className)}>
      {options.map((option) => {
        const on = values.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() =>
              onChange(on ? values.filter((v) => v !== option.value) : [...values, option.value])
            }
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-support transition-all duration-150",
              on
                ? "bg-brand text-onbrand shadow-xs"
                : "bg-surface text-muted shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2 hover:text-fg",
            )}
          >
            {on ? <Check size={12} strokeWidth={3} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Level picker, 1..5, used for target proficiency and self-rating. */
export function LevelPicker({
  value,
  onChange,
  min = 1,
  labels,
  className,
  ariaLabel,
}: {
  value: number;
  onChange: (level: number) => void;
  /** Levels below this are not selectable (you cannot target below measured). */
  min?: number;
  labels: Record<number, string>;
  className?: string;
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={clsx("flex gap-1", className)}>
      {LEVELS.map((level) => {
        const locked = level < min;
        const on = level <= value && !locked;
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={level === value}
            aria-label={`${labels[level]} (level ${level})`}
            disabled={locked}
            onClick={() => onChange(level)}
            title={locked ? `Below your measured level` : labels[level]}
            className={clsx(
              "h-7 w-7 rounded-sm text-label font-semibold transition-all duration-150",
              locked
                ? "cursor-not-allowed bg-sunken text-line-heavy"
                : on
                  ? "bg-brand text-onbrand"
                  : "bg-surface text-subtle shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-sunken hover:text-fg",
            )}
          >
            {level}
          </button>
        );
      })}
    </div>
  );
}

/** Switch, for binary preferences. */
export function Switch({
  checked,
  onChange,
  label,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={clsx(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200",
        checked ? "bg-brand" : "bg-line-heavy",
        className,
      )}
    >
      <span
        className={clsx(
          "block h-4 w-4 rounded-full bg-white shadow-xs transition-transform duration-200",
          checked ? "translate-x-[18px]" : "translate-x-0.5",
        )}
      />
    </button>
  );
}
