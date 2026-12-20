import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getScormPackages, saveScormPackages } from "@/lib/store";
import { apiAdmin } from "@/lib/session";
import { deletePackageFiles, extractPackage } from "@/lib/scorm";
import { badJson, readJson } from "@/lib/server/request";

export const maxDuration = 300;

const MAX_BYTES = 400 * 1024 * 1024;

export async function POST(request: Request) {
  const user = await apiAdmin();
  if (!user) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    // This branch used to discard the reason, which made "Upload could not be
    // read." unactionable — it covers a body too large to buffer, a dropped
    // connection and a malformed multipart body, and the administrator cannot
    // tell which. Log the cause and name the likely one.
    console.error("[scorm] formData() failed:", error);
    const declared = Number(request.headers.get("content-length") ?? 0);
    const message =
      declared > MAX_BYTES
        ? `That upload is ${(declared / 1024 / 1024).toFixed(0)} MB. The limit is ${MAX_BYTES / 1024 / 1024} MB.`
        : "The upload did not arrive intact — the connection dropped, or the file is too large for this server to buffer. Try again, and if it keeps failing the package may need to be split or hosted externally.";
    return NextResponse.json({ error: message }, { status: 413 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Attach a SCORM .zip package." }, { status: 400 });
  }
  if (!/\.zip$/i.test(file.name)) {
    return NextResponse.json(
      { error: "SCORM packages must be uploaded as a .zip archive." },
      { status: 400 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: `That package is ${(file.size / 1024 / 1024).toFixed(0)} MB. The limit is 400 MB.` },
      { status: 413 },
    );
  }

  const competencyIds = String(form.get("competencyIds") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const id = `pkg-${randomUUID().slice(0, 8)}`;
  const bytes = new Uint8Array(await file.arrayBuffer());

  try {
    const { pkg } = await extractPackage(id, bytes, {
      filename: file.name,
      competencyIds,
      sizeBytes: file.size,
    });

    const existing = await getScormPackages();
    await saveScormPackages([pkg, ...existing]);
    return NextResponse.json({ package: pkg });
  } catch (error) {
    // Never leave a half-extracted directory behind.
    await deletePackageFiles(id).catch(() => {});
    const message =
      error instanceof Error ? error.message : "The package could not be processed.";
    return NextResponse.json({ error: message }, { status: 422 });
  }
}

export async function DELETE(request: Request) {
  const user = await apiAdmin();
  if (!user) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{ id?: string }>(request);
  if (!body) return badJson();
  const { id } = body;
  if (!id) return NextResponse.json({ error: "Missing package id." }, { status: 400 });

  const existing = await getScormPackages();
  if (!existing.some((p) => p.id === id)) {
    return NextResponse.json({ error: "No such package." }, { status: 404 });
  }
  await saveScormPackages(existing.filter((p) => p.id !== id));
  await deletePackageFiles(id);
  return NextResponse.json({ ok: true });
}

/** PATCH — re-map a package's competencies without re-uploading it. */
export async function PATCH(request: Request) {
  const user = await apiAdmin();
  if (!user) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    id?: string;
    competencyIds?: string[];
    title?: string;
  }>(request);
  if (!body) return badJson();
  const { id, competencyIds, title } = body;
  const existing = await getScormPackages();
  const pkg = existing.find((p) => p.id === id);
  if (!pkg) return NextResponse.json({ error: "No such package." }, { status: 404 });

  if (Array.isArray(competencyIds)) pkg.competencyIds = competencyIds;
  if (typeof title === "string" && title.trim()) pkg.title = title.trim();
  await saveScormPackages(existing);
  return NextResponse.json({ package: pkg });
}
