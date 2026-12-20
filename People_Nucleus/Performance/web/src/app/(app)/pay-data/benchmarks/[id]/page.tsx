import { apiClient, found } from "@/lib/api/server";
import { formatDay } from "@/lib/format";
import { ageLabel } from "@/lib/pay-data";
import { getSession } from "@/lib/session";

import { BackLink } from "../../../kpis/back-link";
import { CheckUpload } from "../../pay-data-forms";
import { RatesTable } from "../../rows-tables";
import { UploadFacts } from "../../upload-facts";

// Section 15: shown here; R3-4 blocks recommendations on it.
const MAX_AGE_MONTHS = 18;

/** One benchmark version (A-170): its survey, its check and its rows. */
export default async function BenchmarkPage(
  props: PageProps<"/pay-data/benchmarks/[id]">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;
  const api = await apiClient();
  const detail = found(
    await api.GET("/api/v1/pay-data/benchmarks/{upload_id}", {
      params: { path: { upload_id: id } },
    }),
  );
  const { upload } = detail;
  const title = `Benchmark version ${upload.version_no}`;

  return (
    <>
      <BackLink href="/pay-data" label="Pay data" />
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      </header>
      <UploadFacts
        upload={upload}
        extra={[
          ["Survey", upload.survey_name],
          [
            "Survey date",
            upload.survey_date
              ? `${formatDay(upload.survey_date)} (${ageLabel(upload, MAX_AGE_MONTHS)})`
              : null,
          ],
          ["Jobs and grades", String(upload.row_count)],
        ]}
      />
      {upload.allowed_actions.includes("approve") ? (
        <div className="mb-10">
          <CheckUpload uploadId={upload.id} what={title.toLowerCase()} />
        </div>
      ) : null}
      <h2 className="title-section mb-3">Rows</h2>
      <p className="text-muted-foreground mb-3 text-sm">
        Annual base salary, as the file gave it.
      </p>
      <RatesTable rows={detail.rates} />
    </>
  );
}
