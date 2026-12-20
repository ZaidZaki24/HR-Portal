import { ClipboardCheck, ShieldAlert } from "lucide-react";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { AssessmentRunner } from "@/components/AssessmentRunner";
import { getCompetencies, getState } from "@/lib/store";
import { getJobRoles } from "@/lib/people";
import { requireUser } from "@/lib/session";
import { myProfile } from "@/lib/skills/adapter";
import { MAX_SKILLS_PER_CHECKPOINT } from "@/lib/assessment";
import { PHASE_TITLES, type PlanPhase, type ProficiencyLevel } from "@/lib/types";

export const metadata = { title: "Assessment" };

/**
 * Measure skills (v2.0 C-42 to C-46).
 *
 * One sitting measures every skill the person's job role assigns them; the
 * candidate rates themselves on each first. A plan stage's checkpoint arrives
 * here too, from the plan (C-52).
 */
export default async function AssessmentPage({
  searchParams,
}: {
  searchParams: Promise<{ checkpoint?: string }>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const [state, competencies, roles, profile] = await Promise.all([getState(user.id), getCompetencies(), getJobRoles(), myProfile(user)]);
  const role = roles.find((r) => r.id === user.jobRoleId);
  const byId = new Map(competencies.map((c) => [c.id, c]));
  const targets = Object.fromEntries((role?.requirements ?? []).map((r) => [r.competencyId, r.targetLevel])) as Record<string, ProficiencyLevel>;
  const history = state.assessments;
  const resuming = Boolean(state.activeDiagnostic?.served?.length);

  if (!profile.person.profileConfirmedAt) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Assessment" title="Measure your skills" />
        <EmptyState
          icon={<ClipboardCheck size={18} />}
          title="Confirm your skills first"
          description="Assessment measures the skills on your profile. Check the draft we made from your role — it takes a few minutes — and then you can measure them."
          action={<LinkButton href="/skills/confirm">Confirm your skills</LinkButton>}
        />
      </div>
    );
  }

  // A checkpoint for a finished plan stage.
  if (params.checkpoint) {
    const [planId, phase] = params.checkpoint.split(":");
    const plan = state.plans.find((p) => p.id === planId);
    const ids = [...new Set((plan?.weeks ?? []).filter((w) => w.phase === phase).flatMap((w) => w.activities.map((a) => a.competencyId)))]
      .filter((id) => byId.has(id))
      .slice(0, MAX_SKILLS_PER_CHECKPOINT);
    if (!plan || !ids.length) {
      return <EmptyState icon={<ShieldAlert size={18} />} title="No checkpoint here" description="That plan stage has no skills to check." />;
    }
    return (
      <AssessmentRunner
        competencies={ids.map((id) => byId.get(id)!)}
        targets={targets}
        roleName={`${PHASE_TITLES[phase as PlanPhase] ?? "Stage"}`}
        hasHistory={history.length > 0}
        mode="checkpoint"
        request={{ checkpoint: { planId, phase } }}
      />
    );
  }

  // Every skill the person's role assigns them, in one sitting — the
  // candidate doesn't choose which.
  const sitting = profile.lines.filter((l) => l.required && byId.has(l.skillId)).map((l) => l.skillId);

  if (!sitting.length && !resuming) {
    return (
      <EmptyState
        icon={<ShieldAlert size={18} />}
        title="No skills assigned yet"
        description="Your job role sets the skills you are assessed on. Ask an administrator if it is missing."
        action={history.length ? <LinkButton href="/assessments/attempts" variant="secondary">Previous sittings</LinkButton> : undefined}
      />
    );
  }

  // The latest measuring result, shown first so it can be looked at again.
  const last = history.find((r) => (r.kind ?? "measure") === "measure");
  const latest = last
    ? {
        id: last.id,
        createdAt: last.createdAt,
        results: last.results.map((r) => ({
          competencyId: r.competencyId,
          name: byId.get(r.competencyId)?.name ?? r.competencyId,
          measuredLevel: r.measuredLevel,
          selfRated: last.selfRatings?.[r.competencyId],
        })),
      }
    : undefined;

  return (
    <AssessmentRunner
      competencies={(sitting.length ? sitting : state.activeDiagnostic?.competencyIds ?? []).map((id) => byId.get(id)!).filter(Boolean)}
      targets={targets}
      roleName={role?.name}
      hasHistory={history.length > 0}
      request={{ scope: "role" }}
      latest={latest}
    />
  );
}
