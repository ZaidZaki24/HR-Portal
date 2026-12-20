import fs from "node:fs/promises";
import path from "node:path";
import { PACKAGE_ROOT } from "@/lib/scorm";

/* ------------------------------------------------------------------ *
 * Serves extracted SCORM package files from disk.
 *
 * Packages are unzipped into public/scorm-packages/<id>/ at UPLOAD time
 * (i.e. at runtime). `next start` only serves files that were in public/ at
 * BUILD time, so a package uploaded after the build is invisible to the
 * static layer and its launch file 404s - it only worked under `next dev`,
 * which reads public/ live. This handler reads the files from disk at request
 * time so runtime-uploaded packages play in production too.
 * ------------------------------------------------------------------ */

export const dynamic = "force-dynamic";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
  ".swf": "application/x-shockwave-flash",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await params;

  // Decode each segment and reject traversal before touching the filesystem.
  let decoded: string[];
  try {
    decoded = segments.map((s) => decodeURIComponent(s));
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  if (decoded.some((seg) => seg === ".." || seg === "." || seg === "" || seg.includes("\0"))) {
    return new Response("Not found", { status: 404 });
  }

  const target = path.join(PACKAGE_ROOT, ...decoded);
  // The resolved path must still sit inside the package root.
  if (target !== PACKAGE_ROOT && !target.startsWith(PACKAGE_ROOT + path.sep)) {
    return new Response("Not found", { status: 404 });
  }

  let data: Buffer;
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return new Response("Not found", { status: 404 });
    data = await fs.readFile(target);
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const ext = path.extname(target).toLowerCase();
  const type = CONTENT_TYPES[ext] ?? "application/octet-stream";

  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": type,
      "content-length": String(data.length),
      // Contents are immutable per package id, so the browser may cache them.
      "cache-control": "public, max-age=3600",
    },
  });
}
