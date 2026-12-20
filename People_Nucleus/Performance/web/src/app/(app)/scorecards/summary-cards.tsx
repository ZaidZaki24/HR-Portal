import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

import { formatDateTime } from "@/lib/format";
import {
  scoreText,
  type ScorecardSummary,
  type SummaryCard,
} from "@/lib/results";

/**
 * Where JazzWorld and the person's own unit stand (A-122; SCR-07 *): for
 * everyone, at the top of Scorecards. Each card shows the score, or how many
 * lines are scored (A-121), and when the latest result arrived. Every figure
 * is the API's, shown at its final value.
 */
export function SummaryCards({ summary }: { summary: ScorecardSummary }) {
  const cards = [
    { title: "JazzWorld", card: summary.jazzworld },
    { title: "Your unit", card: summary.own_unit },
  ].filter((entry): entry is { title: string; card: SummaryCard } =>
    Boolean(entry.card),
  );
  if (cards.length === 0) return null;
  return (
    <section aria-label="Where we stand" className="mb-8">
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-3xl">
        {cards.map(({ title, card }) => (
          <li
            key={card.scorecard_id}
            className="glass lift group relative flex flex-col gap-3 rounded-2xl border p-4"
            data-testid="summary-card"
          >
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-xs font-medium">
                {title}
              </span>
              <ArrowUpRight
                aria-hidden
                className="text-ink-3 group-hover:text-brand-strong ml-auto size-4 transition-transform duration-200 ease-out group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transition-none"
              />
            </div>
            <Link
              href={`/scorecards/${card.scorecard_id}`}
              className="focus-visible:after:ring-ring/50 font-medium outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3"
              dir="auto"
            >
              {card.name}
            </Link>
            <p
              className={
                card.score_percent !== null
                  ? "text-2xl font-semibold tabular-nums"
                  : "text-sm tabular-nums"
              }
            >
              {scoreText(card)}
            </p>
            <p className="text-muted-foreground text-xs">
              {card.latest_arrived_at
                ? `Latest result ${formatDateTime(card.latest_arrived_at)}`
                : "No results yet"}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
