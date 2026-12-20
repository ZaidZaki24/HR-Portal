import "server-only";
import { planProgress } from "./derive";
import { PROFICIENCY_LABELS } from "./types";
import type {
  AnalyticsResult,
  AnalyticsSpec,
  Competency,
  JobRole,
  LearnerState,
  ProficiencyLevel,
  User,
} from "./types";

/* ------------------------------------------------------------------ *
 * Organisation analytics.
 *
 * The agent never computes a number. It chooses a metric, a dimension and
 * filters; this module executes that choice against the real learner records.
 * That split is what makes prompt-based analytics trustworthy — a wrong answer
 * can only ever be the wrong *question*, never invented arithmetic.
 * ------------------------------------------------------------------ */

export interface AnalyticsInput {
  users: User[];
  states: { userId: string; state: LearnerState }[];
  competencies: Competency[];
  roles: JobRole[];
}

export const METRIC_LABELS: Record<AnalyticsSpec["metric"], { label: string; unit: string }> = {
  learners: { label: "Learners", unit: "people" },
  avg_level: { label: "Average measured level", unit: "of 5" },
  measured_competencies: { label: "Competencies measured", unit: "measurements" },
  journey_completion: { label: "Journey completion", unit: "%" },
  learning_minutes: { label: "Learning time", unit: "minutes" },
  completions: { label: "Items completed", unit: "items" },
  assessment_attempts: { label: "Assessments taken", unit: "attempts" },
  gap_to_target: { label: "Average gap to role target", unit: "levels" },
};

export const DIMENSION_LABELS: Record<AnalyticsSpec["dimension"], string> = {
  competency: "Competency",
  job_role: "Job role",
  department: "Department",
  level: "Measured level",
  week: "Week",
  none: "Overall",
};

const mean = (values: number[]) =>
  values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;

/** One row per (learner, competency) measurement, the grain most metrics need. */
interface Measurement {
  userId: string;
  user: User;
  competencyId: string;
  level: ProficiencyLevel;
  target?: ProficiencyLevel;
}

function measurements(input: AnalyticsInput): Measurement[] {
  const rolesById = new Map(input.roles.map((r) => [r.id, r]));
  const out: Measurement[] = [];
  for (const { userId, state } of input.states) {
    const user = input.users.find((u) => u.id === userId);
    if (!user) continue;
    const role = user.jobRoleId ? rolesById.get(user.jobRoleId) : undefined;
    for (const [competencyId, level] of Object.entries(state.levels)) {
      out.push({
        userId,
        user,
        competencyId,
        level,
        target: role?.requirements.find((r) => r.competencyId === competencyId)?.targetLevel,
      });
    }
  }
  return out;
}

function applyFilters(input: AnalyticsInput, spec: AnalyticsSpec): AnalyticsInput {
  const { filters } = spec;
  let users = input.users.filter((u) => u.role === "learner" && u.active);

  if (filters.jobRoleIds?.length) {
    users = users.filter((u) => u.jobRoleId && filters.jobRoleIds!.includes(u.jobRoleId));
  }
  if (filters.departments?.length) {
    const wanted = filters.departments.map((d) => d.toLowerCase());
    users = users.filter((u) => wanted.includes(u.department.toLowerCase()));
  }

  const allowed = new Set(users.map((u) => u.id));
  return {
    ...input,
    users,
    states: input.states.filter((s) => allowed.has(s.userId)),
  };
}

