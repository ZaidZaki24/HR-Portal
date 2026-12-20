import { formatDateTime } from "@/lib/format";
import { stateLabel, type Upload } from "@/lib/pay-data";

/** A file's facts as label and value; empty values are left out. */
export function UploadFacts({
  upload,
  extra,
}: {
  upload: Upload;
  extra: [string, string | null | undefined][];
}) {
  const rows: [string, string | null | undefined][] = [
    ...extra,
    ["File", upload.file_name],
    [
      "Loaded by",
      `${upload.maker.display_name}, ${formatDateTime(upload.uploaded_at)}`,
    ],
    [
      upload.check_state === "rejected" ? "Rejected by" : "Approved by",
      upload.checker && upload.checked_at
        ? `${upload.checker.display_name}, ${formatDateTime(upload.checked_at)}`
        : null,
    ],
    ["Why rejected", upload.check_reason],
  ];
  return (
    <>
      <p className="text-muted-foreground -mt-4 mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span
          className="border-border text-foreground rounded-full border px-2 py-0.5 text-xs font-medium"
          data-testid="upload-state"
        >
          {stateLabel(upload)}
        </span>
      </p>
      <dl className="mb-10 grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {rows
          .filter((row): row is [string, string] => Boolean(row[1]))
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd
                className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-line tabular-nums"
                dir="auto"
              >
                {value}
              </dd>
            </div>
          ))}
      </dl>
    </>
  );
}
