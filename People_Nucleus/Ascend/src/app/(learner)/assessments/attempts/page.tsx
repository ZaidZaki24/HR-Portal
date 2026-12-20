import { ArrowLeft, GraduationCap } from "lucide-react";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { AttemptHistory } from "@/components/AttemptHistory";
import { getCompetencies, getState } from "@/lib/store";
import { getJobRoles } from "@/lib/people";
import { requireUser } from "@/lib/session";
import type { ProficiencyLevel } from "@/lib/types";

export const metadata = { title: "Previous attempts" };

/**
 * Every attempt on record, on its own page.
 *
 * It used to sit under the live assessment, which meant the page a candidate
 * opened to be measured led with history they had not asked for.
 */
export default async function AttemptsPage() {
  const user = await requireUser();
  const [state, competencies, roles] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getJobRoles(),
  ]);

  const role = roles.find((r) => r.id === user.jobRoleId);
  const targets = Object.fromEntries(
    (role?.requirements ?? []).map((r) => [r.competencyId, r.targetLevel]),
  ) as Record<string, ProficiencyLevel>;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Assessment"
        title="Previous attempts"
        actions={
          <LinkButton href="/assessments" variant="secondary">
            <ArrowLeft size={15} /> Back to assessment
          </LinkButton>
        }
      />

      {state.assessments.length ? (
        <AttemptHistory runs={state.assessments} competencies={competencies} targets={targets} />
      ) : (
        <EmptyState
          icon={<GraduationCap size={18} />}
          title="No attempts yet"
          description="Once you have sat the assessment, every attempt is recorded here so you can see how your levels move."
          action={<LinkButton href="/assessments">Take my assessment</LinkButton>}
        />
      )}
    </div>
  );
}