/** Executes a spec. Deterministic: the same spec over the same data always agrees. */
export function runAnalytics(raw: AnalyticsInput, spec: AnalyticsSpec): AnalyticsResult {
  const input = applyFilters(raw, spec);
  const competencyName = (id: string) =>
    input.competencies.find((c) => c.id === id)?.name ?? id;
  const roleName = (id?: string) => input.roles.find((r) => r.id === id)?.name ?? "Unassigned";

  const competencyFilter = spec.filters.competencyIds?.length
    ? new Set(spec.filters.competencyIds)
    : null;
  const minLevel = spec.filters.minLevel;

  let rows: { label: string; value: number; hint?: string }[] = [];
  let total: number | undefined;
  const unit = METRIC_LABELS[spec.metric].unit;

  const relevant = measurements(input).filter(
    (m) =>
      (!competencyFilter || competencyFilter.has(m.competencyId)) &&
      (minLevel === undefined || m.level >= minLevel),
  );

  /** Groups a set of records by the requested dimension. */
  const groupBy = <T>(records: T[], key: (r: T) => string) => {
    const map = new Map<string, T[]>();
    for (const record of records) {
      const k = key(record);
      map.set(k, [...(map.get(k) ?? []), record]);
    }
    return map;
  };

  const dimensionKey = (m: Measurement): string => {
    switch (spec.dimension) {
      case "competency":
        return competencyName(m.competencyId);
      case "job_role":
        return roleName(m.user.jobRoleId);
      case "department":
        return m.user.department || "Unassigned";
      case "level":
        return PROFICIENCY_LABELS[m.level];
      default:
        return "Overall";
    }
  };

  switch (spec.metric) {
    case "learners": {
      if (spec.dimension === "job_role") {
        rows = [...groupBy(input.users, (u) => roleName(u.jobRoleId))].map(([label, list]) => ({
          label,
          value: list.length,
        }));
      } else if (spec.dimension === "department") {
        rows = [...groupBy(input.users, (u) => u.department || "Unassigned")].map(
          ([label, list]) => ({ label, value: list.length }),
        );
      } else if (spec.dimension === "competency") {
        rows = [...groupBy(relevant, (m) => competencyName(m.competencyId))].map(
          ([label, list]) => ({
            label,
            value: new Set(list.map((m) => m.userId)).size,
            hint: `${new Set(list.map((m) => m.userId)).size} measured`,
          }),
        );
      } else {
        rows = [{ label: "All learners", value: input.users.length }];
      }
      total = input.users.length;
      break;
    }

    case "avg_level": {
      const grouped = groupBy(relevant, dimensionKey);
      rows = [...grouped].map(([label, list]) => ({
        label,
        value: Math.round(mean(list.map((m) => m.level)) * 100) / 100,
        hint: `${list.length} measurement${list.length === 1 ? "" : "s"}`,
      }));
      total = Math.round(mean(relevant.map((m) => m.level)) * 100) / 100;
      break;
    }

    case "measured_competencies": {
      const grouped = groupBy(relevant, dimensionKey);
      rows = [...grouped].map(([label, list]) => ({ label, value: list.length }));
      total = relevant.length;
      break;
    }

    case "gap_to_target": {
      // Only measurements where the learner's role actually sets a target can
      // contribute — otherwise there is nothing to be short of.
      const withTarget = relevant.filter((m) => m.target !== undefined);
      const grouped = groupBy(withTarget, dimensionKey);
      rows = [...grouped].map(([label, list]) => ({
        label,
        value:
          Math.round(mean(list.map((m) => Math.max(0, (m.target ?? 0) - m.level))) * 100) / 100,
        hint: `${list.length} with a role target`,
      }));
      total =
        Math.round(mean(withTarget.map((m) => Math.max(0, (m.target ?? 0) - m.level))) * 100) / 100;
      break;
    }

    case "journey_completion": {
      const perLearner = input.states.map(({ userId, state }) => {
        const user = input.users.find((u) => u.id === userId)!;
        const plans = state.plans.filter((p) => p.status !== "archived");
        const percents = plans.map((p) => planProgress(p).percent);
        return { user, value: percents.length ? mean(percents) : 0, plans: plans.length };
      });
      const grouped = groupBy(
        perLearner.filter((p) => p.plans > 0),
        (p) =>
          spec.dimension === "job_role"
            ? roleName(p.user.jobRoleId)
            : spec.dimension === "department"
              ? p.user.department || "Unassigned"
              : "Overall",
      );
      rows = [...grouped].map(([label, list]) => ({
        label,
        value: Math.round(mean(list.map((l) => l.value))),
        hint: `${list.length} learner${list.length === 1 ? "" : "s"} with a journey`,
      }));
      total = Math.round(mean(perLearner.filter((p) => p.plans > 0).map((p) => p.value)));
      break;
    }

    case "learning_minutes":
    case "completions":
    case "assessment_attempts": {
      const perLearner = input.states.map(({ userId, state }) => {
        const user = input.users.find((u) => u.id === userId)!;
        const value =
          spec.metric === "learning_minutes"
            ? Object.values(state.activity).reduce((s, m) => s + m, 0)
            : spec.metric === "completions"
              ? state.completed.length
              : state.assessments.length;
        return { user, state, value };
      });

      if (spec.dimension === "week") {
        // Aggregate activity by ISO week across every learner.
        const byWeek = new Map<string, number>();
        for (const { state } of input.states) {
          for (const [date, minutes] of Object.entries(state.activity)) {
            const d = new Date(`${date}T00:00:00Z`);
            const monday = new Date(d);
            monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
            const key = monday.toISOString().slice(0, 10);
            byWeek.set(key, (byWeek.get(key) ?? 0) + minutes);
          }
        }
        rows = [...byWeek]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([label, value]) => ({ label: `w/c ${label}`, value }));
        total = rows.reduce((s, r) => s + r.value, 0);
        break;
      }

      const grouped = groupBy(perLearner, (p) =>
        spec.dimension === "job_role"
          ? roleName(p.user.jobRoleId)
          : spec.dimension === "department"
            ? p.user.department || "Unassigned"
            : spec.dimension === "none"
              ? "Overall"
              : p.user.name,
      );
      rows = [...grouped].map(([label, list]) => ({
        label,
        value: list.reduce((s, l) => s + l.value, 0),
      }));
      total = perLearner.reduce((s, p) => s + p.value, 0);
      break;
    }
  }

  if (spec.sort === "value_desc") rows.sort((a, b) => b.value - a.value);
  else if (spec.sort === "value_asc") rows.sort((a, b) => a.value - b.value);
  else rows.sort((a, b) => a.label.localeCompare(b.label));

  return {
    spec,
    rows: rows.slice(0, Math.max(1, Math.min(30, spec.limit || 12))),
    unit,
    total,
    unsupported: rows.length === 0 ? "No records match that question yet." : undefined,
  };
}

