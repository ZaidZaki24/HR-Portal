"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import {
  Copy,
  Download,
  FileArchive,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  KeyValue,
  Modal,
  PillGroup,
  Progress,
  SectionHeader,
  Spinner,
  Stat,
  useToast,
} from "./ui";
import type { Competency, Resource, ScormPackage, ScormRollup } from "@/lib/types";

const BLANK: Competency = {
  id: "new-competency",
  name: "New Functional Competency",
  domain: "Core",
  summary: "One or two sentences describing what this competency covers.",
  levelDescriptors: {
    "1": "Observable behaviour at foundational level.",
    "2": "Observable behaviour at developing level.",
    "3": "Observable behaviour at proficient level.",
    "4": "Observable behaviour at advanced level.",
    "5": "Observable behaviour at expert level.",
  },
  subSkills: ["First sub-skill", "Second sub-skill"],
  criticalFor: ["Role name"],
  hoursPerLevel: 20,
};


export function AdminWorkspace({
  competencies,
  resources,
  packages,
  rollups,
}: {
  competencies: Competency[];
  resources: Resource[];
  packages: ScormPackage[];
  rollups: Record<string, ScormRollup>;
}) {
  const router = useRouter();
  const toast = useToast();

  /* ------------------------------ Editor --------------------------- */
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [mapTo, setMapTo] = useState<string[]>([]);
  const [editingPkg, setEditingPkg] = useState<ScormPackage | null>(null);
  const [pkgMap, setPkgMap] = useState<string[]>([]);
  const [deletingPkg, setDeletingPkg] = useState<ScormPackage | null>(null);
  const [confirmTitle, setConfirmTitle] = useState("");
  const [deleting, setDeleting] = useState(false);

  const deletingRoll = deletingPkg ? rollups[deletingPkg.id] : undefined;
  const scheduledCount = deletingRoll?.scheduledActivities ?? 0;

  async function upload(file: File) {
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("competencyIds", mapTo.join(","));
      const res = await fetch("/api/scorm/upload", { method: "POST", body: form });
      const data = (await res.json()) as { package?: ScormPackage; error?: string };
      if (!res.ok || !data.package) {
        setUploadError(data.error ?? "The package could not be processed.");
        return;
      }
      toast.push({
        tone: "success",
        title: `"${data.package.title}" loaded`,
        body: `SCORM ${data.package.version} · ${data.package.scos.length} learning object${data.package.scos.length === 1 ? "" : "s"} · ${data.package.fileCount} files extracted.`,
      });
      setMapTo([]);
      router.refresh();
    } catch {
      setUploadError("The upload failed before it reached the server.");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  /**
   * Deleting a package is irreversible and unusually destructive: the registry
   * entry goes, the extracted files are removed from disk, and the original
   * .zip was never kept. A window.confirm is one reflexive keystroke away from
   * losing a course nobody can restore, so this asks for the title to be typed
   * — the one gesture that cannot be made by accident.
   */
  async function removePackage() {
    const pkg = deletingPkg;
    if (!pkg || confirmTitle.trim() !== pkg.title) return;
    setDeleting(true);
    try {
      const response = await fetch("/api/scorm/upload", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: pkg.id }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        toast.push({
          tone: "error",
          title: "Could not delete the package",
          body: data.error,
        });
        return;
      }
      toast.push({ tone: "info", title: `"${pkg.title}" deleted` });
      setDeletingPkg(null);
      setConfirmTitle("");
      router.refresh();
    } finally {
      setDeleting(false);
    }
  }

  async function saveMapping() {
    if (!editingPkg) return;
    await fetch("/api/scorm/upload", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: editingPkg.id, competencyIds: pkgMap }),
    });
    toast.push({ tone: "success", title: "Mapping updated" });
    setEditingPkg(null);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {/* ============================= SCORM ========================== */}
      <div id="scorm" className="anim-fade space-y-5 pt-5">
          <SectionHeader
            title="SCORM packages"
            description="Upload a .zip exported from your authoring tool. The platform reads imsmanifest.xml, detects SCORM 1.2 or 2004, extracts the content, and hosts it behind the built-in player with a full run-time API."
          />

          <Card variant="raised" className="p-5">
            <p className="eyebrow mb-2.5">Map to competencies before uploading</p>
            <PillGroup
              label="Competencies"
              options={competencies.map((c) => ({ value: c.id, label: c.name }))}
              values={mapTo}
              onChange={setMapTo}
            />
            <p className="mt-2.5 text-label text-muted">
              Mapped packages become schedulable content: your coach can place them in a week, and
              completion reported by the course closes that activity.
            </p>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void upload(file);
              }}
              className={clsx(
                "mt-4 flex flex-col items-center justify-center rounded-lg px-6 py-10 text-center transition-all",
                dragging
                  ? "bg-brand-soft shadow-[inset_0_0_0_2px_var(--brand)]"
                  : "bg-surface-2 shadow-[inset_0_0_0_1.5px_var(--line-strong)]",
              )}
            >
              {uploading ? (
                <>
                  <Spinner size={20} className="text-brand" />
                  <p className="mt-3 text-support font-medium">Unzipping and reading the manifest…</p>
                  <p className="mt-1 text-support text-muted">Large packages take a moment.</p>
                </>
              ) : (
                <>
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted shadow-[inset_0_0_0_1px_var(--line)]">
                    <FileArchive size={19} />
                  </span>
                  <p className="mt-3.5 text-body font-medium">Drop a SCORM .zip here</p>
                  <p className="mt-1 text-support text-muted">
                    SCORM 1.2 and SCORM 2004 · up to 400 MB
                  </p>
                  <Button variant="secondary" className="mt-4" onClick={() => inputRef.current?.click()}>
                    <Upload size={14} /> Choose a file
                  </Button>
                  <input
                    ref={inputRef}
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void upload(file);
                    }}
                  />
                </>
              )}
            </div>

            {uploadError ? (
              <ErrorState
                className="mt-4"
                compact
                title="That package couldn't be processed"
                description={uploadError}
                onRetry={() => setUploadError(null)}
              />
            ) : null}
          </Card>

          {packages.length === 0 ? (
            <EmptyState
              icon={<FileArchive size={18} />}
              title="No packages loaded"
              description="Once uploaded, a package appears here with its detected version, content structure and live tracking state."
            />
          ) : (
            <div className="space-y-3">
              {packages.map((pkg) => {
                const roll = rollups[pkg.id];
                const attempted = roll?.attempted ?? 0;
                const completed = roll?.completed ?? 0;
                return (
                  <Card key={pkg.id} className="p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex min-w-0 flex-1 items-start gap-3.5">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
                          <FileArchive size={18} />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              href={`/scorm/${pkg.id}`}
                              className="text-body font-medium hover:text-brand"
                            >
                              {pkg.title}
                            </Link>
                            <Badge tone="outline" size="sm">
                              SCORM {pkg.version}
                            </Badge>
                            {/* Organisation-wide, not one learner's result. */}
                            <Badge tone={completed ? "success" : "neutral"} size="sm">
                              {attempted === 0
                                ? "no learner has opened it"
                                : `${completed}/${attempted} completed`}
                            </Badge>
                            {roll?.averageScore !== undefined ? (
                              <Badge tone="info" size="sm">
                                avg {roll.averageScore}%
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 text-support text-muted">
                            {pkg.scos.length} learning object{pkg.scos.length === 1 ? "" : "s"} ·{" "}
                            {pkg.fileCount} files ·{" "}
                            {pkg.sizeBytes > 1024 * 1024
                              ? `${(pkg.sizeBytes / 1024 / 1024).toFixed(1)} MB`
                              : `${Math.round(pkg.sizeBytes / 1024)} KB`}{" "}
                            · uploaded {pkg.uploadedAt.slice(0, 10)}
                            {pkg.masteryScore !== undefined ? ` · mastery ${pkg.masteryScore}` : ""}
                            {roll?.attempts ? ` · ${roll.attempts} launches` : ""}
                          </p>
                          <p className="mt-1 truncate font-mono text-label text-subtle">
                            {pkg.launchHref}
                          </p>
                          {pkg.competencyIds.length ? (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {pkg.competencyIds.map((cid) => (
                                <Badge key={cid} tone="outline" size="sm">
                                  {competencies.find((c) => c.id === cid)?.name ?? cid}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <p className="mt-2 inline-flex items-center gap-1.5 text-label text-warning">
                              <TriangleAlert size={11} /> Not mapped — your coach cannot schedule it
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditingPkg(pkg);
                            setPkgMap(pkg.competencyIds);
                          }}
                        >
                          Map
                        </Button>
                        <Link
                          href={`/scorm/${pkg.id}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-support font-medium text-onbrand transition-colors hover:bg-brand-hover"
                        >
                          <Play size={13} /> Launch
                        </Link>
                        <button
                          onClick={() => {
                            setDeletingPkg(pkg);
                            setConfirmTitle("");
                          }}
                          aria-label={`Delete ${pkg.title}`}
                          className="flex h-8 w-8 items-center justify-center rounded-md text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          <Modal
            open={Boolean(editingPkg)}
            onClose={() => setEditingPkg(null)}
            title="Map to competencies"
            description={editingPkg?.title}
            footer={
              <>
                <Button variant="ghost" onClick={() => setEditingPkg(null)}>
                  Cancel
                </Button>
                <Button onClick={() => void saveMapping()}>Save mapping</Button>
              </>
            }
          >
            <PillGroup
              label="Competencies"
              options={competencies.map((c) => ({ value: c.id, label: c.name }))}
              values={pkgMap}
              onChange={setPkgMap}
            />
          </Modal>

          {/* Deleting a package cannot be undone — the .zip is not retained. */}
          <Modal
            open={Boolean(deletingPkg)}
            onClose={() => {
              setDeletingPkg(null);
              setConfirmTitle("");
            }}
            title="Delete this package?"
            description={deletingPkg?.title}
            footer={
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDeletingPkg(null);
                    setConfirmTitle("");
                  }}
                >
                  Keep it
                </Button>
                <Button
                  variant="danger"
                  loading={deleting}
                  disabled={confirmTitle.trim() !== deletingPkg?.title}
                  onClick={() => void removePackage()}
                >
                  <Trash2 size={14} /> Delete permanently
                </Button>
              </>
            }
          >
            <Callout tone="danger" icon={<TriangleAlert size={15} />}>
              This cannot be undone. The original .zip is not kept, so restoring means finding and
              re-uploading it.
            </Callout>

            {/* Name the consequences instead of gesturing at them. */}
            <ul className="mt-4 space-y-1.5 text-support text-muted">
              <li>· {deletingPkg?.fileCount ?? 0} extracted files are removed from the server</li>
              <li>
                · It disappears from the catalogue, so your coach can no longer schedule it
              </li>
              {scheduledCount > 0 ? (
                <li className="text-warning">
                  · {scheduledCount} plan {scheduledCount === 1 ? "activity" : "activities"} already
                  scheduled against it will have nothing to open
                </li>
              ) : null}
              {deletingRoll?.attempted ? (
                <li className="text-warning">
                  · {deletingRoll.attempted}{" "}
                  {deletingRoll.attempted === 1 ? "learner has" : "learners have"} tracked progress
                  on it
                </li>
              ) : null}
            </ul>

            <Field
              label={`Type the title to confirm`}
              hint={deletingPkg?.title}
              htmlFor="confirm-delete"
              className="mt-4"
            >
              <Input
                id="confirm-delete"
                value={confirmTitle}
                onChange={(e) => setConfirmTitle(e.target.value)}
                placeholder={deletingPkg?.title}
                autoComplete="off"
              />
            </Field>
          </Modal>
      </div>
    </div>
  );
}
