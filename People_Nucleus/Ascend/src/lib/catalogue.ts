import type { Resource, ScormPackage } from "./types";

/**
 * Uploaded SCORM packages are surfaced as first-class catalogue entries so the
 * planning agent can schedule internal tracked content alongside external
 * material, and so they appear in Explore like anything else.
 */
export function scormAsResources(packages: ScormPackage[]): Resource[] {
  return packages.map((p) => ({
    id: `scorm-${p.id}`,
    title: p.title,
    provider: "Internal — SCORM",
    modality: "SCORM" as const,
    url: `/scorm/${p.id}`,
    // Most authoring tools do not publish a duration in the manifest, so this is
    // a planning estimate rather than a measured figure.
    minutes: 45,
    competencyIds: p.competencyIds,
    levelBand: [1, 4] as [Resource["levelBand"][0], Resource["levelBand"][1]],
    summary: `Tracked internal package (SCORM ${p.version}, ${p.scos.length} learning object${p.scos.length === 1 ? "" : "s"}). Completion, score and bookmark report back to your record automatically.`,
    quality: 5 as const,
    access: "Free" as const,
    internal: true,
    scormPackageId: p.id,
  }));
}

/** The full catalogue a learner can be shown: curated content plus SCORM. */
export function fullCatalogue(resources: Resource[], packages: ScormPackage[]): Resource[] {
  return [...scormAsResources(packages), ...resources];
}
