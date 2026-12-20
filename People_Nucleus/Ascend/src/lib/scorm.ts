import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import type { ScormPackage } from "./types";

export const PACKAGE_ROOT = path.join(process.cwd(), "public", "scorm-packages");

/** Public URL prefix the player iframes against. */
export const packageUrl = (id: string, href: string) =>
  `/scorm-packages/${id}/${href.split("/").map(encodeURIComponent).join("/")}`;

/* ------------------------------ Manifest --------------------------- */

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  // Collapse adlcp:/imsss:/xml: prefixes so lookups do not depend on the
  // namespace aliases a given authoring tool happened to pick.
  removeNSPrefix: true,
  parseTagValue: true,
  trimValues: true,
});

const asArray = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

interface ManifestInfo {
  identifier: string;
  version: "1.2" | "2004";
  organizationTitle?: string;
  masteryScore?: number;
  scos: { identifier: string; title: string; href: string }[];
}

/** Extracts the launch information a player needs from imsmanifest.xml. */
export function parseManifest(xml: string): ManifestInfo {
  const doc = parser.parse(xml) as Record<string, any>;
  const manifest = doc.manifest;
  if (!manifest) throw new Error("imsmanifest.xml has no <manifest> element");

  const identifier = String(manifest["@_identifier"] ?? "manifest");

  // Version: the metadata schemaversion is authoritative; the presence of the
  // sequencing namespace is the fallback tell for 2004.
  const schemaVersion = String(
    manifest.metadata?.schemaversion ?? manifest.metadata?.schemaVersion ?? "",
  );
  let version: "1.2" | "2004" = "1.2";
  if (/2004|1\.3|CAM/i.test(schemaVersion)) version = "2004";
  else if (!/1\.2/.test(schemaVersion) && JSON.stringify(manifest).includes("imsss"))
    version = "2004";

  // Resource table: identifier -> href (respecting xml:base at both levels).
  const resourcesNode = manifest.resources ?? {};
  const resourcesBase = String(resourcesNode["@_base"] ?? "");
  const resourceHref = new Map<string, string>();
  const launchable: { identifier: string; href: string }[] = [];

  for (const res of asArray<Record<string, any>>(resourcesNode.resource)) {
    const id = String(res["@_identifier"] ?? "");
    const href = res["@_href"] ? String(res["@_href"]) : "";
    if (!href) continue;
    const base = String(res["@_base"] ?? "");
    const full = `${resourcesBase}${base}${href}`.replace(/^\/+/, "");
    if (id) resourceHref.set(id, full);
    const scormType = String(res["@_scormtype"] ?? res["@_scormType"] ?? "").toLowerCase();
    if (scormType === "sco" || scormType === "") launchable.push({ identifier: id, href: full });
  }

  // Organization tree: <item identifierref="..."> entries in document order are
  // the SCOs a learner actually launches.
  const organizations = manifest.organizations ?? {};
  const orgList = asArray<Record<string, any>>(organizations.organization);
  const defaultOrgId = String(organizations["@_default"] ?? "");
  const org = orgList.find((o) => String(o["@_identifier"]) === defaultOrgId) ?? orgList[0];

  const scos: ManifestInfo["scos"] = [];
  let masteryScore: number | undefined;

  const walk = (node: Record<string, any>) => {
    for (const item of asArray<Record<string, any>>(node.item)) {
      const ref = item["@_identifierref"] ? String(item["@_identifierref"]) : "";
      const title = String(item.title ?? item["@_identifier"] ?? "Untitled");
      const href = ref ? resourceHref.get(ref) : undefined;
      if (href) scos.push({ identifier: String(item["@_identifier"] ?? ref), title, href });
      const mastery = item.masteryscore ?? item.masteryScore;
      if (mastery !== undefined && masteryScore === undefined) {
        const n = Number(mastery);
        if (Number.isFinite(n)) masteryScore = n;
      }
      walk(item);
    }
  };
  if (org) walk(org);

  // Some packages ship no organization items — fall back to the resource table.
  if (!scos.length) {
    for (const l of launchable) {
      scos.push({ identifier: l.identifier, title: "Course content", href: l.href });
    }
  }
  if (!scos.length) throw new Error("No launchable SCO found in imsmanifest.xml");

  return {
    identifier,
    version,
    organizationTitle: org?.title ? String(org.title) : undefined,
    masteryScore,
    scos,
  };
}

/* ------------------------------ Extraction ------------------------- */

/** Rejects archive entries that would escape the package directory. */
function safeEntryPath(entry: string): string | null {
  const normalised = entry.replace(/\\/g, "/");
  if (normalised.startsWith("/") || /^[a-zA-Z]:/.test(normalised)) return null;
  if (normalised.split("/").some((seg) => seg === "..")) return null;
  if (normalised.endsWith("/")) return null; // directory entry
  return normalised;
}

export interface ExtractResult {
  pkg: ScormPackage;
}

export async function extractPackage(
  id: string,
  archive: Uint8Array,
  opts: { filename: string; competencyIds: string[]; sizeBytes: number },
): Promise<ExtractResult> {
  const files = unzipSync(archive);

  // Locate the shallowest imsmanifest.xml — many packages are zipped with a
  // wrapping folder, which becomes the package root.
  const manifestEntries = Object.keys(files).filter((k) =>
    /(^|\/)imsmanifest\.xml$/i.test(k),
  );
  if (!manifestEntries.length) {
    throw new Error(
      "No imsmanifest.xml found. This does not look like a SCORM package — check you exported a SCORM 1.2 or 2004 zip rather than a raw course folder.",
    );
  }
  manifestEntries.sort((a, b) => a.split("/").length - b.split("/").length);
  const manifestEntry = manifestEntries[0];
  const prefix = manifestEntry.slice(0, manifestEntry.toLowerCase().lastIndexOf("imsmanifest.xml"));

  const info = parseManifest(new TextDecoder().decode(files[manifestEntry]));

  const target = path.join(PACKAGE_ROOT, id);
  await fs.mkdir(target, { recursive: true });

  let written = 0;
  for (const [entry, data] of Object.entries(files)) {
    if (prefix && !entry.startsWith(prefix)) continue;
    const relative = safeEntryPath(entry.slice(prefix.length));
    if (!relative) continue;
    const dest = path.join(target, relative);
    // Second guard: the resolved path must still sit inside the package dir.
    if (!dest.startsWith(target + path.sep)) continue;
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, data);
    written++;
  }

  const launch = info.scos[0].href;
  const launchOnDisk = path.join(target, launch.split("/").join(path.sep));
  try {
    await fs.access(launchOnDisk);
  } catch {
    throw new Error(
      `The manifest points at "${launch}" but that file is not in the archive. The package may be incomplete.`,
    );
  }

  const pkg: ScormPackage = {
    id,
    title: info.organizationTitle || opts.filename.replace(/\.zip$/i, ""),
    version: info.version,
    launchHref: launch,
    identifier: info.identifier,
    fileCount: written,
    sizeBytes: opts.sizeBytes,
    uploadedAt: new Date().toISOString(),
    competencyIds: opts.competencyIds,
    organizationTitle: info.organizationTitle,
    masteryScore: info.masteryScore,
    scos: info.scos,
  };

  return { pkg };
}

export async function deletePackageFiles(id: string) {
  await fs.rm(path.join(PACKAGE_ROOT, id), { recursive: true, force: true });
}
