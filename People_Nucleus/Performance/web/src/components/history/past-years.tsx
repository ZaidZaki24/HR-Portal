import { ChevronDown } from "lucide-react";

import { formatDateTime, formatDay } from "@/lib/format";
import {
  competencySetLabel,
  goalStatusLabel,
  jobThen,
  plainWeight,
  reviewStatusLabel,
  reviewTitle,
  scoreText,
  yearHasContent,
  type HistoryGoal,
  type HistoryLink,
  type HistoryPerson,
  type HistoryReview,
  type HistoryYear,
} from "@/lib/history";

const SUMMARY =
  "focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9";

/**
 * Past years (I-12; A-218 to A-221): what ENABLE holds for one person from
 * before this system, newest year open. Read only, and only the sections
 * the API sends: goals and team goals for those who may see the person's
 * goals, reviews and the final rating for those who may see their ratings.
 * Every figure and word is ENABLE's, as the API gives it.
 */
export function PastYears({
  history,
  mine,
}: {
  history: HistoryPerson;
  mine: boolean;
}) {
  const years = history.years.filter(yearHasContent);
  if (years.length === 0) return null;
  return (
    <section
      id="past-years"
      aria-labelledby="past-years-heading"
      className="mb-10 scroll-mt-20"
      data-testid="past-years"
    >
      <div className="mb-3">
        <h2 id="past-years-heading" className="title-section">
          Past years
        </h2>
        <p className="text-muted-foreground mt-1 max-w-prose text-sm">
          {mine
            ? "Your goals, reviews and final ratings from ENABLE, before this system. Read only."
            : `${history.person.display_name}'s record from ENABLE, before this system. Read only.`}
        </p>
      </div>
      <div className="flex flex-col gap-3">
        {years.map((year, index) => (
          <YearPanel key={year.plan_year} year={year} open={index === 0} />
        ))}
      </div>
    </section>
  );
}

function YearPanel({ year, open }: { year: HistoryYear; open: boolean }) {
  const job = jobThen(year);
  return (
    <details
      open={open}
      className="glass group rounded-[14px] border"
      data-testid={`past-year-${year.plan_year}`}
    >
      <summary className="focus-visible:ring-ring/50 flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-[14px] px-5 py-3 outline-none focus-visible:ring-3 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold tabular-nums">{year.plan_year}</span>
          {job ? (
            <span className="text-muted-foreground truncate text-sm" dir="auto">
              {job}
            </span>
          ) : null}
        </span>
        {year.rating ? (
          <span className="flex flex-col items-end text-right text-sm">
            <span>
              <span className="text-muted-foreground">Final rating </span>
              <span className="font-semibold" data-testid="past-rating">
                {year.rating.code}
              </span>
            </span>
            <span className="text-muted-foreground text-xs" dir="auto">
              ENABLE: {year.rating.label}
            </span>
          </span>
        ) : null}
        <ChevronDown
          aria-hidden
          className="text-muted-foreground size-4 shrink-0 transition-transform duration-200 ease-out group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-6 px-5 pb-5">
        {year.manager ? (
          <p className="text-muted-foreground text-sm">
            Manager then: <span dir="auto">{year.manager.display_name}</span>
          </p>
        ) : null}
        {year.goals?.length ? <GoalList goals={year.goals} /> : null}
        {year.links_received?.length ? (
          <LinkList
            title="Team goals given to them"
            links={year.links_received}
            given={false}
          />
        ) : null}
        {year.links_given?.length ? (
          <LinkList
            title="Team goals they gave"
            links={year.links_given}
            given
          />
        ) : null}
        {year.reviews?.map((review) => (
          <ReviewBlock key={review.id} review={review} />
        ))}
        <p className="text-muted-foreground text-xs">
          From ENABLE, loaded{" "}
          <span className="tabular-nums">{formatDateTime(year.loaded_at)}</span>
        </p>
      </div>
    </details>
  );
}

function WeightText({ weight }: { weight: string | null }) {
  const plain = plainWeight(weight);
  return plain === null ? null : (
    <span className="shrink-0 text-right text-sm tabular-nums">{plain}%</span>
  );
}

