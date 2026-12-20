import { notFound, redirect } from "next/navigation";
import { LearningPlayer } from "@/components/LearningPlayer";
import { fullCatalogue } from "@/lib/catalogue";
import { getCompetencies, getResources, getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [resources, packages] = await Promise.all([getResources(), getScormPackages()]);
  const resource = fullCatalogue(resources, packages).find((r) => r.id === id);
  return { title: resource?.title ?? "Learning" };
}

export default async function LearnPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ plan?: string; activity?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const [state, competencies, resources, packages] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getResources(),
    getScormPackages(),
  ]);

  const resource = fullCatalogue(resources, packages).find((r) => r.id === id);
  if (!resource) notFound();

  // SCORM has its own player with a full run-time; never render it here.
  if (resource.scormPackageId) redirect(`/scorm/${resource.scormPackageId}`);

  const plan = query.plan ? state.plans.find((p) => p.id === query.plan) : undefined;
  const competency = competencies.find((c) => c.id === resource.competencyIds[0]);

  // The next incomplete activity after this one, for a continuous flow.
  let nextActivity: React.ComponentProps<typeof LearningPlayer>["nextActivity"];
  if (plan) {
    const ordered = plan.weeks.flatMap((w) => w.activities);
    const index = ordered.findIndex((a) => a.id === query.activity);
    const next = ordered.slice(index + 1).find((a) => a.status !== "complete");
    if (next) {
      nextActivity = {
        id: next.id,
        title: next.title,
        minutes: next.minutes,
        modality: next.modality,
        href: next.scormPackageId
          ? `/scorm/${next.scormPackageId}`
          : `/learn/${next.resourceId}?plan=${plan.id}&activity=${next.id}`,
      };
    }
  }

  return (
    <LearningPlayer
      resource={resource}
      competency={competency}
      progress={state.resourceProgress[resource.id]}
      saved={state.saved.includes(resource.id)}
      plan={plan}
      activityId={query.activity}
      nextActivity={nextActivity}
    />
  );
}
