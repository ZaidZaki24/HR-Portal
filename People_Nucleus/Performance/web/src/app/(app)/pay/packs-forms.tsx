"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";

import {
  ActionForm,
  ChoiceField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { initialFormState } from "@/lib/forms";
import { XLSX_TYPE } from "@/lib/pay-data";
import {
  COMMITTEE_LABELS,
  DOWNLOAD_LABELS,
  MAKE_LABELS,
  PURPOSE_MAX,
  downloadSchema,
  makeSchema,
  packsHref,
  type Committee,
  type DownloadValues,
  type MakeValues,
} from "@/lib/packs";

import {
  downloadCommitteePack,
  fetchCommitteePackFile,
  makeCommitteePack,
  type DownloadState,
  type MakeState,
} from "./packs-actions";

const LINK =
  "focus-visible:ring-ring/50 rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-3";

/**
 * Committee pack forms (plan R3-5C). Making is offered only where the API's
 * `can_make` says so; a download asks its reason first (section 12's export
 * rule). The backend's checks (the year ready, the figures intact) are the
 * ones that count.
 */

/** Rewards or the CPO makes a pack for a committee (A-300, A-306). */
export function MakePackForm({
  year,
  committees,
}: {
  year: number;
  committees: readonly Committee[];
}) {
  const [state, action, pending] = useActionState(
    makeCommitteePack.bind(null, year),
    initialFormState({
      committee: "",
      purpose: "",
    } satisfies MakeValues) as MakeState,
  );
  return (
    <div className="flex flex-col gap-2">
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={makeSchema}
        labels={MAKE_LABELS}
        idScope="make-pack"
        submitLabel="Make the pack"
        pendingLabel="Gathering the figures…"
        aria-label="Make a committee pack"
        className="max-w-xl"
      >
        <ChoiceField
          name="committee"
          required
          essential
          description="The Board's pack holds sums only. The People Committee's and VEON RemCo's name ELT members; everyone else is in sums."
          choices={committees.map((value) => ({
            value,
            label: COMMITTEE_LABELS[value],
          }))}
        />
        <TextField
          name="purpose"
          required
          maxLength={PURPOSE_MAX}
          autoComplete="off"
          dir="auto"
          description="Shown on the pack's cover, for example the meeting it goes to."
        />
      </ActionForm>
      {state.status === "success" && state.packId ? (
        <p className="text-sm">
          <Link href={packsHref(year, state.packId)} className={LINK}>
            Open the pack
          </Link>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Downloads the pack as .xlsx: the backend records it with its reason
 * (logged as an export), then the browser saves the workbook, which is
 * headed with who downloaded it, when and why.
 */
export function DownloadPackForm({
  year,
  packId,
}: {
  year: number;
  packId: string;
}) {
  const [state, action, pending] = useActionState(
    downloadCommitteePack.bind(null, { year, packId }),
    initialFormState({ reason: "" } satisfies DownloadValues) as DownloadState,
  );
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const fetched = useRef<string | null>(null);
  useEffect(() => {
    const id = state.downloadId;
    if (!id || fetched.current === id) return;
    fetched.current = id;
    void fetchCommitteePackFile(id).then((found) => {
      if (!found.ok) {
        setSaved({ ok: false, text: found.message });
        return;
      }
      const bytes = Uint8Array.from(atob(found.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }));
      const link = document.createElement("a");
      link.href = url;
      link.download = found.fileName;
      link.click();
      URL.revokeObjectURL(url);
      setSaved({ ok: true, text: `Saved ${found.fileName}.` });
    });
  }, [state.downloadId]);
  return (
    <div className="flex flex-col gap-2">
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={downloadSchema}
        labels={DOWNLOAD_LABELS}
        idScope={`download-${packId}`}
        submitLabel="Download as Excel"
        pendingLabel="Recording the download…"
        aria-label="Download the pack"
        className="max-w-xl"
      >
        <TextareaField
          name="reason"
          required
          rows={2}
          description="The file carries your name, the time and this reason, and the download is logged."
        />
      </ActionForm>
      <p
        role={saved && !saved.ok ? "alert" : "status"}
        className={
          saved && !saved.ok
            ? "text-destructive text-sm"
            : "text-muted-foreground text-sm"
        }
        data-testid="pack-saved"
      >
        {saved?.text ?? ""}
      </p>
    </div>
  );
}
