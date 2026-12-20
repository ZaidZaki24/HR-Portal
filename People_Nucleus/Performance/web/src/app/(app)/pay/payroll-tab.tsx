import Link from "next/link";

import { EmptyState, LoadError } from "@/components/states";
import { apiClient } from "@/lib/api/server";
import { formatDateTime, formatDay, formatMoney } from "@/lib/format";
import {
  BREAK_LABELS,
  ELEMENT_LABELS,
  KIND_LABELS,
  STATE_LABELS,
  YEAR_STATUS_LABELS,
  breakAmounts,
  fileTitle,
  owedText,
  payrollHref,
  reconciliationText,
  type Payroll,
  type PayrollElement,
  type PayrollFileDetail,
} from "@/lib/payroll";
import { cn } from "@/lib/utils";

import {
  ApproveFileStep,
  CloseYearForm,
  DownloadFileButton,
  ExplainBreakForm,
  MakeFilesStep,
  RejectFileForm,
  UploadReturnForm,
} from "./payroll-forms";
import { PayrollFilesTable, PayrollLinesTable } from "./payroll-table";

const PANEL = "glass flex flex-col gap-4 rounded-[14px] p-5";
const CHIP =
  "focus-visible:ring-ring/50 inline-flex min-h-11 items-center rounded-full border px-3 text-sm outline-none focus-visible:ring-3 md:min-h-8";

/**
 * Pay > Payroll (plan R3-5A; plain BRD section 9; Developer BRD 6.10 *;
 * A-270 to A-281). Rewards makes each element's files from the approved
 * numbers; a second Rewards person checks the control totals; Rewards
 * downloads the approved file, loads the payroll return and explains each
 * break; the CPO closes the plan year once everyone is settled. Finance
 * reads each file's control totals only. Who sees which part, and every
 * figure, are the API's.
 */
export async function PayrollTab({
  year,
  file,
}: {
  year: number;
  file?: string;
}) {
  const api = await apiClient();
  const { data: payroll } = await api.GET("/api/v1/pay/payroll/{plan_year}", {
    params: { path: { plan_year: year } },
  });
  if (!payroll) {
    return (
      <LoadError title="The payroll could not be loaded">
        That plan year is not there, or not yours to see.
      </LoadError>
    );
  }
  const chosen = payroll.sees_lines
    ? payroll.files.find((f) => f.id === file)?.id
    : undefined;
  const { data: shown } = chosen
    ? await api.GET("/api/v1/pay/payroll/{plan_year}/files/{file_id}", {
        params: { path: { plan_year: year, file_id: chosen } },
      })
    : { data: undefined };
  return (
    <div className="flex flex-col gap-6">
      <YearChips payroll={payroll} />
      <YearPanel payroll={payroll} />
      {payroll.status === "draft" ? (
        <EmptyState title="Nothing to file yet" scene="inbox">
          Payroll files are made once the plan year is approved and its pay is
          approved.
        </EmptyState>
      ) : null}
      {payroll.elements.length ? (
        <section aria-labelledby="owed-heading" className="flex flex-col gap-3">
          <h2 id="owed-heading" className="title-section">
            What is owed
          </h2>
          <div className="grid gap-4 lg:grid-cols-3">
            {payroll.elements.map((e) => (
              <ElementPanel key={e.element} element={e} year={year} />
            ))}
          </div>
        </section>
      ) : null}
      {payroll.status !== "draft" ? (
        <section
          aria-labelledby="files-heading"
          className="flex flex-col gap-3"
        >
          <h2 id="files-heading" className="title-section">
            Files
          </h2>
          {!payroll.sees_lines ? (
            <p className="text-muted-foreground text-sm">
              You see each file&apos;s control totals; its lines stay with
              Rewards, the CPO and the Group CEO.
            </p>
          ) : null}
          <PayrollFilesTable
            rows={payroll.files}
            year={year}
            opens={payroll.sees_lines}
            selected={chosen}
          />
        </section>
      ) : null}
      {chosen && !shown ? (
        <LoadError title="That file could not be loaded" />
      ) : null}
      {shown ? <FilePanel detail={shown} year={year} /> : null}
    </div>
  );
}

