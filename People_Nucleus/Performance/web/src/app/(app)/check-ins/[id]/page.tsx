import Link from "next/link";

import { PageHeader } from "@/components/states";
import { apiClient, found } from "@/lib/api/server";
import {
  recordingText,
  statusText,
  whenText,
  type CheckIn,
  type Summary,
} from "@/lib/check-ins";
import { formatDateTime, formatDay } from "@/lib/format";
import { getSession } from "@/lib/session";

import { BackLink } from "../../kpis/back-link";
import {
  CommentForm,
  ConfirmForm,
  RescheduleForm,
  StepButton,
  SummaryForm,
} from "../check-in-actions";

const SECTION = "border-border mb-10 border-t pt-6";
const LINK = "text-sm underline underline-offset-4";

function SummaryView({ summary }: { summary: Summary }) {
  return (
    <div
      className="max-w-2xl text-sm"
      data-testid={`summary-v${summary.version_no}`}
    >
      <p className="text-muted-foreground mb-3 text-xs">
        Version {summary.version_no}, sent by {summary.sent_by.display_name},{" "}
        {formatDateTime(summary.sent_at)}
        {summary.from_agent ? ". Started from a Feedback Agent draft." : "."}
      </p>
      <dl className="grid gap-x-6 gap-y-3 [overflow-wrap:anywhere] sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-muted-foreground">What went well</dt>
        <dd className="whitespace-pre-line" dir="auto">
          {summary.went_well}
        </dd>
        <dt className="text-muted-foreground">What to improve</dt>
        <dd className="whitespace-pre-line" dir="auto">
          {summary.to_improve}
        </dd>
        <dt className="text-muted-foreground">Actions</dt>
        <dd>
          {summary.actions.length === 0 ? (
            "None"
          ) : (
            <ul className="flex flex-col gap-1">
              {summary.actions.map((action, index) => (
                <li key={index} dir="auto">
                  <bdi>{action.text}</bdi> (
                  <bdi>{action.owner.display_name}</bdi>
                  {action.due_date ? `, by ${formatDay(action.due_date)}` : ""})
                </li>
              ))}
            </ul>
          )}
        </dd>
        {summary.disagreements.length > 0 ? (
          <>
            <dt className="text-muted-foreground">Where you disagreed</dt>
            <dd>
              <ul className="flex flex-col gap-1">
                {summary.disagreements.map((d, index) => (
                  <li key={index} dir="auto">
                    <bdi>{d.person.display_name}</bdi>: “<bdi>{d.words}</bdi>”
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
        {summary.kpis.length > 0 ? (
          <>
            <dt className="text-muted-foreground">KPIs</dt>
            <dd dir="auto">{summary.kpis.map((k) => k.name).join(", ")}</dd>
          </>
        ) : null}
      </dl>
      {summary.responses.map((r, index) => (
        <p
          key={index}
          className="border-border mt-3 border-l-2 pl-3"
          dir="auto"
        >
          <span className="text-muted-foreground text-xs">
            {r.kind === "confirm" ? "Confirmed" : "Comment"},{" "}
            {formatDateTime(r.at)}
          </span>
          {r.comment ? <span className="block">{r.comment}</span> : null}
        </p>
      ))}
    </div>
  );
}

function Agenda({ checkIn }: { checkIn: CheckIn }) {
  const agenda = checkIn.agenda;
  if (!agenda) return null;
  return (
    <dl className="grid max-w-2xl gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
      <dt className="text-muted-foreground">KPIs at risk</dt>
      <dd dir="auto">
        {agenda.kpis_at_risk.length === 0
          ? "None"
          : agenda.kpis_at_risk
              .map((k) => `${k.name} (${k.confidence.replace("_", " ")})`)
              .join(", ")}
      </dd>
      <dt className="text-muted-foreground">
        Feedback since the last check-in
      </dt>
      <dd className="tabular-nums">{agenda.feedback_since_last}</dd>
      <dt className="text-muted-foreground">Open actions</dt>
      <dd dir="auto">
        {agenda.open_actions.length === 0
          ? "None"
          : agenda.open_actions
              .map((a) => `${a.text} (${a.owner.display_name})`)
              .join("; ")}
      </dd>
    </dl>
  );
}

/**
 * One check-in (section 6; plan R2-2B): its time and Teams link, the agenda,
 * notes only or a consented recording, the summary and the employee's answer.
 * Every control comes from the backend's `allowed_actions`.
 */
export default async function CheckInPage(props: PageProps<"/check-ins/[id]">) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;
  const showTranscript = (await props.searchParams).transcript === "1";
  const api = await apiClient();
  const checkIn = found(
    await api.GET("/api/v1/perf/check-ins/{check_in_id}", {
      params: { path: { check_in_id: id } },
    }),
  );
  const can = (action: string) => checkIn.allowed_actions.includes(action);
  const me = session.me.person_ref;
  const isEmployee = me === checkIn.employee.person_ref;

  const [{ data: kpiList }, { data: transcript }] = await Promise.all([
    can("send_summary")
      ? api.GET("/api/v1/perf/kpis", {
          params: {
            query: {
              owner: checkIn.employee.person_ref,
              plan_year: new Date(checkIn.starts_at).getFullYear(),
            },
          },
        })
      : Promise.resolve({ data: undefined }),
    showTranscript && can("read_transcript")
      ? api.GET("/api/v1/perf/check-ins/{check_in_id}/transcript", {
          params: { path: { check_in_id: id } },
        })
      : Promise.resolve({ data: undefined }),
  ]);
  const kpis = (kpiList?.kpis ?? []).map((k) => ({
    id: k.id,
    name: k.current.content.name,
  }));

  return (
    <>
      <BackLink
        href={isEmployee ? "/" : "/team"}
        label={isEmployee ? "My performance" : "Team"}
      />
      <PageHeader
        title={`Check-in: ${checkIn.employee.display_name} and ${checkIn.manager.display_name}`}
        description={whenText(checkIn)}
      />
      <p className="text-muted-foreground -mt-2 mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span
          className="border-border text-foreground rounded-full border px-2 py-0.5 text-xs font-medium"
          data-testid="check-in-state"
        >
          {statusText(checkIn)}
        </span>
        {checkIn.join_url && checkIn.status === "scheduled" ? (
          <a href={checkIn.join_url} className={LINK}>
            Join in Teams
          </a>
        ) : null}
        {checkIn.confirm_by ? (
          <span>To confirm or comment by {formatDay(checkIn.confirm_by)}</span>
        ) : null}
      </p>

      {can("schedule") ? (
        <section aria-labelledby="schedule-heading" className={SECTION}>
          <h2 id="schedule-heading" className="title-section">
            Send the invite
          </h2>
          <StepButton
            checkInId={checkIn.id}
            step="schedule"
            label="Schedule and send the invite"
            pendingLabel="Sending…"
          />
        </section>
      ) : null}

      <section aria-labelledby="agenda-heading" className={SECTION}>
        <h2 id="agenda-heading" className="title-section mb-3">
          Agenda
        </h2>
        <Agenda checkIn={checkIn} />
      </section>

      {checkIn.status === "scheduled" ? (
        <section aria-labelledby="recording-heading" className={SECTION}>
          <h2 id="recording-heading" className="title-section">
            Notes or recording
          </h2>
          <p
            className="mt-1 mb-4 max-w-prose text-sm"
            data-testid="recording-state"
          >
            {recordingText(checkIn)}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {can("set_mode") && checkIn.mode !== "notes_only" ? (
              <StepButton
                checkInId={checkIn.id}
                step="notes_only"
                label="Notes only"
                pendingLabel="Saving…"
                variant="outline"
              />
            ) : null}
            {can("set_mode") && checkIn.mode !== "record" ? (
              <StepButton
                checkInId={checkIn.id}
                step="record"
                label="Record and transcribe"
                pendingLabel="Saving…"
                variant="outline"
              />
            ) : null}
            {can("consent") ? (
              <StepButton
                checkInId={checkIn.id}
                step="consent"
                label="I agree to the recording"
                pendingLabel="Saving…"
              />
            ) : null}
            {can("withdraw_consent") ? (
              <StepButton
                checkInId={checkIn.id}
                step="withdraw"
                label="Stop the recording"
                pendingLabel="Stopping…"
                variant="outline"
              />
            ) : null}
          </div>
          <p className="text-muted-foreground mt-3 max-w-prose text-xs">
            A recording needs both of you to agree, and either of you can stop
            it. The transcript is used only to draft the summary and is deleted
            when the summary is confirmed, or after 30 days at most.
          </p>
        </section>
      ) : null}

      {can("hold") || can("reschedule") ? (
        <section aria-labelledby="after-heading" className={SECTION}>
          <h2 id="after-heading" className="title-section mb-4">
            After the meeting, or to move it
          </h2>
          {can("hold") ? (
            <StepButton
              checkInId={checkIn.id}
              step="held"
              label="Mark as held"
              pendingLabel="Saving…"
            />
          ) : null}
          {can("reschedule") ? (
            <details className="mt-4">
              <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
                Move it to another time
              </summary>
              <div className="mt-3">
                <RescheduleForm checkInId={checkIn.id} />
              </div>
            </details>
          ) : null}
        </section>
      ) : null}

      {checkIn.has_transcript ? (
        <section aria-labelledby="transcript-heading" className={SECTION}>
          <h2 id="transcript-heading" className="title-section">
            Transcript
          </h2>
          <p className="text-muted-foreground mt-1 mb-3 max-w-prose text-sm">
            Only the two of you can read it, and only until the summary is
            confirmed.
            {isEmployee ? "" : " Each time you open it is logged."}
          </p>
          {transcript ? (
            <pre
              className="bg-muted max-w-2xl rounded-lg p-4 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap"
              dir="auto"
              data-testid="transcript-text"
            >
              {transcript.text}
            </pre>
          ) : (
            <Link
              href={`/check-ins/${checkIn.id}?transcript=1`}
              className={LINK}
            >
              Read the transcript
            </Link>
          )}
        </section>
      ) : null}

      {checkIn.summary ? (
        <section aria-labelledby="summary-heading" className={SECTION}>
          <h2 id="summary-heading" className="title-section mb-3">
            Summary
          </h2>
          <SummaryView summary={checkIn.summary} />
          {checkIn.earlier_summaries.length > 0 ? (
            <details className="mt-4">
              <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
                Earlier versions ({checkIn.earlier_summaries.length})
              </summary>
              <div className="mt-3 flex flex-col gap-6">
                {checkIn.earlier_summaries.map((s) => (
                  <SummaryView key={s.version_no} summary={s} />
                ))}
              </div>
            </details>
          ) : null}
        </section>
      ) : null}

      {can("confirm") ? (
        <section aria-labelledby="answer-heading" className={SECTION}>
          <h2 id="answer-heading" className="title-section">
            Your answer
          </h2>
          <div className="flex flex-col gap-8">
            <ConfirmForm checkInId={checkIn.id} />
            <CommentForm checkInId={checkIn.id} />
          </div>
        </section>
      ) : null}

      {can("send_summary") ? (
        <section aria-labelledby="write-heading" className={SECTION}>
          <h2 id="write-heading" className="title-section">
            {checkIn.summary
              ? "Change the summary and send it again"
              : "Write the summary"}
          </h2>
          <SummaryForm
            checkIn={checkIn}
            kpis={kpis}
            canDraft={can("draft_summary")}
          />
        </section>
      ) : null}
    </>
  );
}
