import { apiClient } from "@/lib/api/server";
import {
  FLAG_KIND_LABELS,
  notCoveredText,
  othersText,
  sentencesOf,
  sourcesOf,
} from "@/lib/increment-briefing";

import { IncrementOff } from "./increment-panel";

/**
 * The Increment Agent's briefing of one pay review sheet (plan R3-4C, slice
 * 2; owner's answers A-307 to A-310), above the sheet's people. The sheet in
 * plain words, then the people flagged, named only where the caller may read
 * their pay. It describes and never says what to set: the manager decides,
 * and every move stays in the forms below. Every sentence, name and count is
 * the API's; the flags are worked out by rules, never by the agent.
 */

// Inside the sheet's own panel, so ruled off rather than another card.
const SECTION = "border-border flex flex-col gap-4 border-y py-4";
const SUMMARY =
  "text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium";

export async function SheetBriefing({
  year,
  sheetId,
}: {
  year: number;
  sheetId: string;
}) {
  const api = await apiClient();
  const { data: briefing } = await api.GET(
    "/api/v1/pay/salary-review/{plan_year}/desk/sheets/{sheet_id}/briefing",
    { params: { path: { plan_year: year, sheet_id: sheetId } } },
  );
  if (!briefing) return null; // the sheet itself says what it can; the briefing is extra
  if (!briefing.enabled) {
    return <IncrementOff message={briefing.off_message ?? ""} />;
  }
  const facts = sentencesOf(briefing, "facts");
  const flagSentences = sentencesOf(briefing, "flags");
  const sources = sourcesOf(briefing);
  const left = notCoveredText(briefing);
  return (
    <section
      aria-labelledby="briefing-heading"
      className={SECTION}
      data-testid="sheet-briefing"
    >
      <div>
        <h3 id="briefing-heading" className="text-base font-medium">
          Increment Agent: this sheet
        </h3>
        <p className="text-muted-foreground text-sm">
          Describes the sheet from its calculations. It never says what to set:
          the increases are the manager&apos;s.
          {briefing.final
            ? " The review is signed off; nothing changes now."
            : ""}
        </p>
      </div>

      {briefing.note ? (
        <p role="status" className="text-sm">
          {briefing.note}
        </p>
      ) : null}

      {facts.length || flagSentences.length ? (
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          {facts.length ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              <h4 className="text-sm font-medium">The sheet</h4>
              <ul className="flex flex-col gap-1.5 text-sm">
                {facts.map((sentence, i) => (
                  <li key={`facts-${i}`} className="break-words" dir="auto">
                    {sentence.text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {flagSentences.length ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              <h4 className="text-sm font-medium">Flags</h4>
              <ul className="flex flex-col gap-1.5 text-sm">
                {flagSentences.map((sentence, i) => (
                  <li key={`flags-${i}`} className="break-words" dir="auto">
                    {sentence.text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {briefing.flags.length ? (
        <div className="border-border flex flex-col gap-2 border-t pt-4">
          <h4 className="text-sm font-medium">Who is flagged</h4>
          <ul
            className="divide-border divide-y text-sm"
            data-testid="briefing-flags"
          >
            {briefing.flags.map((flag, i) => {
              const others = othersText(flag);
              return (
                <li
                  key={`${flag.person.person_ref}-${flag.kind}-${i}`}
                  className="flex flex-col gap-0.5 py-2"
                >
                  <span className="break-words" dir="auto">
                    <span className="font-medium">
                      {flag.person.display_name}
                    </span>{" "}
                    {flag.words}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {FLAG_KIND_LABELS[flag.kind]}
                    {others ? `. ${others}.` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          {briefing.flag_rules ? (
            <p className="text-muted-foreground text-xs">
              Increment flags, version {briefing.flag_rules.version_no}. An odd
              award is the pay review desk&apos;s own check on the increases set
              so far; it warns and never stops a submission.
            </p>
          ) : null}
        </div>
      ) : null}

      {left ? <p className="text-muted-foreground text-sm">{left}</p> : null}

      {sources.length ? (
        <details>
          <summary className={SUMMARY}>Where these come from</summary>
          <ul className="text-muted-foreground mt-2 flex list-disc flex-col gap-1 pl-5 text-xs">
            {sources.map((source) => (
              <li key={source}>{source}</li>
            ))}
            <li>
              Confidence high: copied from the sheet&apos;s calculations and the
              desk&apos;s checks.
            </li>
          </ul>
        </details>
      ) : null}
    </section>
  );
}