function GoalList({ goals }: { goals: HistoryGoal[] }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">Goals</h3>
      <ol className="divide-border divide-y text-sm" aria-label="Goals">
        {goals.map((goal) => {
          const more =
            goal.description ||
            goal.excellence ||
            goal.manager_comment ||
            goal.milestones ||
            goal.due_date;
          return (
            <li key={goal.id} className="flex flex-col gap-1 py-2.5">
              <div className="flex items-start gap-3">
                <span className="min-w-0 flex-1 break-words" dir="auto">
                  {goal.title}
                </span>
                <WeightText weight={goal.weight} />
              </div>
              <span className="text-muted-foreground text-xs">
                {goalStatusLabel(goal.status)}
              </span>
              {more ? (
                <details>
                  <summary className={SUMMARY}>Details</summary>
                  <dl className="mt-2 flex flex-col gap-2">
                    <Words label="Achievement" text={goal.description} />
                    <Words label="Excellence" text={goal.excellence} />
                    <Words label="Milestones" text={goal.milestones} />
                    {goal.due_date ? (
                      <div>
                        <dt className="text-muted-foreground">Due</dt>
                        <dd className="tabular-nums">
                          {formatDay(goal.due_date)}
                        </dd>
                      </div>
                    ) : null}
                    <Words
                      label="Manager's comment"
                      text={goal.manager_comment}
                    />
                  </dl>
                </details>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function LinkList({
  title,
  links,
  given,
}: {
  title: string;
  links: HistoryLink[];
  given: boolean;
}) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      <ol className="divide-border divide-y text-sm" aria-label={title}>
        {links.map((link) => (
          <li key={link.id} className="flex flex-col gap-1 py-2.5">
            <div className="flex items-start gap-3">
              <span className="min-w-0 flex-1 break-words" dir="auto">
                {link.title}
              </span>
              <WeightText weight={link.member_weight} />
            </div>
            <span className="text-muted-foreground text-xs">
              {given ? "To " : "From "}
              <span dir="auto">
                {given ? link.member.display_name : link.leader.display_name}
              </span>
            </span>
            {link.member_kpi ? (
              <details>
                <summary className={SUMMARY}>Their KPI</summary>
                <p className="mt-2 break-words whitespace-pre-line" dir="auto">
                  {link.member_kpi}
                </p>
              </details>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

function ReviewBlock({ review }: { review: HistoryReview }) {
  const wrote =
    review.employee_values_feedback ||
    review.manager_values_feedback ||
    review.goals.some((g) => g.employee_feedback || g.manager_feedback);
  return (
    <div
      className="border-border flex flex-col gap-3 border-l-2 pl-4"
      data-testid={`past-review-${review.half}`}
    >
      <div>
        <h3 className="text-sm font-medium">{reviewTitle(review.half)}</h3>
        <p className="text-muted-foreground text-xs">
          {reviewStatusLabel(review.status)}
          {review.manager ? (
            <>
              {", manager "}
              <span dir="auto">{review.manager.display_name}</span>
            </>
          ) : null}
          {review.manager_action_on ? (
            <>
              {", finished "}
              <span className="tabular-nums">
                {formatDateTime(review.manager_action_on)}
              </span>
            </>
          ) : null}
        </p>
      </div>
      {review.manager_values_label ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Values: </span>
          <span dir="auto">{review.manager_values_label}</span>
        </p>
      ) : null}
      {review.goals.length ? (
        <ol className="divide-border divide-y text-sm" aria-label="Goal levels">
          {review.goals.map((goal, index) => (
            <li
              key={`${goal.title}-${index}`}
              className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-start sm:gap-3"
            >
              <span className="min-w-0 flex-1 break-words" dir="auto">
                {goal.title}
              </span>
              <span className="text-muted-foreground sm:text-right" dir="auto">
                {goal.manager_level_label ?? "No level given"}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {review.competencies.length ? (
        <div
          // Keyboard users can scroll a wide table on a phone.
          tabIndex={0}
          role="region"
          aria-label={`${reviewTitle(review.half)}: competencies`}
          className="focus-visible:ring-ring/50 overflow-x-auto rounded-md outline-none focus-visible:ring-3"
        >
          <table className="w-full min-w-[28rem] text-sm">
            <caption className="sr-only">Competencies, scored 0 to 8</caption>
            <thead className="text-muted-foreground text-left text-xs">
              <tr className="border-border border-b">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Competency
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Set
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  Self
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Manager
                </th>
              </tr>
            </thead>
            <tbody>
              {review.competencies.map((c) => (
                <tr
                  key={`${c.competency_set}-${c.competency}`}
                  className="border-border border-b last:border-0"
                >
                  <td className="py-2 pr-3 break-words" dir="auto">
                    {c.competency}
                  </td>
                  <td className="text-muted-foreground py-2 pr-3">
                    {competencySetLabel(c.competency_set)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {scoreText(c.employee_score)}
                  </td>
                  <td className="py-2 text-right tabular-nums">
                    {scoreText(c.manager_score)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {wrote ? (
        <details>
          <summary className={SUMMARY}>What was written</summary>
          <dl className="mt-2 flex flex-col gap-3 text-sm">
            <Words
              label="The employee on values"
              text={review.employee_values_feedback}
            />
            <Words
              label="The manager on values"
              text={review.manager_values_feedback}
            />
            {review.goals.map((goal, index) =>
              goal.employee_feedback || goal.manager_feedback ? (
                <div
                  key={`${goal.title}-${index}`}
                  className="flex flex-col gap-1"
                >
                  <dt className="font-medium break-words" dir="auto">
                    {goal.title}
                  </dt>
                  {goal.employee_feedback ? (
                    <dd className="break-words whitespace-pre-line" dir="auto">
                      <span className="text-muted-foreground">Employee: </span>
                      {goal.employee_feedback}
                    </dd>
                  ) : null}
                  {goal.manager_feedback ? (
                    <dd className="break-words whitespace-pre-line" dir="auto">
                      <span className="text-muted-foreground">Manager: </span>
                      {goal.manager_feedback}
                    </dd>
                  ) : null}
                </div>
              ) : null,
            )}
          </dl>
        </details>
      ) : null}
    </div>
  );
}

function Words({ label, text }: { label: string; text: string | null }) {
  return text ? (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words whitespace-pre-line" dir="auto">
        {text}
      </dd>
    </div>
  ) : null;
}
