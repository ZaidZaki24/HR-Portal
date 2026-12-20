import { apiClient } from "@/lib/api/server";
import { SHOW_HELP_TEXT } from "@/lib/copy";
import {
  answerMeta,
  confidenceText,
  sourcesText,
  type PayAnswer,
} from "@/lib/pay-explain";

import { AskPayExplainerForm } from "./explain-forms";

/**
 * The Pay Explainer under a person's letter (plan R3-5B; plain BRD sections
 * 11 and 13; A-282 to A-286). Their own questions come back from the log, so
 * what is shown is what was kept. Every figure in an answer is one of the
 * facts listed under "Where this comes from", copied by the backend from the
 * letter's own calculation; nothing here works anything out.
 */

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";

export async function PayExplainerPanel({
  year,
  scope,
}: {
  year: number;
  /** Which letter it sits under: the same questions show under both. */
  scope: "bonus" | "salary";
}) {
  const api = await apiClient();
  const { data } = await api.GET("/api/v1/pay/explain/{plan_year}/mine", {
    params: { path: { plan_year: year } },
  });
  const answers = data?.questions ?? [];
  const headingId = `pay-explainer-${scope}-heading`;
  return (
    <section
      aria-labelledby={headingId}
      className={PANEL}
      data-testid={`pay-explainer-${scope}`}
    >
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="title-section">
          Ask the Pay Explainer
        </h2>
        {SHOW_HELP_TEXT ? (
          <p className="text-muted-foreground text-sm">
            It explains your letters from the steps behind them and lists the
            facts it used. It does not decide anything.
          </p>
        ) : null}
      </div>
      <AskPayExplainerForm year={year} idScope={`explain-${scope}`} />
      {answers.length ? (
        <ol
          className="border-border divide-border divide-y border-t text-sm"
          aria-label="Your earlier questions"
          data-testid="pay-explainer-answers"
        >
          {answers.map((answer) => (
            <AnswerItem key={answer.id} answer={answer} />
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground text-sm">No questions yet.</p>
      )}
    </section>
  );
}

function AnswerItem({ answer }: { answer: PayAnswer }) {
  const confidence = confidenceText(answer.confidence);
  return (
    <li
      className="flex flex-col gap-1.5 py-3"
      data-testid="pay-explainer-answer"
    >
      <p className="text-muted-foreground break-words" dir="auto">
        {answer.question}
      </p>
      <p className="break-words whitespace-pre-line" dir="auto">
        {answer.answer}
      </p>
      <p className="text-muted-foreground text-xs tabular-nums">
        {answerMeta(answer)}
      </p>
      {answer.sources.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            Where this comes from
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            <p className="text-muted-foreground text-xs">
              {sourcesText(answer.sources.length)}
              {confidence ? `. Confidence: ${confidence}` : ""}
            </p>
            <dl className="border-border divide-border divide-y border-y">
              {answer.sources.map((source) => (
                <div
                  key={source.key}
                  className="flex flex-col gap-0.5 py-2 sm:flex-row sm:justify-between sm:gap-6"
                >
                  <dt className="text-muted-foreground">{source.label}</dt>
                  <dd className="tabular-nums sm:text-right">{source.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </details>
      ) : null}
    </li>
  );
}
