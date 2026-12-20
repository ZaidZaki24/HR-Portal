import Link from "next/link";

import {
  bottomRateText,
  bottomRatioText,
  countsText,
  dimensionMeta,
  fairnessHeadline,
  flagRecordText,
  flagsHeadline,
  groupRateText,
  kindLabel,
  liveBasis,
  rateHeading,
  topWords,
  triggerText,
  ratioText,
  skewNote,
  skewShareText,
  testsBottom,
  type CalibrationSkew,
  type EvidencePack,
  type FairnessBasis,
  type FairnessDimension,
  type FairnessLive,
  type FairnessReport,
  type FlagRecord,
} from "@/lib/calibration-agent";
import { formatDateTime, formatDayOf } from "@/lib/format";
import { peopleText } from "@/lib/ratings";
import { cn } from "@/lib/utils";

import { CloseFlagForm } from "./rating-forms";
import { PANEL } from "./rating-parts";

/**
 * The Calibration Agent's evidence pack, the skew of a room's group and the
 * four-fifths report (plan R3-2C; A-250 to A-253), as the API sent them.
 * Every figure is the backend's; nothing here names a rating to give.
 */

const SUMMARY =
  "text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium";

/**
 * `own`: the person's own pack after the release date (plan R3-2D slice 2):
 * the evidence as their own rules let them read it, no flags, no questions.
 */
