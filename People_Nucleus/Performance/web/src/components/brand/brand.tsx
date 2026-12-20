import Image from "next/image";
import { ViewTransition, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export const APP_NAME = "Nucleus";

/**
 * The JazzWorld mark, built the way the logo is drawn: the red-to-plum disc
 * in CSS with the white "jw" script on top, so it stays sharp at any size.
 * With `write`, the script writes itself left to right (sign-in only; it is
 * a first-impression moment, never on screens people use all day).
 */
export function JwDisc({
  size = 36,
  write = false,
  delay = 0.2,
  className,
}: {
  size?: number;
  write?: boolean;
  delay?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-block shrink-0 overflow-hidden rounded-full",
        className,
      )}
      style={{
        width: size,
        height: size,
        backgroundImage: "var(--brand-disc)",
      }}
    >
      <Image
        src="/brand/jw-script.png"
        alt=""
        fill
        sizes={`${size}px`}
        priority
        className={cn("object-contain", write && "jw-write")}
        style={
          write
            ? ({ "--jw-delay": `${delay}s` } as React.CSSProperties)
            : undefined
        }
      />
    </span>
  );
}

/**
 * The JAZZWORLD wordmark. `tone="white"` on charcoal; `tone="auto"` follows
 * the theme (ink on light, white on dark).
 */
export function Wordmark({
  height = 16,
  tone = "auto",
  className,
}: {
  height?: number;
  tone?: "auto" | "ink" | "white";
  className?: string;
}) {
  const width = Math.round((height * 798) / 108);
  const img = (src: string, extra?: string) => (
    <Image
      src={src}
      alt="JazzWorld"
      width={width}
      height={height}
      priority
      className={cn("block shrink-0", extra, className)}
    />
  );
  if (tone === "white") return img("/brand/wordmark-white.png");
  if (tone === "ink") return img("/brand/wordmark-ink.png");
  return (
    <>
      {img("/brand/wordmark-ink.png", "dark:hidden")}
      {img("/brand/wordmark-white.png", "hidden dark:block")}
    </>
  );
}

/**
 * The disc on the sign-in stage and the one in the shell's sidebar share a
 * name, so choosing a person flies the first into the second (A-102). Only
 * one of the two is ever on the page.
 */
export function DiscHandoff({ children }: { children: ReactNode }) {
  return (
    <ViewTransition name="jw-disc" share="morph" default="none">
      <span className="inline-flex shrink-0">{children}</span>
    </ViewTransition>
  );
}

/**
 * The lockup used in the shell: the disc, then JazzWorld and the app's name.
 * The disc is decorative; the words carry the meaning for screen readers.
 */
export function Brand({
  size = "md",
  onDark = false,
  handoff = false,
  className,
}: {
  size?: "md" | "lg";
  onDark?: boolean;
  /** The disc the sign-in stage's disc flies into (A-102). */
  handoff?: boolean;
  className?: string;
}) {
  const disc = (
    <JwDisc
      size={size === "lg" ? 44 : 34}
      className={onDark ? "ring-1 ring-white/10" : undefined}
    />
  );
  return (
    <span className={cn("flex items-center gap-3", className)}>
      {handoff ? <DiscHandoff>{disc}</DiscHandoff> : disc}
      <span className="flex min-w-0 flex-col leading-tight">
        <span
          className={cn(
            "text-xs font-semibold tracking-[0.14em] uppercase",
            onDark ? "text-sidebar-muted" : "text-muted-foreground",
          )}
        >
          JazzWorld
        </span>
        <span
          className={cn(
            "font-bold tracking-tight",
            size === "lg" ? "text-lg" : "text-sm",
            onDark ? "text-white" : "text-foreground",
          )}
        >
          {APP_NAME}
        </span>
      </span>
    </span>
  );
}
