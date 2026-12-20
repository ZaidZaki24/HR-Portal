import { CloudOff, Inbox, Lock, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { RetryButton } from "@/components/retry-button";
import { EmptyScene, type SceneKind } from "@/components/visuals/empty-scenes";
import { SHOW_HELP_TEXT } from "@/lib/copy";

/**
 * Empty state: what is missing and what happens next. Also the frame for the
 * no-access, not-found and error states, so every list and screen says why
 * it is empty in the same voice and the same place (CLAUDE.md section 11).
 */
export function EmptyState({
  title,
  children,
  icon: Icon = Inbox,
  scene,
  heading = "p",
  tone = "brand",
  actions,
  role,
}: {
  title: string;
  children: ReactNode;
  /** Decorative; the title carries the meaning. */
  icon?: LucideIcon;
  /**
   * A small line drawing in place of the icon (A-102), for the kinds of
   * empty a person meets in normal use. Errors and not-found keep the icon.
   */
  scene?: SceneKind;
  /**
   * `h1` when the state stands in for the whole screen (no access, not
   * found), so the page still has a heading to land on.
   */
  heading?: "p" | "h1" | "h2" | "h3";
  /** `neutral` for states that are not an invitation to act (no access). */
  tone?: "brand" | "neutral" | "danger";
  /** A way forward: a link back or a retry. */
  actions?: ReactNode;
  role?: "alert" | "status";
}) {
  const Title = heading;
  return (
    <div
      role={role}
      className="glass relative overflow-hidden rounded-2xl border px-5 py-10 text-center sm:px-10"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            "radial-gradient(circle at 1px 1px, var(--border) 1px, transparent 0)",
          backgroundSize: "18px 18px",
          maskImage:
            "radial-gradient(70% 90% at 50% 0%, #000 30%, transparent 75%)",
        }}
      />
      {scene ? (
        <EmptyScene kind={scene} />
      ) : (
        <span
          aria-hidden
          className={
            tone === "neutral"
              ? "bg-surface-2 text-ink-2 relative mx-auto mb-3 flex size-11 items-center justify-center rounded-full border"
              : tone === "danger"
                ? "bg-destructive/10 text-destructive relative mx-auto mb-3 flex size-11 items-center justify-center rounded-full"
                : "bg-brand-tint text-brand-strong relative mx-auto mb-3 flex size-11 items-center justify-center rounded-full"
          }
        >
          <Icon className="size-5" />
        </span>
      )}
      <Title className="relative text-base font-bold tracking-tight text-balance">
        {title}
      </Title>
      {SHOW_HELP_TEXT ? (
        <div className="text-muted-foreground relative mx-auto mt-1 max-w-prose text-sm leading-relaxed text-pretty">
          {children}
        </div>
      ) : null}
      {actions ? (
        <div className="relative mt-5 flex flex-wrap items-center justify-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A list or panel that could not be loaded: said as an error (announced,
 * in the danger tone) with a way to try again in place.
 */
export function LoadError({
  title,
  children = "Try again in a few minutes.",
  actions,
}: {
  title: string;
  children?: ReactNode;
  /** More ways forward, shown after Try again (a status link). */
  actions?: ReactNode;
}) {
  return (
    <EmptyState
      title={title}
      icon={CloudOff}
      tone="danger"
      role="alert"
      actions={
        <>
          <RetryButton />
          {actions}
        </>
      }
    >
      {children}
    </EmptyState>
  );
}

/**
 * Shown when a person opens a screen their role does not include. It stands
 * in for the whole screen, so its title is the page's heading.
 */
export function NoAccess() {
  return (
    <EmptyState
      title="Not part of your role"
      heading="h1"
      icon={Lock}
      tone="neutral"
    >
      This screen is not available to you. If you think it should be, ask your
      HRBP.
    </EmptyState>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  leading,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  /** Beside the title, before it: the person a page is about (their avatar). */
  leading?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 items-end gap-4">
        {leading}
        <div className="min-w-0">
          {/* A short accent in brand red; the logo's gradient stays on the
              brand surfaces (A-102). */}
          <span
            aria-hidden
            className="bg-primary mb-3 block h-0.5 w-8 rounded-full"
          />
          <h1
            className="title-page text-balance [overflow-wrap:anywhere]"
            dir="auto"
          >
            {title}
          </h1>
          {description && SHOW_HELP_TEXT ? (
            <p className="text-muted-foreground mt-1.5 max-w-[70ch] text-sm leading-relaxed text-pretty">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {actions ? (
        <div className="flex max-w-full shrink-0 flex-wrap gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
