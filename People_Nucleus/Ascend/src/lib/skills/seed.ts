import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { db, tx } from "@/lib/server/pg";
import { STUB_CERTIFICATIONS } from "./talent-stub";
import { tenantForEmail, listTenants, upsertPeople, writeEvidence } from "./service";
import { MIN_SCORED_FOR_LEVEL } from "./rules";
import type { Actor } from "./types";
import { nucleusLinked } from "./link";

/* ==================================================================== *
 * The layer's starting record.
 *
 *   1. Tenants — Jazz, JazzCash, Mobilink Bank, JazzSure (People OS entities).
 *   2. The demo skill set for the AI Engineer role, written to the P1–P5
 *      scale, and the AI Associate role the pilot group holds.
 *   3. What Ascend already had: its competencies become skills under the
 *      same ids (so the question bank and library keep their tags), its
 *      roles become roles, and every past sitting that scored a skill on at
 *      least three questions becomes verified evidence (R-32).
 *
 * Runs once per database, recorded in schema_migration as "seed:v1".
 * ==================================================================== */

const SEED_MARK = "seed:v1";

export const SEED_TENANTS = [
  { id: "jazz", name: "Jazz", emailDomains: ["jazz.com.pk"], mobility: true },
  { id: "jazzcash", name: "JazzCash", emailDomains: ["jazzcash.pk", "jazzcash.com.pk"], mobility: true },
  { id: "mobilink-bank", name: "Mobilink Bank", emailDomains: ["mobilinkbank.com"], mobility: true },
  { id: "jazzsure", name: "JazzSure", emailDomains: ["jazzsure.pk", "jazzsure.com.pk"], mobility: true },
];

const CLUSTERS = [
  { id: "ai-ml", name: "AI & Machine Learning", description: "Building, evaluating and running machine-learning and generative-AI systems." },
  { id: "data", name: "Data", description: "Analysing data and building the pipelines that feed models and reports." },
  { id: "software-engineering", name: "Software Engineering", description: "Writing, securing and running production software." },
  { id: "cloud-platforms", name: "Cloud & Platforms", description: "The infrastructure models and services run on." },
  { id: "customer-experience", name: "Customer Experience", description: "Serving and retaining customers." },
  { id: "commercial", name: "Commercial", description: "Selling to and growing accounts." },
  { id: "ways-of-working", name: "Ways of Working", description: "How people plan, communicate and work together. Behavioural skills." },
];

/** Ascend's old domains, mapped onto the clusters above. */
const DOMAIN_CLUSTER: Record<string, string> = {
  "Customer Experience": "customer-experience",
  "Ways of Working": "ways-of-working",
  "Software Engineering": "software-engineering",
  Commercial: "commercial",
  "Data & AI": "ai-ml",
};

type SeedSkill = {
  id: string;
  name: string;
  aliases: string[];
  clusterId: string;
  type: "technical" | "functional" | "behavioural";
  summary: string;
  subSkills: string[];
  hoursPerLevel: number;
  descriptors: Record<string, string>;
};

