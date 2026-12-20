import {
  anyFlag,
  basisText,
  farApartText,
  flagRuleTexts,
  sentenceGroups,
  sourcesOf,
  underLineText,
  type IncrementBudget,
  type IncrementExplanation,
} from "@/lib/increment-agent";

/**
 * The Increment Agent beside one budget's options (plan R3-4C, slice 1;
 * owner's answers A-264 to A-268): its comparison in plain words with the
 * sources one tap away, and the year's pay-equity flags as counts per grade
 * band, never a name. It sits above the option cards and never on the
 * approve button: the CPO decides. Every sentence and count is the API's.
 */

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";
const SUMMARY =
  "text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium";

/** One line for the whole build when the agent is off for the viewer's entity. */
export function IncrementOff({ message }: { message: string }) {
  return (
    <p
      role="status"
      className="text-muted-foreground text-sm"
      data-testid="increment-agent-off"
    >
      {message}
    </p>
  );
}

export function IncrementPanel({
  budget,
  explanation,
}: {
  budget: IncrementBudget;
  explanation: IncrementExplanation;
}) {
  const headingId = `increment-${budget.entity_ref}-${budget.currency}`;
  const groups = sentenceGroups(budget);
  const sources = sourcesOf(budget);
  const rules = explanation.flag_rules;
  const words = rules ? flagRuleTexts(rules) : null;
  const basis = basisText(explanation.flags_basis);
  return (
    <section
      aria-labelledby={headingId}
      className={PANEL}
      data-testid="increment-agent"
    >
      <div>
        <h3 id={headingId} className="text-base font-medium">
          Increment Agent
        </h3>
        <p className="text-muted-foreground text-sm">
          Explains the options; every figure is copied from their calculations.
          It never chooses one: the CPO approves an option.
        </p>
      </div>

      {budget.note ? (
        <p role="status" className="text-sm">
          {budget.note}
        </p>
      ) : null}

      {groups.length ? (
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          {groups.map((group) => (
            <div key={group.heading} className="flex min-w-0 flex-col gap-1.5">
              <h4 className="text-sm font-medium">{group.heading}</h4>
              <ul className="flex flex-col gap-1.5 text-sm">
                {group.sentences.map((sentence, i) => (
                  <li
                    key={`${sentence.kind}-${sentence.option}-${i}`}
                    className="break-words"
                    dir="auto"
                  >
                    {sentence.text}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}

      {sources.length ? (
        <details>
          <summary className={SUMMARY}>Where these come from</summary>
          <ul className="text-muted-foreground mt-2 flex list-disc flex-col gap-1 pl-5 text-xs">
            {sources.map((source) => (
              <li key={source}>{source}</li>
            ))}
            <li>
              Confidence high: copied from the options&apos; calculations.
            </li>
          </ul>
        </details>
      ) : null}

      <div className="border-border flex flex-col gap-2 border-t pt-4">
        <h4 className="text-sm font-medium">Pay-equity flags</h4>
        {words === null ? (
          <p className="text-muted-foreground text-sm" role="status">
            {explanation.flags_note ?? "No flags for this plan year."}
          </p>
        ) : (
          <>
            <p className="text-muted-foreground text-sm">
              Counts only, never a name. {basis}
              {rules ? ` Increment flags, version ${rules.version_no}.` : ""}
            </p>
            {budget.flags.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="increment-flags">
                  <caption className="sr-only">
                    Pay-equity flags for {budget.entity_name}, {budget.currency}
                    , by grade band
                  </caption>
                  <thead>
                    <tr className="text-muted-foreground border-border border-b text-left">
                      <th scope="col" className="py-2 pr-4 font-medium">
                        Grade band
                      </th>
                      <th scope="col" className="py-2 pr-4 font-medium">
                        Far apart
                      </th>
                      <th scope="col" className="py-2 font-medium">
                        Under the line
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {budget.flags.map((band) => (
                      <tr key={band.grade_band}>
                        <th
                          scope="row"
                          className="py-2 pr-4 text-left font-normal"
                        >
                          {band.grade_band}
                        </th>
                        <td className="py-2 pr-4 tabular-nums">
                          {farApartText(band)}
                        </td>
                        <td className="py-2 tabular-nums">
                          {underLineText(band)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                Nobody in this budget&apos;s review today.
              </p>
            )}
            {budget.flags.length && !anyFlag(budget.flags) ? (
              <p className="text-sm" role="status">
                No pay-equity flags in this budget.
              </p>
            ) : null}
            <dl className="text-muted-foreground grid gap-1 text-xs sm:grid-cols-[auto_1fr] sm:gap-x-3">
              <dt className="font-medium">Far apart</dt>
              <dd>{words.farApart}</dd>
              <dt className="font-medium">Under the line</dt>
              <dd>{words.underLine}</dd>
            </dl>
          </>
        )}
      </div>
    </section>
  );
}