/** The fixed set of cards the admin overview always shows. */
export function overviewMetrics(input: AnalyticsInput) {
  const learners = input.users.filter((u) => u.role === "learner" && u.active);
  const all = measurements(input);
  const withTarget = all.filter((m) => m.target !== undefined);
  const activePlans = input.states.flatMap(({ state }) =>
    state.plans.filter((p) => p.status === "active"),
  );

  return {
    learners: learners.length,
    measured: all.length,
    coverage: learners.length
      ? Math.round(
          (input.states.filter(({ state }) => Object.keys(state.levels).length > 0).length /
            learners.length) *
            100,
        )
      : 0,
    averageLevel: Math.round(mean(all.map((m) => m.level)) * 100) / 100,
    averageGap: Math.round(mean(withTarget.map((m) => Math.max(0, (m.target ?? 0) - m.level))) * 100) / 100,
    activePlans: activePlans.length,
    planCompletion: activePlans.length
      ? Math.round(mean(activePlans.map((p) => planProgress(p).percent)))
      : 0,
    assessments: input.states.reduce((s, { state }) => s + state.assessments.length, 0),
    learningMinutes: input.states.reduce(
      (s, { state }) => s + Object.values(state.activity).reduce((a, m) => a + m, 0),
      0,
    ),
    completions: input.states.reduce((s, { state }) => s + state.completed.length, 0),
    adaptations: input.states.reduce(
      (s, { state }) => s + state.plans.reduce((a, p) => a + p.adaptations.length, 0),
      0,
    ),
    scormAttempts: input.states.reduce(
      (s, { state }) => s + Object.values(state.scormTracks).reduce((a, t) => a + t.attempts, 0),
      0,
    ),
  };
}