/** The demo AI Engineer skill set (new ids; the three ai-* skills come from Ascend's framework). */
const AI_SKILLS: SeedSkill[] = [
  {
    id: "deep-learning",
    name: "Deep Learning",
    aliases: ["Neural Networks", "PyTorch", "TensorFlow"],
    clusterId: "ai-ml",
    type: "technical",
    summary: "Designing, training and tuning neural networks for vision, language and tabular problems.",
    subSkills: ["Network architectures", "Training and optimisation", "Transfer learning and fine-tuning", "Debugging training runs"],
    hoursPerLevel: 30,
    descriptors: {
      "1": "Follows a tutorial to train a small network and can say what layers, loss and epochs are.",
      "2": "Adapts an existing model with guidance; reads training curves and spots obvious over-fitting.",
      "3": "Chooses an architecture for a problem, fine-tunes pretrained models and fixes unstable training independently.",
      "4": "Designs training set-ups others reuse; sets standards for experiments, compute budgets and reproducibility.",
      "5": "Owns deep-learning strategy across products; decides build-versus-buy for foundation models and is accountable for the results.",
    },
  },
  {
    id: "mlops",
    name: "MLOps & Model Deployment",
    aliases: ["MLOps", "Model Deployment", "ML Engineering", "Model Serving"],
    clusterId: "ai-ml",
    type: "technical",
    summary: "Packaging, deploying, monitoring and retraining models in production.",
    subSkills: ["Packaging and serving", "CI/CD for models", "Monitoring and drift", "Retraining and rollback"],
    hoursPerLevel: 25,
    descriptors: {
      "1": "Runs an existing deployment script and knows where a model's logs and metrics live.",
      "2": "Containerises a model and deploys it to a test environment with help; adds basic health checks.",
      "3": "Ships models to production with CI/CD, monitoring and alerts for drift and latency; rolls back safely.",
      "4": "Builds the shared deployment and monitoring platform other teams use; defines release and rollback policy.",
      "5": "Is accountable for every production model's reliability and cost; sets the operating model for AI in production.",
    },
  },
  {
    id: "model-evaluation",
    name: "Model Evaluation & Responsible AI",
    aliases: ["Responsible AI", "Model Evaluation", "AI Governance", "LLM Evaluation"],
    clusterId: "ai-ml",
    type: "technical",
    summary: "Measuring whether a model is good enough, fair and safe to use, and explaining it.",
    subSkills: ["Metrics and test design", "Bias and fairness checks", "LLM evals and red-teaming", "Explainability and documentation"],
    hoursPerLevel: 20,
    descriptors: {
      "1": "Reports the metrics a template asks for and knows a model can be biased or wrong in production.",
      "2": "Computes the right metrics for a task with guidance and fills in a model card.",
      "3": "Designs evaluation sets and evals for ML and LLM systems, tests for bias and explains the trade-offs to owners.",
      "4": "Runs the responsible-AI review for a portfolio; sets evaluation standards and sign-off thresholds.",
      "5": "Owns Jazz's responsible-AI policy and is accountable to regulators and the board for model risk.",
    },
  },
  {
    id: "cloud-ai-platforms",
    name: "Cloud AI Platforms",
    aliases: ["AWS SageMaker", "Azure AI", "Vertex AI", "Bedrock", "OpenShift AI"],
    clusterId: "cloud-platforms",
    type: "technical",
    summary: "Using cloud and private-cloud AI services — managed training, model endpoints, vector stores, GPUs.",
    subSkills: ["Managed AI services", "GPU and cost management", "Security and data residency", "Private cloud (OpenShift)"],
    hoursPerLevel: 15,
    descriptors: {
      "1": "Uses a managed AI service from its console by following a runbook.",
      "2": "Provisions endpoints and storage for a project with help, within agreed cost limits.",
      "3": "Chooses and configures the right managed services, controls GPU cost and keeps customer data in region.",
      "4": "Designs the platform patterns and guardrails teams build on; negotiates capacity and cost with vendors.",
      "5": "Sets the cloud and private-cloud AI strategy for the group and is accountable for its spend and risk.",
    },
  },
  {
    id: "data-pipelines",
    name: "Data Pipelines for AI",
    aliases: ["Data Engineering", "ETL", "Feature Engineering", "Data Pipelines"],
    clusterId: "data",
    type: "technical",
    summary: "Getting clean, timely, well-documented data to models: ingestion, transformation, features and quality checks.",
    subSkills: ["SQL and data modelling", "Batch and streaming ingestion", "Feature engineering", "Data quality checks"],
    hoursPerLevel: 20,
    descriptors: {
      "1": "Writes simple SQL to pull a dataset and knows where the main data sources are.",
      "2": "Builds a scheduled extract and basic features with guidance; notices missing or late data.",
      "3": "Builds reliable pipelines with tests and data-quality checks, and engineers features models depend on.",
      "4": "Designs the feature store and pipeline standards other teams use; resolves cross-system data issues.",
      "5": "Owns the data foundation for AI across the business and is accountable for its quality and lineage.",
    },
  },
  {
    id: "ai-software-practice",
    name: "Software Engineering for AI",
    aliases: ["Software Engineering", "Clean Code", "Git", "Testing"],
    clusterId: "software-engineering",
    type: "technical",
    summary: "Turning notebooks into maintainable software: version control, tests, APIs and code review.",
    subSkills: ["Version control and review", "Testing", "APIs and services", "Code quality"],
    hoursPerLevel: 18,
    descriptors: {
      "1": "Commits code to a shared repository and runs the existing tests.",
      "2": "Writes small, tested functions and responds to review comments.",
      "3": "Builds maintainable services and APIs with tests, reviews others' code and refactors notebooks into packages.",
      "4": "Sets the engineering standards and templates the AI teams follow; mentors engineers on design.",
      "5": "Is accountable for the engineering quality of the AI estate and shapes how it is built across teams.",
    },
  },
  {
    id: "stakeholder-communication",
    name: "Communicating with Stakeholders",
    aliases: ["Stakeholder Management", "Storytelling with Data", "Presenting"],
    clusterId: "ways-of-working",
    type: "behavioural",
    summary: "Explaining technical work and its limits so business owners can decide.",
    subSkills: ["Framing the business question", "Explaining results and uncertainty", "Writing for decisions", "Managing expectations"],
    hoursPerLevel: 14,
    descriptors: {
      "1": "Shares status updates when asked, in the format the team uses.",
      "2": "Explains own work to colleagues clearly; asks the business owner what decision it supports.",
      "3": "Presents results and their uncertainty to business owners in plain terms and agrees what will be done.",
      "4": "Shapes expectations across several stakeholders and resolves conflicting priorities.",
      "5": "Represents AI work to executives and the board, and is trusted to say what it can and cannot do.",
    },
  },
];

