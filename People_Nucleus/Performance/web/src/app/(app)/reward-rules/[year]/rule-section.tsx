import Link from "next/link";

import { formatDateTime } from "@/lib/format";
import {
  cellText,
  formatMinor,
  rowsOf,
  scalarOf,
  SPECS,
  type Rule,
} from "@/lib/reward-rules";

/**
 * One rule as set: its single values and its tables, the version, who set it
 * and why, and what still blocks the year's approval in it. Every figure is
 * the API's, shown as stored.
 */
export function RuleSection({ year, rule }: { year: number; rule: Rule }) {
  const spec = SPECS[rule.kind];
  const content = rule.content;
  const headingId = `rule-${rule.kind}`;
  return (
    <section
      aria-labelledby={headingId}
      className="glass rounded-2xl border p-5 sm:p-6"
      data-testid={`rule-${rule.kind}`}
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={headingId} className="title-sub">
          {rule.label}
        </h3>
        <Link
          href={`/reward-rules/${year}?open=${rule.kind}`}
          scroll={false}
          className="focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-md px-1 text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 md:min-h-8"
        >
          {rule.allowed_actions.includes("change") ? "Change" : "Versions"}
          <span className="sr-only"> {rule.label.toLowerCase()}</span>
        </Link>
      </div>
      {rule.version_no === null ? (
        <p className="text-muted-foreground text-sm">
          Not set yet.
          {rule.needed_for_approval
            ? ""
            : " The year can be approved without it."}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground mb-4 text-xs">
            Version {rule.version_no}
            {rule.created_by && rule.created_at ? (
              <>
                {" · "}
                <span dir="auto">{rule.created_by.display_name}</span>,{" "}
                <span className="tabular-nums">
                  {formatDateTime(rule.created_at)}
                </span>
              </>
            ) : null}
            {rule.reason ? (
              <>
                {" · "}
                <span dir="auto">{rule.reason}</span>
              </>
            ) : null}
          </p>
          {spec.scalars.length > 0 ? (
            <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              {spec.scalars.map((scalar) => (
                <div key={scalar.key} className="contents">
                  <dt className="text-muted-foreground">{scalar.label}</dt>
                  <dd className="tabular-nums">
                    {cellText(scalar, scalarOf(content, scalar.key))}
                  </dd>
                </div>
              ))}
              {rule.kind === "payout_curve" &&
              scalarOf(content, "curve_version") ? (
                <div className="contents">
                  <dt className="text-muted-foreground">Curve version</dt>
                  <dd className="tabular-nums">
                    {String(scalarOf(content, "curve_version"))}
                  </dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          {spec.lists.map((list) => {
            const rows = rowsOf(content, list);
            return (
              <div
                key={list.path}
                // Keyboard users can scroll a wide table on a phone.
                tabIndex={0}
                role="region"
                aria-label={`${rule.label}: ${list.title}`}
                className="focus-visible:ring-ring/50 mb-4 overflow-x-auto rounded-md outline-none last:mb-0 focus-visible:ring-3"
              >
                <table className="w-full min-w-[28rem] text-sm">
                  <caption className="text-muted-foreground mb-1 text-left text-xs">
                    {list.title}
                  </caption>
                  <thead>
                    <tr className="border-border border-b">
                      {list.columns.map((column) => (
                        <th
                          key={column.key}
                          scope="col"
                          className="text-muted-foreground py-1.5 pr-4 text-left font-medium"
                        >
                          {column.label}
                        </th>
                      ))}
                      {rule.kind === "sti_tiers" ? (
                        <th
                          scope="col"
                          className="text-muted-foreground py-1.5 text-right font-medium"
                        >
                          Monthly salaries
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr
                        key={i}
                        className="border-border border-b last:border-0"
                      >
                        {list.columns.map((column) => (
                          <td
                            key={column.key}
                            className="py-1.5 pr-4 tabular-nums"
                            dir="auto"
                          >
                            {column.key === "amount_minor"
                              ? formatMinor(
                                  row.amount_minor,
                                  String(row.currency),
                                )
                              : cellText(column, row[column.key])}
                          </td>
                        ))}
                        {rule.kind === "sti_tiers" ? (
                          <td className="py-1.5 text-right tabular-nums">
                            {rule.target_salaries?.[i] ?? ""}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                    {rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={list.columns.length}
                          className="text-muted-foreground py-1.5"
                        >
                          None.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            );
          })}
        </>
      )}
      {rule.missing.length > 0 ? (
        <ul
          className="text-muted-foreground mt-3 flex flex-col gap-0.5 text-sm"
          aria-label={`Still missing in ${rule.label.toLowerCase()}`}
        >
          {rule.missing.map((issue) => (
            <li key={`${issue.field}-${issue.code}`}>
              Still missing: {issue.message}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
