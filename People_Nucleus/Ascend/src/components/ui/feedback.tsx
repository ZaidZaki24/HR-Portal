"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Info, RotateCcw, X } from "lucide-react";
import { Button, Card } from "./primitives";

/* ============================ Empty state =========================== */

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className,
  compact,
  headingLevel = 2,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  className?: string;
  compact?: boolean;
  /** Defaults to h2 so an empty state directly under a page h1 is not a skip. */
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div
      className={clsx(
        "flex flex-col items-center justify-center rounded-xl bg-sunken text-center",
        compact ? "px-5 py-8" : "px-6 py-12",
        className,
      )}
    >
      {icon ? (
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-surface text-muted shadow-sm">
          {icon}
        </span>
      ) : null}
      <Heading className="text-heading">{title}</Heading>
      <p className="mx-auto mt-2 max-w-md text-support leading-relaxed text-muted">{description}</p>
      {action || secondaryAction ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}

/* ============================ Error state =========================== */

/**
 * Learner-facing failure. Technical detail is available but never leads, and
 * there is always a way forward.
 */
export function ErrorState({
  title = "Something went wrong",
  description = "We couldn't load this right now. Please try again.",
  detail,
  onRetry,
  className,
  compact,
}: {
  title?: string;
  description?: string;
  detail?: string;
  onRetry?: () => void;
  className?: string;
  compact?: boolean;
}) {
  const [showDetail, setShowDetail] = useState(false);
  return (
    <div
      role="alert"
      className={clsx(
        "rounded-lg bg-danger-soft p-5 shadow-[inset_0_0_0_1px_var(--danger)]",
        compact && "p-4",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle size={17} className="mt-0.5 shrink-0 text-danger" />
        <div className="min-w-0 flex-1">
          <h3 className="text-body text-fg">{title}</h3>
          <p className="mt-1 text-support leading-relaxed text-fg/80">{description}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onRetry ? (
              <Button size="sm" variant="secondary" onClick={onRetry}>
                <RotateCcw size={13} /> Try again
              </Button>
            ) : null}
            {detail ? (
              <button
                type="button"
                onClick={() => setShowDetail((s) => !s)}
                className="text-label font-medium text-muted underline underline-offset-2 hover:text-fg"
              >
                {showDetail ? "Hide technical detail" : "Technical detail"}
              </button>
            ) : null}
          </div>
          {showDetail && detail ? (
            <pre className="mt-3 overflow-x-auto rounded-md bg-surface p-3 font-mono text-label text-muted">
              {detail}
            </pre>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* =============================== Toast ============================== */

type ToastTone = "success" | "info" | "error";
interface Toast {
  id: string;
  tone: ToastTone;
  title: string;
  body?: string;
}

const ToastContext = createContext<{ push: (t: Omit<Toast, "id">) => void }>({
  push: () => {},
});

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);

  const push = useCallback((toast: Omit<Toast, "id">) => {
    counter.current += 1;
    const id = `toast-${counter.current}`;
    setToasts((prev) => [...prev, { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[80] flex flex-col items-center gap-2 p-4 sm:items-end sm:p-6"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="anim-modal pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg bg-surface p-3.5 shadow-[inset_0_0_0_1px_var(--line),var(--shadow-lg)]"
          >
            <span
              className={clsx(
                "mt-0.5 shrink-0",
                toast.tone === "success"
                  ? "text-success"
                  : toast.tone === "error"
                    ? "text-danger"
                    : "text-info",
              )}
            >
              {toast.tone === "success" ? (
                <CheckCircle2 size={16} />
              ) : toast.tone === "error" ? (
                <AlertTriangle size={16} />
              ) : (
                <Info size={16} />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-support font-medium text-fg">{toast.title}</p>
              {toast.body ? (
                <p className="mt-0.5 text-support leading-relaxed text-muted">{toast.body}</p>
              ) : null}
            </div>
            <button
              onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
              aria-label="Dismiss"
              className="shrink-0 rounded p-0.5 text-subtle transition-colors hover:text-fg"
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ============================== Overlay ============================= */

function useLockBody(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [active]);
}

function useEscape(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active, onClose]);
}

/** Focus trap so keyboard users cannot tab out of an open overlay. */
function useFocusTrap(active: boolean, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active || !ref.current) return;
    const node = ref.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const selector =
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';
    const first = node.querySelector<HTMLElement>(selector);
    first?.focus();

    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.offsetParent !== null,
      );
      if (!items.length) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstItem) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && document.activeElement === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };
    node.addEventListener("keydown", handler);
    return () => {
      node.removeEventListener("keydown", handler);
      previouslyFocused?.focus?.();
    };
  }, [active, ref]);
}

/* =============================== Modal ============================== */

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLockBody(open);
  useEscape(open, onClose);
  useFocusTrap(open, ref);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || !open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div
        className="anim-fade absolute inset-0"
        style={{ background: "var(--overlay)" }}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={clsx(
          "anim-modal relative flex max-h-[90vh] w-full flex-col rounded-t-[18px] bg-surface shadow-modal sm:rounded-xl",
          { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-2xl" }[size],
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line p-5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-heading">
              {title}
            </h2>
            {description ? (
              <p className="mt-1 text-support leading-relaxed text-muted">{description}</p>
            ) : null}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 -mt-1 shrink-0 rounded-md p-1.5 text-subtle transition-colors hover:bg-sunken hover:text-fg"
          >
            <X size={16} />
          </button>
        </div>
        {children ? <div className="scroll-y min-h-0 flex-1 p-5">{children}</div> : null}
        {footer ? (
          <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface-2 p-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/* =============================== Drawer ============================= */

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 420,
  icon,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  icon?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLockBody(open);
  useEscape(open, onClose);
  useFocusTrap(open, ref);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || !open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[75] flex justify-end">
      <div
        className="anim-fade absolute inset-0"
        style={{ background: "var(--overlay)" }}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ width: `min(${width}px, 100vw)` }}
        className="anim-drawer relative flex h-full flex-col bg-surface shadow-modal"
      >
        {/* Header, body and footer share one 24px inset, so their edges line up. */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-5">
          <div className="flex min-w-0 items-start gap-3">
            {icon ? <span className="mt-0.5 shrink-0">{icon}</span> : null}
            <div className="min-w-0">
              <h2 id={titleId} className="text-heading">
                {title}
              </h2>
              {subtitle ? (
                <div className="mt-1 text-support leading-relaxed text-muted">{subtitle}</div>
              ) : null}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 shrink-0 rounded-md p-1.5 text-subtle transition-colors hover:bg-sunken hover:text-fg"
          >
            <X size={16} />
          </button>
        </div>
        <div className="scroll-y min-h-0 flex-1">{children}</div>
        {footer ? <div className="border-t border-line bg-surface-2 px-6 py-4">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/* ============================== Tooltip ============================= */

export function Tooltip({
  content,
  children,
  side = "top",
}: {
  content: string;
  children: ReactNode;
  side?: "top" | "bottom";
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      <span aria-describedby={open ? id : undefined}>{children}</span>
      {open ? (
        <span
          role="tooltip"
          id={id}
          className={clsx(
            "anim-fade pointer-events-none absolute left-1/2 z-50 w-max max-w-[220px] -translate-x-1/2 rounded-md bg-fg px-2.5 py-1.5 text-label leading-snug text-canvas shadow-float",
            side === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
          )}
        >
          {content}
        </span>
      ) : null}
    </span>
  );
}

/* ============================ Info callout ========================== */

export function Callout({
  tone = "info",
  title,
  children,
  icon,
  className,
  action,
}: {
  tone?: "info" | "success" | "warning" | "danger" | "ai";
  title?: ReactNode;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  const tones = {
    info: "bg-info-soft text-fg",
    success: "bg-success-soft text-fg",
    warning: "bg-warning-soft text-fg",
    danger: "bg-danger-soft text-fg",
    ai: "ai-surface text-fg",
  };
  const iconTone = {
    info: "text-info",
    success: "text-success",
    warning: "text-warning",
    danger: "text-danger",
    ai: "text-ai",
  };
  return (
    <div className={clsx("rounded-lg p-4", tones[tone], className)}>
      <div className="flex items-start gap-3">
        {icon ? <span className={clsx("mt-0.5 shrink-0", iconTone[tone])}>{icon}</span> : null}
        <div className="min-w-0 flex-1">
          {title ? <p className="text-support font-semibold">{title}</p> : null}
          <div className={clsx("text-support leading-relaxed", title && "mt-1", "text-fg/85")}>
            {children}
          </div>
          {action ? <div className="mt-3">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}

export { Card };