/** The demo roles. Targets follow the P1–P5 scale; critical skills are measured first. */
const AI_ROLES = [
  {
    id: "jazz-ai-engineer",
    tenantId: "jazz",
    name: "AI Engineer",
    department: "Digital & AI",
    division: "Technology",
    jobFamily: "Data & AI",
    gradeBand: "G4–G5",
    titles: ["AI Engineer", "Machine Learning Engineer", "ML Engineer", "Senior AI Engineer", "Associate AI Engineer", "AI/ML Engineer"],
    description: "Builds and runs ML and generative-AI features in production.",
    requirements: [
      { skillId: "ai-machine-learning", targetLevel: 3, critical: true, weight: 1.5 },
      { skillId: "ai-generative-llm", targetLevel: 3, critical: true, weight: 1.5 },
      { skillId: "ai-data-analysis", targetLevel: 3, critical: true, weight: 1.2 },
      { skillId: "mlops", targetLevel: 3, critical: true, weight: 1.2 },
      { skillId: "deep-learning", targetLevel: 3, critical: false, weight: 1 },
      { skillId: "model-evaluation", targetLevel: 3, critical: false, weight: 1 },
      { skillId: "data-pipelines", targetLevel: 2, critical: false, weight: 0.8 },
      { skillId: "cloud-ai-platforms", targetLevel: 2, critical: false, weight: 0.8 },
      { skillId: "ai-software-practice", targetLevel: 3, critical: false, weight: 1 },
      { skillId: "stakeholder-communication", targetLevel: 3, critical: false, weight: 0.8 },
    ],
  },
  {
    id: "jazz-ai-associate",
    tenantId: "jazz",
    name: "AI Associate",
    department: "Digital & AI",
    division: "Technology",
    jobFamily: "Data & AI",
    gradeBand: "G2–G3",
    titles: ["AI Associate", "Associate - AI", "Graduate AI Associate", "AI Trainee"],
    description: "Graduate programme: prototypes with ML and LLMs under supervision. The pilot group.",
    requirements: [
      { skillId: "ai-data-analysis", targetLevel: 2, critical: true, weight: 1.5 },
      { skillId: "ai-machine-learning", targetLevel: 2, critical: true, weight: 1.5 },
      { skillId: "ai-generative-llm", targetLevel: 2, critical: true, weight: 1.2 },
      { skillId: "ai-software-practice", targetLevel: 2, critical: false, weight: 1 },
      { skillId: "model-evaluation", targetLevel: 2, critical: false, weight: 0.8 },
      { skillId: "stakeholder-communication", targetLevel: 2, critical: false, weight: 0.8 },
    ],
  },
  {
    id: "jazzcash-ai-engineer",
    tenantId: "jazzcash",
    name: "AI Engineer",
    department: "Data & AI",
    division: "Technology",
    jobFamily: "Data & AI",
    gradeBand: "G4–G5",
    titles: ["AI Engineer", "Machine Learning Engineer", "Data Scientist - AI"],
    description: "Fraud, credit-scoring and assistant models for JazzCash.",
    requirements: [
      { skillId: "ai-machine-learning", targetLevel: 3, critical: true, weight: 1.5 },
      { skillId: "model-evaluation", targetLevel: 3, critical: true, weight: 1.3 },
      { skillId: "ai-data-analysis", targetLevel: 3, critical: true, weight: 1.2 },
      { skillId: "mlops", targetLevel: 3, critical: false, weight: 1 },
      { skillId: "ai-generative-llm", targetLevel: 2, critical: false, weight: 1 },
      { skillId: "data-pipelines", targetLevel: 3, critical: false, weight: 1 },
    ],
  },
];

