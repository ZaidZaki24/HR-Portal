import { PageHeader } from "@/components/ui";
import { AssessmentBank } from "@/components/admin/AssessmentBank";
import { getCompetencies, getQuestions } from "@/lib/store";
import { agentAvailable } from "@/lib/agent";

export const metadata = { title: "Assessment bank" };

export default async function AdminAssessmentsPage() {
  const [competencies, items] = await Promise.all([getCompetencies(), getQuestions()]);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Assessment bank" title="Dynamic assessments, per competency" />
      <AssessmentBank competencies={competencies} items={items} agentReady={agentAvailable()} />
    </div>
  );
}