export function EvidencePackPanel({
  pack,
  own = false,
}: {
  pack: EvidencePack;
  own?: boolean;
}) {
  const open = pack.flag_records.filter((r) => r.status === "open");
  const closed = pack.flag_records.filter((r) => r.status !== "open");
  const recorded = pack.flag_records.length > 0;
  return (
    <section
      aria-labelledby="evidence-heading"
      className={PANEL}
      data-testid="evidence-pack"
    >
      <div>
        <h2 id="evidence-heading" className="title-section">
          {own ? "Your evidence" : "Evidence pack"}
        </h2>
        <p className="text-muted-foreground text-sm">
          {own ? (
            "What your rating was decided on, as you may read it."
          ) : (
            <>
              From the Calibration Agent. The flags follow the year&apos;s rules
              {pack.rules_version !== null
                ? ` (version ${pack.rules_version})`
                : ""}
              ; a person decides the rating, and closes each flag with one line
              before the stage closes.
            </>
          )}
        </p>
      </div>
      {!pack.enabled ? (
        <p role="status" className="text-sm">
          {pack.off_message}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Rating as it stands</dt>
              <dd className="font-semibold">{pack.rating ?? "None yet"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">What score</dt>
              <dd className="tabular-nums">{pack.what_score ?? "Not yet"}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-muted-foreground">Evidence</dt>
              <dd>{countsText(pack)}</dd>
            </div>
          </dl>

          {own ? null : (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">Flags</h3>
              <p className="text-muted-foreground text-sm" role="status">
                {flagsHeadline(pack)}
              </p>
              {recorded && open.length ? (
                <ul
                  className="flex flex-col gap-4 text-sm"
                  aria-label="Open flags"
                >
                  {open.map((record) => (
                    <FlagRecordItem
                      key={record.id}
                      record={record}
                      year={pack.plan_year}
                      mayClose={pack.may_close_flags}
                    />
                  ))}
                </ul>
              ) : !recorded && pack.flags.length ? (
                <ul className="flex flex-col gap-3 text-sm" aria-label="Flags">
                  {pack.flags.map((flag) => (
                    <li
                      key={flag.kind}
                      className="border-warning flex flex-col gap-0.5 border-l-2 pl-3"
                    >
                      <span className="font-medium">{flag.kind_words}</span>
                      <span>{flag.words}</span>
                      <span className="text-muted-foreground text-xs">
                        Sources: {flag.sources.join("; ")}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {closed.length ? (
                <details>
                  <summary className={SUMMARY}>
                    Closed flags ({closed.length})
                  </summary>
                  <ul
                    className="mt-3 flex flex-col gap-3 text-sm"
                    aria-label="Closed flags"
                  >
                    {closed.map((record) => (
                      <FlagRecordItem
                        key={record.id}
                        record={record}
                        year={pack.plan_year}
                        mayClose={false}
                      />
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          )}

          {pack.prompts.length || pack.prompts_note ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">
                Questions for the meeting{" "}
                <span className="bg-surface-2 text-muted-foreground ml-1 rounded-full px-2 py-0.5 text-xs font-normal">
                  Draft
                </span>
              </h3>
              {pack.prompts_note ? (
                <p className="text-muted-foreground text-sm">
                  {pack.prompts_note}
                </p>
              ) : null}
              <ul className="flex flex-col gap-2 text-sm">
                {pack.prompts.map((prompt) => (
                  <li key={prompt.flag} className="flex flex-col gap-0.5">
                    <span>{prompt.text}</span>
                    <span className="text-muted-foreground text-xs">
                      {prompt.source}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Past years</h3>
            {pack.history.length ? (
              <ul className="flex flex-col gap-1 text-sm">
                {pack.history.map((past) => (
                  <li key={past.plan_year}>
                    <span className="tabular-nums">{past.plan_year}</span>
                    {": "}
                    <span className="font-semibold">{past.code}</span>
                    {past.label ? (
                      <span dir="auto"> ({past.label})</span>
                    ) : null}
                    <span className="text-muted-foreground">
                      {" "}
                      · {past.source_words}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                No past ratings you may see.
              </p>
            )}
          </div>

          {pack.feedback.length ? (
            <details>
              <summary className={SUMMARY}>
                Feedback you may read ({pack.feedback.length})
              </summary>
              <ul className="mt-3 flex flex-col gap-3 text-sm">
                {pack.feedback.map((item) => (
                  <li
                    key={item.id}
                    className="border-border flex flex-col gap-0.5 border-l-2 pl-3"
                  >
                    <span className="text-muted-foreground text-xs">
                      {item.kind_words}
                      {" · "}
                      <span dir="auto">
                        {item.giver?.display_name ??
                          "A peer who hid their name"}
                      </span>
                      {" · "}
                      <span className="tabular-nums">
                        {formatDayOf(item.given_at)}
                      </span>
                      {item.kpi_name ? (
                        <>
                          {" · "}
                          <span dir="auto">{item.kpi_name}</span>
                        </>
                      ) : null}
                    </span>
                    <span dir="auto" className="break-words">
                      {item.text}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          {pack.check_ins.length ? (
            <details>
              <summary className={SUMMARY}>
                Check-in summaries you may read ({pack.check_ins.length})
              </summary>
              <ul className="mt-3 flex flex-col gap-3 text-sm">
                {pack.check_ins.map((c) => (
                  <li
                    key={c.id}
                    className="border-border flex flex-col gap-1 border-l-2 pl-3"
                  >
                    <span className="text-muted-foreground text-xs">
                      With <span dir="auto">{c.manager.display_name}</span>
                      {c.confirmed_at ? (
                        <>
                          , confirmed{" "}
                          <span className="tabular-nums">
                            {formatDayOf(c.confirmed_at)}
                          </span>
                        </>
                      ) : null}
                    </span>
                    <span dir="auto" className="break-words">
                      <span className="text-muted-foreground">Went well: </span>
                      {c.went_well}
                    </span>
                    <span dir="auto" className="break-words">
                      <span className="text-muted-foreground">
                        To improve:{" "}
                      </span>
                      {c.to_improve}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}

/** One flag kept as a record: its words, sources and state; open, with the
 * close form for whoever holds the rating's stage. */
function FlagRecordItem({
  record,
  year,
  mayClose,
}: {
  record: FlagRecord;
  year: number;
  mayClose: boolean;
}) {
  const isOpen = record.status === "open";
  return (
    <li
      className={cn(
        "flex flex-col gap-1 border-l-2 pl-3",
        isOpen ? "border-warning" : "border-border",
      )}
      data-testid="flag-record"
    >
      <span className="font-medium">{record.kind_words}</span>
      <span>{record.words}</span>
      <span className="text-muted-foreground text-xs">
        Sources: {record.sources.join("; ")}
      </span>
      <span className="text-xs">
        {flagRecordText(record)}
        {record.closed_at ? (
          <>
            {", "}
            <span className="tabular-nums">
              {formatDateTime(record.closed_at)}
            </span>
          </>
        ) : null}
      </span>
      {record.note ? (
        <span className="break-words" dir="auto">
          {record.note}
        </span>
      ) : null}
      {isOpen && mayClose ? (
        <div className="mt-2">
          <CloseFlagForm year={year} flagId={record.id} />
        </div>
      ) : null}
    </li>
  );
}

/** The parts of a room's group off the agreed curve: counts, never names. */
export function SkewPanel({ skew }: { skew: CalibrationSkew }) {
  const note = skewNote(skew);
  return (
    <section
      aria-labelledby="skew-heading"
      className={PANEL}
      data-testid="calibration-skew"
    >
      <div>
        <h2 id="skew-heading" className="title-section">
          Skew in this group
        </h2>
        <p className="text-muted-foreground text-sm">
          By manager, unit, grade and length of service, against the agreed
          curve. From the Calibration Agent; counts only.
        </p>
      </div>
      {note ? (
        <p role="status" className="text-muted-foreground text-sm">
          {note}
        </p>
      ) : (
        <ul className="divide-border flex flex-col divide-y text-sm">
          {skew.skew.map((part) => (
            <li
              key={`${part.by}|${part.label}`}
              className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:gap-4"
            >
              <span className="text-muted-foreground w-40 shrink-0 text-xs">
                {part.by_words}
              </span>
              <span
                className="min-w-0 flex-1 font-medium break-words"
                dir="auto"
              >
                {part.label}
                <span className="text-muted-foreground font-normal">
                  {" "}
                  · {peopleText(part.people)}
                </span>
              </span>
              <span className="tabular-nums">
                {part.shares
                  .map((s) => `${skewShareText(s)} (${s.flag_words})`)
                  .join("; ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const HEAD = "py-2 pr-4 font-medium";

/** Each dimension's groups, counts only (A-253); where the bottom test ran
 * (A-320), its NI and U rate against the lowest group's beside it. Groups
 * too small to conclude show their size only. */
function FairnessDimensions({
  dimensions,
  basis,
  people,
}: {
  dimensions: FairnessDimension[];
  basis: FairnessBasis;
  people: number;
}) {
  const bottom = testsBottom(dimensions);
  return (
    <>
      {dimensions.map((dimension) => (
        <div key={dimension.dimension} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            {dimension.dimension_words}
            <span className="text-muted-foreground font-normal">
              {" "}
              · {dimensionMeta(dimension, { people })}
            </span>
          </h3>
          {dimension.groups.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Nothing recorded for anyone.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">
                  {dimension.dimension_words}: rate of {topWords(basis)}
                  {bottom ? " and of NI and U" : ""} by group
                </caption>
                <thead>
                  <tr className="text-muted-foreground border-border border-b text-left text-xs">
                    <th scope="col" className={HEAD}>
                      Group
                    </th>
                    <th scope="col" className={HEAD}>
                      {rateHeading(basis)}
                    </th>
                    <th scope="col" className={HEAD}>
                      Against the highest
                    </th>
                    <th scope="col" className={HEAD}>
                      Result
                    </th>
                    {bottom ? (
                      <>
                        <th scope="col" className={HEAD}>
                          NI and U rate
                        </th>
                        <th scope="col" className={HEAD}>
                          Against the lowest
                        </th>
                        <th scope="col" className="py-2 font-medium">
                          Result
                        </th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {dimension.groups.map((group) => (
                    <tr key={group.key} className="border-border border-b">
                      <th
                        scope="row"
                        className="max-w-[24ch] py-2 pr-4 text-left font-normal break-words"
                        dir="auto"
                      >
                        {group.label}
                      </th>
                      <td className="py-2 pr-4 tabular-nums">
                        {groupRateText(group, basis)}
                      </td>
                      <td className="py-2 pr-4 tabular-nums">
                        {ratioText(group)}
                      </td>
                      <td
                        className={cn(
                          "py-2 pr-4",
                          group.status === "fail" &&
                            "text-destructive font-medium",
                        )}
                      >
                        {group.status_words}
                      </td>
                      {bottom ? (
                        <>
                          <td className="py-2 pr-4 tabular-nums">
                            {bottomRateText(group)}
                          </td>
                          <td className="py-2 pr-4 tabular-nums">
                            {bottomRatioText(group)}
                          </td>
                          <td
                            className={cn(
                              "py-2",
                              group.bottom_status === "fail" &&
                                "text-destructive font-medium",
                            )}
                          >
                            {group.bottom_status_words ?? ""}
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

/** The rule in words, with the API's thresholds. */
function RuleText({
  basis,
  threshold,
  bottomLimit,
  minGroup,
}: {
  basis: FairnessBasis;
  threshold: string;
  bottomLimit: string | null | undefined;
  minGroup: number;
}) {
  return (
    <p className="text-muted-foreground text-xs">
      A group fails when its rate of {topWords(basis)} is below {threshold}% of
      the highest group&apos;s
      {bottomLimit
        ? `, or its rate of NI and U is above ${bottomLimit}% of the lowest group's`
        : ""}
      ; groups under {minGroup} people are too small to conclude.
    </p>
  );
}

/** One four-fifths report (A-253; A-320 from plan R3-2D slice 3). */
export function FairnessReportView({ report }: { report: FairnessReport }) {
  return (
    <div className="flex flex-col gap-5" data-testid="fairness-report">
      <div className="flex flex-col gap-1">
        <p
          className={cn(
            "text-sm font-medium",
            report.failed ? "text-destructive" : undefined,
          )}
        >
          {kindLabel(report)}: {fairnessHeadline(report)}
        </p>
        <p className="text-muted-foreground text-xs">
          {report.basis_words} · {peopleText(report.people)} · run{" "}
          {triggerText(report)} by{" "}
          <span dir="auto">{report.run_by.display_name}</span>,{" "}
          <span className="tabular-nums">{formatDateTime(report.run_at)}</span>
        </p>
        <RuleText
          basis={report}
          threshold={report.threshold_percent}
          bottomLimit={report.bottom_limit_percent}
          minGroup={report.min_group}
        />
      </div>
      <FairnessDimensions
        dimensions={report.dimensions}
        basis={report}
        people={report.people}
      />
    </div>
  );
}

/** The test on the ratings as they stand, never kept (A-320): a warning at
 * S3 and S4, a reason to look closer, never proof. The scopes are the
 * API's: everyone for the CPO and the Group CEO, a unit for its unit CXO and
 * HRBP. */
export function FairnessLiveView({
  live,
  year,
}: {
  live: FairnessLive;
  year: number;
}) {
  const basis = liveBasis(live);
  const href = (unit: string | null) =>
    `/ratings?tab=fairness&year=${year}${unit ? `&unit=${encodeURIComponent(unit)}` : ""}`;
  return (
    <div className="flex flex-col gap-5" data-testid="fairness-live">
      {live.scopes.length > 1 ? (
        <nav aria-label="Whose ratings" className="flex flex-wrap gap-2">
          {live.scopes.map((scope) => {
            const current = scope.unit_ref === live.scope.unit_ref;
            return (
              <Link
                key={scope.unit_ref ?? "everyone"}
                href={href(scope.unit_ref)}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-full border px-3 text-sm outline-none focus-visible:ring-3 md:min-h-8",
                  current
                    ? "border-brand text-foreground font-medium"
                    : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                <span dir="auto">{scope.unit_name}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}
      <div className="flex flex-col gap-1">
        <p
          className={cn(
            "text-sm font-medium",
            live.failed ? "text-destructive" : undefined,
          )}
        >
          <span dir="auto">{live.scope.unit_name}</span>:{" "}
          {fairnessHeadline(live)}
        </p>
        <p className="text-muted-foreground text-xs">
          On the ratings as they stand · {peopleText(live.people)} · worked out
          now, never kept
        </p>
        <RuleText
          basis={basis}
          threshold={live.threshold_percent}
          bottomLimit={live.bottom_limit_percent}
          minGroup={live.min_group}
        />
      </div>
      <FairnessDimensions
        dimensions={live.dimensions}
        basis={basis}
        people={live.people}
      />
    </div>
  );
}
