"use client";

import * as React from "react";
import { Info, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface SectionCardProps {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  noPadding?: boolean;
  /** When set, the panel can flip to a brand-gradient face explaining the visual
   *  (via an "i" button or a double-click). Opt-in, so panels without it are
   *  rendered exactly as before. */
  explain?: React.ReactNode;
}

export function SectionCard(props: SectionCardProps) {
  if (props.explain) return <FlipSectionCard {...props} />;
  return <PlainSectionCard {...props} />;
}

/* ── Original panel (unchanged) ─────────────────────────────────────────────── */
function PlainSectionCard({
  title, description, actions, children, className, contentClassName, noPadding,
}: SectionCardProps) {
  return (
    // Header sits on a faintly sunken band rather than a plain divider, so the
    // panel reads as a titled container instead of two stacked rectangles.
    <Card className={cn("overflow-hidden", className)}>
      {(title || actions) && (
        <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-hairline bg-surface-1/60 px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            {title && <CardTitle className="truncate text-sm">{title}</CardTitle>}
            {description && <CardDescription className="text-xs">{description}</CardDescription>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </CardHeader>
      )}
      <CardContent className={cn(noPadding ? "p-0" : "p-4", contentClassName)}>
        {children}
      </CardContent>
    </Card>
  );
}

/* ── Flippable panel (JazzWorld flip-to-explain) ────────────────────────────── */
function FlipSectionCard({
  title, description, actions, children, className, contentClassName, noPadding, explain,
}: SectionCardProps) {
  const [flipped, setFlipped] = React.useState(false);
  return (
    <div className={cn("flip h-full", flipped && "is-flipped", className)}>
      <div className="flip-inner">
        <div className="flip-face flip-front">
          <Card className="flex h-full flex-col overflow-hidden">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-hairline bg-surface-1/60 px-4 py-3">
              <div className="min-w-0 space-y-0.5">
                {title && <CardTitle className="truncate text-sm">{title}</CardTitle>}
                {description && <CardDescription className="text-xs">{description}</CardDescription>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {actions}
                <button
                  type="button"
                  onClick={() => setFlipped(true)}
                  aria-label="What does this show?"
                  title="What does this show?"
                  className="flex h-6 w-6 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <Info className="h-3.5 w-3.5" />
                </button>
              </div>
            </CardHeader>
            <CardContent
              className={cn("min-h-0 flex-1", noPadding ? "p-0" : "p-4", contentClassName)}
              onDoubleClick={() => setFlipped(true)}
            >
              {children}
            </CardContent>
          </Card>
        </div>
        <div className="flip-face flip-back">
          <div
            onDoubleClick={() => setFlipped(false)}
            className="flex h-full flex-col overflow-hidden rounded-xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-4 text-white shadow-sm"
          >
            <div className="mb-2 flex items-start justify-between gap-3">
              <p className="text-sm font-semibold">{title || "About this view"}</p>
              <button
                type="button"
                onClick={() => setFlipped(false)}
                aria-label="Back"
                title="Back"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto text-[13px] leading-relaxed text-white/90">{explain}</div>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
              <Info className="h-3 w-3" /> Click to flip back
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
