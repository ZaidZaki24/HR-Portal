import { PageHeader } from "@/components/ui";
import { DiscoveryConsole } from "@/components/admin/DiscoveryConsole";
import { getCandidates, getCompetencies } from "@/lib/store";
import { agentAvailable } from "@/lib/agent";

export const metadata = { title: "Content discovery" };

export default async function AdminDiscoveryPage() {
  const [competencies, candidates] = await Promise.all([getCompetencies(), getCandidates()]);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Content discovery" title="Let the agent go and find the content" />
      <DiscoveryConsole
        competencies={competencies}
        initial={candidates}
        agentReady={agentAvailable()}
      />
    </div>
  );
}
