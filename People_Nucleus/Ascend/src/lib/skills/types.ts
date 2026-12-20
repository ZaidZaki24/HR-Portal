/* ==================================================================== *
 * Skills Intelligence Layer — domain types (Skills Layer BRD v1.0).
 *
 * Shared by the layer's server code and the screens that show its data.
 * Nothing here may import server-only modules.
 * ==================================================================== */

export type Level = 1 | 2 | 3 | 4 | 5 | 6 | 7;
/** The level scale, 1..7 (shared with Ascend's ProficiencyLevel). */
export const SKILL_LEVELS: Level[] = [1, 2, 3, 4, 5, 6, 7];
export const MAX_SKILL_LEVEL = 7;

/** P1 to P7, SFIA's names. */
export const LEVEL_NAMES: Record<Level, string> = {
  1: "Follow",
  2: "Assist",
  3: "Apply",
  4: "Enable",
  5: "Ensure",
  6: "Initiate",
  7: "Set strategy",
};

export const levelLabel = (l: number | null | undefined) =>
  l && l >= 1 && l <= MAX_SKILL_LEVEL ? `P${l} ${LEVEL_NAMES[l as Level]}` : "No level";

export type Tier = "declared" | "validated" | "verified";
export const TIERS: Tier[] = ["declared", "validated", "verified"];
export const TIER_RANK: Record<Tier, number> = { declared: 1, validated: 2, verified: 3 };

/** S-23: the base a tier starts at, and the ceiling it cannot pass. */
export const TIER_BASE: Record<Tier, number> = { declared: 30, validated: 60, verified: 90 };
export const TIER_CEILING: Record<Tier, number> = { declared: 50, validated: 80, verified: 100 };

export type EvidenceKind =
  | "declared"
  | "peer"
  | "validated"
  | "verified_sitting"
  | "verified_checkpoint"
  | "verified_at_hire"
  | "certification"
  | "completion"
  | "tempo"
  | "kpi"
  | "time_in_role";

/** The tier each kind of evidence writes. Confidence-only kinds never move a level (S-20, S-21). */
export const KIND_TIER: Record<EvidenceKind, Tier | "confidence"> = {
  declared: "declared",
  time_in_role: "declared",
  peer: "confidence",
  validated: "validated",
  verified_sitting: "verified",
  verified_checkpoint: "verified",
  verified_at_hire: "verified",
  certification: "verified",
  completion: "confidence",
  tempo: "confidence",
  kpi: "confidence",
};

export const KIND_LABEL: Record<EvidenceKind, string> = {
  declared: "Self-declared",
  peer: "Peer validation",
  validated: "Manager validation",
  verified_sitting: "Assessment sitting",
  verified_checkpoint: "Plan checkpoint",
  verified_at_hire: "Measured at hire",
  certification: "Certification",
  completion: "Course completed",
  tempo: "Tempo checkpoint",
  kpi: "KPI outcome",
  time_in_role: "Time in role",
};

export interface Tenant {
  id: string;
  name: string;
  emailDomains: string[];
  mobility: boolean;
  settings: TenantSettings;
}

export interface TenantSettings {
  /** S-22: months before verified evidence drops to validated. */
  verifiedDecayMonths: number;
  /** S-22: months before validated evidence drops to declared. */
  validatedDecayMonths: number;
}

export const DEFAULT_SETTINGS: TenantSettings = { verifiedDecayMonths: 18, validatedDecayMonths: 12 };

export interface Cluster {
  id: string;
  name: string;
  description: string;
  ownerEmail?: string | null;
}

export type SkillType = "technical" | "functional" | "behavioural";
export type SkillStatus = "draft" | "active" | "retired" | "merged";

export interface Skill {
  id: string;
  name: string;
  aliases: string[];
  clusterId: string | null;
  type: SkillType;
  tenants: string[];
  status: SkillStatus;
  mergedInto?: string | null;
  ownerEmail?: string | null;
  version: number;
  summary: string;
  subSkills: string[];
  hoursPerLevel: number;
  /** P1..P7 lines as of the read date. */
  descriptors: Record<string, string>;
  updatedAt: string;
}

export interface Requirement {
  skillId: string;
  targetLevel: Level;
  critical: boolean;
  weight: number;
  effectiveFrom: string;
}

export interface Role {
  id: string;
  tenantId: string;
  name: string;
  department: string;
  division: string;
  jobFamily: string;
  gradeBand: string;
  ownerEmail?: string | null;
  status: "draft" | "active" | "retired";
  titles: string[];
  description: string;
  requirements: Requirement[];
  /** People who hold the role now; S-07 refuses to delete a role while this is above zero. */
  holders?: number;
}

export interface Person {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  title: string;
  department: string;
  office: string;
  managerId: string | null;
  roleId: string | null;
  roleSince: string | null;
  active: boolean;
  profileConfirmedAt: string | null;
}

export interface Evidence {
  id: number;
  tenantId: string;
  personId: string;
  skillId: string;
  kind: EvidenceKind;
  tier: Tier | "confidence";
  level: Level | null;
  confidenceDelta: number;
  sourceSystem: string;
  actor: string;
  /** Who the actor is, for the person's own history (S-25). */
  actorName?: string;
  reference: string;
  reason: string | null;
  note: string | null;
  detail: Record<string, unknown>;
  observedAt: string;
  expiresAt: string | null;
  supersededBy: number | null;
}

export interface ProfileRow {
  personId: string;
  skillId: string;
  level: Level | null;
  tier: Tier | null;
  confidence: number;
  lastEvidenceAt: string | null;
  decayAt: string | null;
  remeasureDue: boolean;
}

/** A row of a person's profile as a screen shows it: the profile plus what the role asks. */
export interface ProfileLine extends ProfileRow {
  skillName: string;
  clusterName: string;
  target: Level | null;
  critical: boolean;
  gap: number;
  /** Required by the person's role (S-16), as opposed to held from elsewhere. */
  required: boolean;
  descriptors: Record<string, string>;
  subSkills: string[];
  /** Declared-tier claim, for the checks in S-18. */
  declaredLevel: Level | null;
  evidence?: Evidence[];
}

export interface PersonProfile {
  person: Person;
  role: Role | null;
  lines: ProfileLine[];
  /** Tiers the caller was allowed to see (S-26). */
  visibleTiers: Tier[];
}

export interface SkillRequest {
  id: number;
  tenantId: string;
  requesterId: string;
  requesterName?: string;
  name: string;
  reason: string;
  clusterId: string | null;
  suggestedSkillId: string | null;
  status: "open" | "approved" | "merged" | "declined";
  decidedBy: string | null;
  reply: string | null;
  resolvedSkillId: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface DeclarationDraft {
  skillId: string;
  level: Level;
  rationale: string;
  source: string;
}

/** Who is asking. The layer decides access from this alone (S-29). */
export type Actor =
  | {
      kind: "person";
      personId: string;
      /** Administrator scope: null = every tenant. Absent for non-admins. */
      adminTenants?: string[] | null;
      /** Jazzy acting for the person carries the same access and is recorded as the source. */
      via?: string;
    }
  | {
      kind: "system";
      /** ascend, moxiv, ats, bench, performance, udemy, people */
      system: string;
    };

export const actorLabel = (a: Actor) =>
  a.kind === "person" ? `${a.via ? `${a.via}:` : ""}${a.personId}` : `system:${a.system}`;

export class LayerError extends Error {
  constructor(
    message: string,
    public status = 400,
    /** The rule a rejected write broke (S-53). */
    public rule?: string,
  ) {
    super(message);
  }
}
