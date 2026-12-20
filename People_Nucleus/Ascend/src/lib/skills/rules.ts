import {
  DEFAULT_SETTINGS,
  TIER_BASE,
  TIER_CEILING,
  TIER_RANK,
  type Evidence,
  type Level,
  type ProfileRow,
  type TenantSettings,
  type Tier,
} from "./types";

/* ==================================================================== *
 * How a level gets onto a profile (Skills Layer BRD §5).
 *
 * Pure functions: given a person's evidence for one skill and a date, the
 * profile row is fully determined. Nothing writes a level directly, so every
 * level on a profile can be explained by replaying this over its evidence.
 * ==================================================================== */

const MONTH_MS = 30.44 * 24 * 3600 * 1000;
const monthsBetween = (from: string, to: Date) => (to.getTime() - Date.parse(from)) / MONTH_MS;
const addMonths = (iso: string, months: number) => new Date(Date.parse(iso) + months * MONTH_MS).toISOString();

/** Evidence that still counts: not superseded by a correction and not past its own expiry. */
export const isLive = (e: Evidence, now: Date) =>
  e.supersededBy === null && (!e.expiresAt || Date.parse(e.expiresAt) > now.getTime());

/**
 * S-22: the tier a level-setting row carries today. Verified evidence older
 * than the verified period counts as validated; validated older than the
 * validated period counts as declared; declared never expires.
 */
export function effectiveTier(e: Evidence, now: Date, s: TenantSettings): Tier | null {
  if (e.tier === "confidence" || e.level === null) return null;
  const age = monthsBetween(e.observedAt, now);
  if (e.tier === "verified") {
    if (age <= s.verifiedDecayMonths) return "verified";
    return age <= s.verifiedDecayMonths + s.validatedDecayMonths ? "validated" : "declared";
  }
  if (e.tier === "validated") return age <= s.validatedDecayMonths ? "validated" : "declared";
  return "declared";
}

/** When a row next loses a tier, for the profile's decay date. */
function nextDecay(e: Evidence, tier: Tier, s: TenantSettings): string | null {
  if (e.tier === "verified" && tier === "verified") return addMonths(e.observedAt, s.verifiedDecayMonths);
  if (e.tier === "verified" && tier === "validated") {
    return addMonths(e.observedAt, s.verifiedDecayMonths + s.validatedDecayMonths);
  }
  if (e.tier === "validated" && tier === "validated") return addMonths(e.observedAt, s.validatedDecayMonths);
  return null;
}

export interface ComputeOptions {
  now?: Date;
  settings?: TenantSettings;
}

/**
 * S-13, S-14, S-17, S-20 to S-23: one person-skill row from its evidence.
 *
 *   · Highest tier wins; within a tier the most recent evidence wins, so a
 *     verified result moves the level down as readily as up.
 *   · Confidence = tier base + modifiers − age, capped at the tier ceiling.
 *     Peers: the first three count, 10 each, doubled from a peer verified
 *     at P4+ in the skill. Completions 10, Tempo 5, KPI met 15.
 *   · Age: one point per month since the deciding evidence.
 */
export function computeProfile(
  personId: string,
  skillId: string,
  evidence: Evidence[],
  opts: ComputeOptions = {},
): ProfileRow {
  const now = opts.now ?? new Date();
  const s = opts.settings ?? DEFAULT_SETTINGS;
  const live = evidence.filter((e) => e.personId === personId && e.skillId === skillId && isLive(e, now));

  const levelled = live
    .map((e) => ({ e, tier: effectiveTier(e, now, s) }))
    .filter((x): x is { e: Evidence; tier: Tier } => x.tier !== null);

  // Highest tier, then most recent within it.
  levelled.sort(
    (a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || Date.parse(b.e.observedAt) - Date.parse(a.e.observedAt),
  );
  const deciding = levelled[0];

  const lastEvidenceAt = live.length
    ? live.map((e) => e.observedAt).sort().reverse()[0]
    : null;

  // Re-measure is due when verified evidence has aged out and nothing newer verifies the skill (C-41).
  const verifiedRows = live.filter((e) => e.tier === "verified" && e.level !== null);
  const remeasureDue =
    verifiedRows.length > 0 && !verifiedRows.some((e) => effectiveTier(e, now, s) === "verified");

  if (!deciding) {
    return {
      personId,
      skillId,
      level: null,
      tier: null,
      confidence: 0,
      lastEvidenceAt,
      decayAt: null,
      remeasureDue,
    };
  }

  const tier = deciding.tier;
  let confidence = TIER_BASE[tier];

  // Peers: the first three distinct peers count.
  const peers = live
    .filter((e) => e.kind === "peer")
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  const seenPeers = new Set<string>();
  for (const p of peers) {
    if (seenPeers.has(p.actor) || seenPeers.size >= 3) continue;
    seenPeers.add(p.actor);
    confidence += p.detail?.peerVerifiedP4 ? 20 : 10;
  }
  for (const e of live) {
    if (e.kind === "completion" || e.kind === "tempo" || e.kind === "kpi") confidence += e.confidenceDelta;
  }
  confidence -= Math.floor(Math.max(0, monthsBetween(deciding.e.observedAt, now)));
  confidence = Math.max(0, Math.min(TIER_CEILING[tier], Math.round(confidence)));

  return {
    personId,
    skillId,
    level: deciding.e.level as Level,
    tier,
    confidence,
    lastEvidenceAt,
    decayAt: nextDecay(deciding.e, tier, s),
    remeasureDue,
  };
}

/** The latest live declared level, for the "lowering needs a reason" check (S-18). */
export function declaredLevel(evidence: Evidence[], now = new Date()): Level | null {
  const rows = evidence
    .filter((e) => e.kind === "declared" && e.level !== null && isLive(e, now))
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  return (rows[0]?.level as Level) ?? null;
}

/** Confidence a confidence-only kind adds (S-20, S-21; T-15). */
export const CONFIDENCE_DELTA = { completion: 10, tempo: 5, kpi: 15 } as const;

/** R-32: a sitting writes a level for a skill only after this many scored questions on it. */
export const MIN_SCORED_FOR_LEVEL = 3;
