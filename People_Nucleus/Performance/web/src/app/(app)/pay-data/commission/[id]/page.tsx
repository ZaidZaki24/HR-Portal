import { apiClient, found } from "@/lib/api/server";
import { quarterLabel } from "@/lib/pay-data";
import { getSession } from "@/lib/session";

import { BackLink } from "../../../kpis/back-link";
import { CheckUpload } from "../../pay-data-forms";
import { MembersTable } from "../../rows-tables";
import { UploadFacts } from "../../upload-facts";

/** One quarter's commission list (A-171): its check and the people on it. */
export default async function CommissionListPage(
  props: PageProps<"/pay-data/commission/[id]">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const { id } = await props.params;
  const api = await apiClient();
  const detail = found(
    await api.GET("/api/v1/pay-data/commission/{upload_id}", {
      params: { path: { upload_id: id } },
    }),
  );
  const { upload } = detail;
  const title = `Commission list, ${quarterLabel(upload)}`;

  return (
    <>
      <BackLink href={`/pay-data?year=${upload.plan_year}`} label="Pay data" />
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      </header>
      <UploadFacts
        upload={upload}
        extra={[["People", String(upload.row_count)]]}
      />
      {upload.allowed_actions.includes("approve") ? (
        <div className="mb-10">
          <CheckUpload
            uploadId={upload.id}
            what={`the ${quarterLabel(upload)} list`}
          />
        </div>
      ) : null}
      <h2 className="title-section mb-3">People</h2>
      <MembersTable rows={detail.members} />
    </>
  );
}