function YearChips({ payroll }: { payroll: Payroll }) {
  return payroll.years.length > 1 ? (
    <nav aria-label="Plan year" className="flex flex-wrap gap-2">
      {payroll.years.map((y) => (
        <Link
          key={y}
          href={payrollHref(y)}
          aria-current={y === payroll.plan_year ? "page" : undefined}
          className={cn(
            CHIP,
            y === payroll.plan_year
              ? "border-brand text-foreground font-medium"
              : "border-border text-muted-foreground hover:text-foreground",
          )}
        >
          {y}
        </Link>
      ))}
    </nav>
  ) : null;
}

/** Where the plan year stands, what keeps it open, and the CPO's close. */
function YearPanel({ payroll }: { payroll: Payroll }) {
  const closed = payroll.status === "closed";
  const open = payroll.status === "approved" && payroll.sees_lines;
  return (
    <section aria-labelledby="year-heading" className={PANEL}>
      <div className="flex flex-col gap-1">
        <h2 id="year-heading" className="title-section">
          Plan year {payroll.plan_year}: {YEAR_STATUS_LABELS[payroll.status]}
        </h2>
        {closed ? (
          <p
            className="text-muted-foreground text-sm"
            data-testid="year-closed"
          >
            Closed by {payroll.closed_by?.display_name}
            {payroll.closed_at ? (
              <>
                ,{" "}
                <span className="tabular-nums">
                  {formatDateTime(payroll.closed_at)}
                </span>
              </>
            ) : null}
            . Nothing more is filed for this year.
          </p>
        ) : null}
      </div>
      {open && payroll.blockers.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">What keeps the year open</h3>
          <ul
            className="flex list-disc flex-col gap-1 pl-5 text-sm"
            data-testid="year-blockers"
          >
            {payroll.blockers.map((b) => (
              <li key={b.code}>{b.message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {open && !payroll.blockers.length ? (
        <p className="text-sm">
          Everyone is paid and every file reconciled. The CPO may close the
          year.
        </p>
      ) : null}
      {payroll.can_close ? <CloseYearForm year={payroll.plan_year} /> : null}
    </section>
  );
}

/** One element: what is owed outside a file, who waits and why. */
function ElementPanel({
  element,
  year,
}: {
  element: PayrollElement;
  year: number;
}) {
  const label = ELEMENT_LABELS[element.element];
  return (
    <section
      aria-labelledby={`element-${element.element}`}
      className={PANEL}
      data-testid={`element-${element.element}`}
    >
      <h3 id={`element-${element.element}`} className="font-medium">
        {label}
      </h3>
      {element.blocked_words ? (
        <p className="text-muted-foreground text-sm">{element.blocked_words}</p>
      ) : (
        <p className="text-sm tabular-nums">{owedText(element)}</p>
      )}
      {element.approvals.length ? (
        <ul className="text-muted-foreground flex flex-col gap-1 text-xs">
          {element.approvals.map((a) => (
            <li key={a} dir="auto">
              {a}
            </li>
          ))}
        </ul>
      ) : null}
      {element.not_calculated ? (
        <p className="text-sm">
          {element.not_calculated === 1
            ? "1 person's bonus is not calculated yet."
            : `${element.not_calculated} people's bonuses are not calculated yet.`}
        </p>
      ) : null}
      {element.waiting.length ? (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">Waiting</h4>
          <ul className="flex flex-col gap-2 text-sm">
            {element.waiting.map((w) => (
              <li
                key={w.person.person_ref}
                className="flex flex-col"
                data-testid="payroll-waiting"
              >
                <span className="flex flex-wrap justify-between gap-x-3">
                  <span className="font-medium break-words" dir="auto">
                    {w.person.display_name}
                  </span>
                  <span className="tabular-nums">
                    {formatMoney(w.amount_minor, w.currency)}
                  </span>
                </span>
                <span className="text-muted-foreground text-xs">
                  {w.words.join("; ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {element.can_make ? (
        <MakeFilesStep
          year={year}
          element={element.element}
          owed={owedText(element)}
        />
      ) : null}
    </section>
  );
}

/** One file: control totals, the check, its lines and the newest return. */
function FilePanel({
  detail,
  year,
}: {
  detail: PayrollFileDetail;
  year: number;
}) {
  const file = detail.file;
  const returned = detail.newest_return;
  const increases = file.element !== "bonus";
  return (
    <section
      id={`file-${file.id}`}
      aria-labelledby="file-heading"
      className={PANEL}
    >
      <div className="flex flex-col gap-1">
        <h2 id="file-heading" className="title-section">
          {fileTitle(file)}
        </h2>
        <p className="text-muted-foreground text-sm">
          {KIND_LABELS[file.kind]} · {STATE_LABELS[file.state]} ·{" "}
          {reconciliationText(file)}
        </p>
      </div>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">People</dt>
          <dd className="font-medium tabular-nums">{file.headcount}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="font-medium tabular-nums">
            {formatMoney(file.total_minor, file.currency)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Made</dt>
          <dd>
            {file.made_by.display_name},{" "}
            <span className="tabular-nums">{formatDateTime(file.made_at)}</span>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Checked</dt>
          <dd>
            {file.checked_by ? (
              <>
                {file.checked_by.display_name},{" "}
                <span className="tabular-nums">
                  {file.checked_at ? formatDateTime(file.checked_at) : ""}
                </span>
              </>
            ) : (
              "Not yet"
            )}
          </dd>
        </div>
        <div className="sm:col-span-2 lg:col-span-4">
          <dt className="text-muted-foreground">Lines SHA-256</dt>
          <dd className="font-mono text-xs break-all">{file.lines_sha256}</dd>
        </div>
        {file.approvals.length ? (
          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-muted-foreground">Approvals</dt>
            <dd>
              <ul className="flex flex-col gap-1">
                {file.approvals.map((a) => (
                  <li key={a} dir="auto">
                    {a}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        {file.check_reason ? (
          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-muted-foreground">
              {file.state === "rejected" ? "Why it was rejected" : "Comment"}
            </dt>
            <dd className="break-words whitespace-pre-line" dir="auto">
              {file.check_reason}
            </dd>
          </div>
        ) : null}
      </dl>
      {file.can_check ? (
        <div className="flex flex-col gap-4 border-t pt-4">
          <h3 className="text-sm font-medium">Check the file</h3>
          <ApproveFileStep year={year} fileId={file.id} />
          <RejectFileForm year={year} fileId={file.id} />
        </div>
      ) : null}
      {file.can_download ? (
        <DownloadFileButton year={year} fileId={file.id} />
      ) : null}
      <PayrollLinesTable
        rows={detail.lines}
        currency={file.currency}
        increases={increases}
      />
      {returned ? (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="text-sm font-medium">Return {returned.return_no}</h3>
          <p className="text-muted-foreground text-sm">
            <span dir="auto" className="break-all">
              {returned.file_name}
            </span>
            , loaded by {returned.uploaded_by.display_name},{" "}
            <span className="tabular-nums">
              {formatDateTime(returned.uploaded_at)}
            </span>
            : <span className="tabular-nums">{returned.matched}</span> of{" "}
            <span className="tabular-nums">{returned.rows}</span> rows matched,{" "}
            <span className="tabular-nums">
              {formatMoney(returned.paid_minor, file.currency)}
            </span>{" "}
            paid.
          </p>
          {returned.breaks.length ? (
            <ul className="flex flex-col gap-4" aria-label="Breaks">
              {returned.breaks.map((b) => (
                <li
                  key={b.id}
                  className="flex flex-col gap-2 text-sm"
                  data-testid="payroll-break"
                >
                  <span className="flex flex-wrap justify-between gap-x-3">
                    <span className="font-medium break-words" dir="auto">
                      {b.person.display_name}
                    </span>
                    <span>{BREAK_LABELS[b.kind]}</span>
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {breakAmounts(b, file.currency)}
                    {b.paid_on ? ` Paid on ${formatDay(b.paid_on)}.` : ""}
                  </span>
                  {b.explanation ? (
                    <span className="break-words" dir="auto">
                      Explained by {b.explained_by?.display_name}: “
                      {b.explanation}”
                    </span>
                  ) : detail.can_explain ? (
                    <ExplainBreakForm
                      year={year}
                      breakId={b.id}
                      name={b.person.display_name}
                    />
                  ) : (
                    <span className="text-muted-foreground">
                      Not explained yet.
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">Every line matched.</p>
          )}
        </div>
      ) : null}
      {file.can_upload_return ? (
        <div className="flex flex-col gap-3 border-t pt-4">
          <h3 className="text-sm font-medium">
            {returned ? "Load a corrected return" : "Load the payroll return"}
          </h3>
          <UploadReturnForm year={year} fileId={file.id} />
        </div>
      ) : null}
    </section>
  );
}
