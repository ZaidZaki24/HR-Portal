import { PageHeader } from "@/components/ui";
import { TempoAdmin } from "@/components/admin/TempoAdmin";
import { requireAdmin } from "@/lib/session";
import { getUsers } from "@/lib/people";
import { getTempoSettings, getTempoTracks, tempoInsights } from "@/lib/server/tempo";

export const metadata = { title: "Tempo audio" };

export default async function AdminTempoPage() {
  await requireAdmin();
  const [tracks, settings, insights, users] = await Promise.all([getTempoTracks(), getTempoSettings(), tempoInsights(), getUsers()]);
  // Only the people who appear in the insights, not the whole directory.
  const ids = new Set(insights.perTrack.flatMap((t) => t.listenerRows.map((r) => r.userId)));
  const people = Object.fromEntries(
    users.filter((u) => ids.has(u.id)).map((u) => [u.id, { name: u.name, email: u.email, department: u.department }]),
  );
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Tempo"
        title="Audio learning"
        description="The Tempo catalogue learners listen to, who is listening, and the rules that credit their time."
      />
      <TempoAdmin tracks={tracks} settings={settings} insights={insights} people={people} />
    </div>
  );
}
