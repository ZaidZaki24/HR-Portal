"use client";

import clsx from "clsx";
import { BadgeCheck, ShieldCheck, UserRound } from "lucide-react";
import { Badge } from "@/components/ui";
import { LEVEL_NAMES, SKILL_LEVELS, levelLabel, type Level, type Tier } from "@/lib/skills/types";

/* Shared pieces for the skills screens: tiers, levels and the API call. */

export const TIER_TONE: Record<Tier, "success" | "info" | "neutral"> = {
  verified: "success",
  validated: "info",
  declared: "neutral",
};

export const TIER_TEXT: Record<Tier, string> = {
  verified: "Verified",
  validated: "Validated",
  declared: "Declared",
};

const TIER_ICON = { verified: BadgeCheck, validated: ShieldCheck, declared: UserRound };

export function TierBadge({ tier, size = "sm" }: { tier: Tier | null; size?: "sm" | "md" }) {
  if (!tier) return <Badge tone="outline" size={size}>No evidence</Badge>;
  const Icon = TIER_ICON[tier];
  return (
    <Badge tone={TIER_TONE[tier]} size={size}>
      <Icon size={12} aria-hidden /> {TIER_TEXT[tier]}
    </Badge>
  );
}

export function LevelText({ level, muted }: { level: number | null; muted?: boolean }) {
  return (
    <span className={clsx("tabular-nums", muted ? "text-muted" : "font-semibold text-fg")}>
      {level ? `P${level}` : "—"}
      {level ? <span className="ml-1 font-normal text-muted">{LEVEL_NAMES[level as Level]}</span> : null}
    </span>
  );
}

/** One rung per level (P1–P7), filled to the level, with the target marked. */
export function LevelRungs({ level, target }: { level: number | null; target?: number | null }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${levelLabel(level)}${target ? `, target P${target}` : ""}`}>
      {SKILL_LEVELS.map((n) => (
        <span
          key={n}
          className={clsx(
            "h-2.5 w-4 rounded-sm",
            level && n <= level ? "bg-brand" : "bg-sunken",
            target === n && "ring-2 ring-gold ring-offset-1 ring-offset-surface",
          )}
        />
      ))}
    </span>
  );
}

/** Pick a level by reading its descriptor (C-37, M-02). */
export function DescriptorPicker({
  descriptors,
  value,
  onChange,
  target,
  name,
}: {
  descriptors: Record<string, string>;
  value: number | null;
  onChange: (level: number) => void;
  target?: number | null;
  name: string;
}) {
  return (
    <div role="radiogroup" aria-label="Level" className="grid gap-1.5">
      {SKILL_LEVELS.map((n) => (
        <label
          key={n}
          className={clsx(
            "flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
            value === n ? "bg-brand-soft shadow-[inset_0_0_0_1px_var(--brand)]" : "hover:bg-sunken",
          )}
        >
          <input type="radio" name={name} className="mt-1 accent-[var(--brand)]" checked={value === n} onChange={() => onChange(n)} />
          <span className="min-w-0">
            <span className="font-semibold">
              P{n} {LEVEL_NAMES[n as Level]}
            </span>
            {target === n ? <span className="ml-2 text-xs font-medium text-gold">Role target</span> : null}
            <span className="block text-muted">{descriptors[String(n)] ?? "—"}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

export async function api<T = Record<string, unknown>>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(url, {
    method: init?.method ?? (init?.body ? "POST" : "GET"),
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${response.status}).`);
  return data as T;
}

export const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