const readData = async <T>(file: string): Promise<T | null> => {
  try {
    return JSON.parse(await fs.readFile(path.join(process.cwd(), "data", file), "utf8")) as T;
  } catch {
    return null;
  }
};

type OldCompetency = {
  id: string;
  name: string;
  domain: string;
  summary: string;
  levelDescriptors: Record<string, string>;
  subSkills: string[];
  hoursPerLevel: number;
};
type OldRole = {
  id: string;
  name: string;
  family: string;
  grade?: string;
  description: string;
  department?: string;
  requirements: { competencyId: string; targetLevel: number; critical: boolean }[];
};

const g = globalThis as unknown as { __skillsSeeded?: Promise<void> };

/** Seeds the layer once. Safe to call on every request; only the first does anything. */
export function ensureSeeded(): Promise<void> {
  g.__skillsSeeded ??= seed().catch((error) => {
    g.__skillsSeeded = undefined;
    throw error;
  });
  return g.__skillsSeeded;
}

async function seed() {
  const q = await db("skills");
  if (await q.one("SELECT 1 FROM schema_migration WHERE name = $1", [SEED_MARK])) return;
  console.log("[skills] seeding the layer");

  const oldSkills = (await readData<OldCompetency[]>("competencies.json")) ?? [];
  const oldRoles = (await readData<OldRole[]>("roles.json")) ?? [];

  await tx("skills", async (t) => {
    for (const tn of SEED_TENANTS) {
      await t.query(
        `INSERT INTO tenant (id, name, email_domains, mobility, settings) VALUES ($1, $2, $3, $4, '{"verifiedDecayMonths":18,"validatedDecayMonths":12}')
         ON CONFLICT (id) DO NOTHING`,
        [tn.id, tn.name, tn.emailDomains, tn.mobility],
      );
    }
    // Linked to Nucleus: a fresh start. Skills, roles and requirements come
    // from the Nucleus skills taxonomy (./nucleus.ts) — no demo set, no copy
    // of Ascend's old framework.
    if (nucleusLinked()) return;
    for (const c of CLUSTERS) {
      await t.query("INSERT INTO cluster (id, name, description) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING", [c.id, c.name, c.description]);
    }
    const putSkill = async (s: SeedSkill) => {
      await t.query(
        `INSERT INTO skill (id, name, aliases, cluster_id, type, status, summary, sub_skills, hours_per_level, owner_email)
         VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8, 'people.analytics@jazz.com.pk') ON CONFLICT (id) DO NOTHING`,
        [s.id, s.name, s.aliases, s.clusterId, s.type, s.summary, s.subSkills, s.hoursPerLevel],
      );
      for (const [level, text] of Object.entries(s.descriptors)) {
        await t.query(
          `INSERT INTO skill_descriptor (skill_id, level, text, effective_from, actor) VALUES ($1, $2, $3, '2026-01-01', 'seed')
           ON CONFLICT DO NOTHING`,
          [s.id, Number(level), text],
        );
      }
    };
    // Ascend's framework first, under the same ids.
    for (const c of oldSkills) {
      const behavioural = c.domain === "Ways of Working";
      await putSkill({
        id: c.id,
        name: c.name,
        aliases:
          c.id === "ai-generative-llm"
            ? ["LLM Application Engineering", "Prompt Engineering", "RAG", "LLMs"]
            : c.id === "ai-data-analysis"
              ? ["Python for AI", "Python", "Pandas"]
              : c.id === "ai-machine-learning"
                ? ["Machine Learning Fundamentals", "ML"]
                : [],
        clusterId: DOMAIN_CLUSTER[c.domain] ?? "ways-of-working",
        type: behavioural ? "behavioural" : "technical",
        summary: c.summary,
        subSkills: c.subSkills,
        hoursPerLevel: c.hoursPerLevel,
        descriptors: c.levelDescriptors,
      });
    }
    for (const s of AI_SKILLS) await putSkill(s);

    for (const c of STUB_CERTIFICATIONS) {
      await t.query(
        `INSERT INTO certification (id, name, issuer, skill_id, level, valid_months) SELECT $1, $2, $3, $4, $5, $6
          WHERE EXISTS (SELECT 1 FROM skill WHERE id = $4) ON CONFLICT (id) DO NOTHING`,
        [c.id, c.name, c.issuer, c.skillId, c.level, c.validMonths],
      );
    }

    const putRole = async (r: {
      id: string; tenantId: string; name: string; department: string; division: string; jobFamily: string;
      gradeBand: string; titles: string[]; description: string;
      requirements: { skillId: string; targetLevel: number; critical: boolean; weight: number }[];
    }) => {
      await t.query(
        `INSERT INTO role (id, tenant_id, name, department, division, job_family, grade_band, titles, description, status, owner_email)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active', 'people.analytics@jazz.com.pk') ON CONFLICT (id) DO NOTHING`,
        [r.id, r.tenantId, r.name, r.department, r.division, r.jobFamily, r.gradeBand, r.titles, r.description],
      );
      for (const req of r.requirements) {
        await t.query(
          `INSERT INTO role_requirement (role_id, skill_id, target_level, critical, weight, effective_from, actor, reason)
           SELECT $1, $2, $3, $4, $5, '2026-01-01', 'seed', 'initial load'
            WHERE EXISTS (SELECT 1 FROM skill WHERE id = $2)
              AND NOT EXISTS (SELECT 1 FROM role_requirement WHERE role_id = $1 AND skill_id = $2 AND effective_to IS NULL)`,
          [r.id, req.skillId, req.targetLevel, req.critical, req.weight],
        );
      }
    };
    // Ascend's roles keep their ids, so people assigned to them stay assigned.
    for (const r of oldRoles) {
      await putRole({
        id: r.id,
        tenantId: "jazz",
        name: r.name,
        department: r.department ?? "",
        division: "",
        jobFamily: r.family,
        gradeBand: r.grade ?? "",
        titles: [],
        description: r.description,
        requirements: r.requirements.map((x) => ({ skillId: x.competencyId, targetLevel: x.targetLevel, critical: x.critical, weight: 1 })),
      });
    }
    for (const r of AI_ROLES) await putRole(r);
  });

  await syncPeopleFromAscend();
  if (!nucleusLinked()) await importPastSittings();

  await q.query("INSERT INTO schema_migration (name) VALUES ($1) ON CONFLICT DO NOTHING", [SEED_MARK]);
  console.log("[skills] seeded");
  if (nucleusLinked()) {
    // Started, not awaited: seeding can be triggered from inside a people-list
    // write (saveUsers → pushPeople → ensureSeeded), and the sync takes that
    // same lock — awaiting it here would deadlock the first sign-in.
    void import("./nucleus")
      .then(({ syncFromNucleus }) => syncFromNucleus())
      .catch((e) => console.error("[nucleus] first sync failed:", e instanceof Error ? e.message : e));
  }
}

