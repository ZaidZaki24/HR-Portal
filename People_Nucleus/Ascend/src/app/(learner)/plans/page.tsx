import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, GraduationCap, ShieldAlert } from "lucide-react";
import { Badge, Callout, Card, EmptyState, LinkButton, PageHeader, SectionHeader } from "@/components/ui";
import { PlanIntakeForm } from "@/components/PlanIntakeForm";
import { AiMark } from "@/components/ai/AiParts";
import { PhaseLabel } from "@/components/learning/ActivityParts";
import { daysRemaining, planProgress } from "@/lib/derive";
import { getCompetencies, getState } from "@/lib/store";
import { getJobRoles } from "@/lib/people";
import { requireUser } from "@/lib/session";
import { formatMinutes } from "@/lib/format";
import { PROFICIENCY_LABELS } from "@/lib/types";
import type { ProficiencyLevel } from "@/lib/types";

export const metadata = { title: "My plan" };

/**
 * One job: your plan.
 *
 * Three states, and the page picks — the candidate never has to work out
 * which one they are in. No role, no diagnostic, or here is your plan.
 */
export default async function PlansPage({ searchParams }: { searchParams: Promise<{ rebuild?: string }> }) {
  const user = await requireUser();
  // "Rebuild my plan": the intake form again; the new plan replaces the active one when it lands.
  const rebuild = Boolean((await searchParams).rebuild);
  const [state, competencies, roles] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getJobRoles(),
  ]);

  const role = roles.find((r) => r.id === user.jobRoleId);
  const requirements = role?.requirements ?? [];
  const byId = new Map(competencies.map((c) => [c.id, c]));
  const assigned = requirements
    .map((r) => byId.get(r.competencyId))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  const targets = Object.fromEntries(
    requirements.map((r) => [r.competencyId, r.targetLevel]),
  ) as Record<string, ProficiencyLevel>;

  const latestRun = state.assessments[0];
  const active = state.plans.find((p) => p.status === "active");
  const past = state.plans.filter((p) => p.status !== "active");

  /* ------------------------- no role assigned ------------------------ */
  if (!assigned.length) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="My plan" title="Your learning plan" />
        <EmptyState
          icon={<ShieldAlert size={18} />}
          title="No competencies are assigned to you yet"
          description="Your plan is built from the functional competencies your job role requires. An administrator sets those on your role."
        />
      </div>
    );
  }

  /* -------------------------- no diagnostic -------------------------- */
  if (!latestRun && !active) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="My plan" title="Your learning plan" />
        <EmptyState
          icon={<GraduationCap size={18} />}
          title="Take your assessment first"
          description="A plan is only useful if it starts from where you actually are. The assessment measures that in about ten minutes, and the plan is built the moment it is done — targeting the sub-skills it finds weak, and skipping what you already showed you can do."
          action={
            <LinkButton href="/assessments">
              Start my assessment <ArrowRight size={15} />
            </LinkButton>
          }
        />
      </div>
    );
  }

  /* ------------------------ measured, no plan ------------------------ */
  if (!active || (rebuild && latestRun)) {
    const unmeasured = requirements.filter(
      (r) => !latestRun.results.some((x) => x.competencyId === r.competencyId),
    );

    return (
      <div className="space-y-6">
        <PageHeader eyebrow="My plan" title="Build your plan" />

        {unmeasured.length ? (
          <Callout tone="warning">
            {unmeasured.length}{" "}
            {unmeasured.length === 1 ? "competency has" : "competencies have"} been added to your
            role since your last assessment (
            {unmeasured.map((r) => byId.get(r.competencyId)?.name).filter(Boolean).join(", ")}).
            Re-take the assessment to have{" "}
            {unmeasured.length === 1 ? "it" : "them"} included.{" "}
            <Link href="/assessments" className="font-medium text-brand hover:underline">
              Re-assess
            </Link>
          </Callout>
        ) : null}

        <PlanIntakeForm
          competencies={assigned}
          targets={targets}
          measured={state.levels}
          roleName={role?.name}
          defaults={{
            minutesPerDay: state.profile.defaultMinutesPerDay,
            preferences: state.profile.preferences,
          }}
        />
      </div>
    );
  }

  /* ---------------------------- has a plan --------------------------- */
  // One plan surface, not two. A summary page in front of the plan was a
  // page about the plan rather than the plan, so this goes straight there.
  redirect(`/plans/${active.id}`);
}
