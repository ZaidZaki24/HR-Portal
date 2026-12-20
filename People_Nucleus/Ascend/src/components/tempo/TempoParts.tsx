"use client";

import clsx from "clsx";
import { Headphones, Heart, Rocket, Sparkles, Store } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/* Small shared pieces for Tempo screens. */

export const CATEGORY_META: Record<string, { icon: LucideIcon; tone: string; gradient: string }> = {
  "AI Fluency": { icon: Sparkles, tone: "text-ai", gradient: "from-ai/80 to-brand/70" },
  "Lead the Change": { icon: Rocket, tone: "text-brand", gradient: "from-brand/80 to-ai/60" },
  "Digital Ecosystem and Customer": { icon: Store, tone: "text-info", gradient: "from-info/80 to-brand/60" },
  "Me at My Best": { icon: Heart, tone: "text-gold", gradient: "from-gold/80 to-warning/60" },
};

export const metaFor = (category: string) =>
  CATEGORY_META[category] ?? { icon: Headphones, tone: "text-muted", gradient: "from-brand/70 to-ai/60" };

/** Cover art, or a category-coloured tile when a title has none. */
export function TrackCover({
  url,
  title,
  category,
  className,
  rounded = "rounded-xl",
}: {
  url?: string | null;
  title: string;
  category: string;
  className?: string;
  rounded?: string;
}) {
  const meta = metaFor(category);
  const Icon = meta.icon;
  return (
    <span className={clsx("relative block shrink-0 overflow-hidden bg-sunken", rounded, className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- covers come from uploads and remote catalogues
        <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <span className={clsx("grid h-full w-full place-items-center bg-gradient-to-br text-white", meta.gradient)} aria-hidden>
          <Icon size={28} />
        </span>
      )}
      <span className="sr-only">{title}</span>
    </span>
  );
}

/** A few bars that dance while a title is playing. */
export function NowPlayingBars({ playing, className }: { playing: boolean; className?: string }) {
  return (
    <span className={clsx("inline-flex h-3.5 items-end gap-[2px]", className)} aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="w-[3px] rounded-sm bg-current"
          style={{
            height: playing ? undefined : "35%",
            animation: playing ? `tempo-bars 0.9s ${i * 0.18}s ease-in-out infinite` : undefined,
          }}
        />
      ))}
    </span>
  );
}