/** Everyone Ascend knows, written into the layer's people record (the pilot's stand-in for People OS). */
export async function syncPeopleFromAscend() {
  const { getUsers } = await import("@/lib/people");
  const users = await getUsers();
  const tenants = await listTenants();
  const sys: Actor = { kind: "system", system: "people" };
  await upsertPeople(
    sys,
    users.map((u) => ({
      id: u.id,
      tenantId: u.tenantId ?? tenantForEmail(tenants, u.email) ?? "jazz",
      email: u.email,
      name: u.name,
      title: u.jobTitle ?? "",
      department: u.department,
      office: u.location,
      managerId: u.managerId ?? null,
      roleId: u.jobRoleId ?? undefined,
      active: u.active,
      externalId: u.externalId ?? null,
    })),
  );
}

/** R-32 / R-33 applied to history: each past sitting's skills with ≥3 scored questions become verified evidence. */
async function importPastSittings() {
  const { getAllStates } = await import("@/lib/store");
  const ascend: Actor = { kind: "system", system: "ascend" };
  const skills = new Set((await (await db("skills")).query<{ id: string }>("SELECT id FROM skill")).map((r) => r.id));
  for (const { userId, state } of await getAllStates()) {
    for (const run of state.assessments ?? []) {
      for (const result of run.results ?? []) {
        if (!skills.has(result.competencyId)) continue;
        const scored = (run.responses ?? []).filter((r) => r.competencyId === result.competencyId).length;
        if (scored < MIN_SCORED_FOR_LEVEL) continue;
        await writeEvidence(ascend, {
          kind: "verified_sitting",
          personId: userId,
          skillId: result.competencyId,
          level: result.measuredLevel,
          reference: `attempt:${run.id}`,
          observedAt: run.createdAt,
          detail: { scoredQuestions: scored, attemptId: run.id, imported: true },
        }).catch((error) => console.warn(`[skills] could not import ${run.id}/${result.competencyId}:`, error.message));
      }
    }
  }
}
