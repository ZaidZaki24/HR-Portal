import { notFound } from "next/navigation";
import { ScormPlayer } from "@/components/ScormPlayer";
import { getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";
import { packageUrl } from "@/lib/scorm";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const pkg = (await getScormPackages()).find((p) => p.id === id);
  return { title: pkg?.title ?? "SCORM course" };
}

export default async function ScormPlayerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ plan?: string; activity?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const user = await requireUser();
  const [packages, state] = await Promise.all([getScormPackages(), getState(user.id)]);
  const pkg = packages.find((p) => p.id === id);
  if (!pkg) notFound();

  // Find the journey this course belongs to, so completion can return the
  // learner to the right place rather than dropping them on a library page.
  const plan =
    (query.plan && state.plans.find((p) => p.id === query.plan)) ||
    state.plans.find(
      (p) => p.status === "active" && p.weeks.some((w) => w.activities.some((a) => a.scormPackageId === id)),
    );

  const activityId =
    query.activity ??
    plan?.weeks.flatMap((w) => w.activities).find((a) => a.scormPackageId === id)?.id;

  let nextActivity: React.ComponentProps<typeof ScormPlayer>["nextActivity"] = null;
  if (plan && activityId) {
    const ordered = plan.weeks.flatMap((w) => w.activities);
    const index = ordered.findIndex((a) => a.id === activityId);
    const next = ordered.slice(index + 1).find((a) => a.status !== "complete");
    if (next) {
      nextActivity = {
        title: next.title,
        minutes: next.minutes,
        href: next.scormPackageId
          ? `/scorm/${next.scormPackageId}`
          : `/learn/${next.resourceId}?plan=${plan.id}&activity=${next.id}`,
      };
    }
  }

  return (
    <ScormPlayer
      pkg={pkg}
      track={state.scormTracks[pkg.id] ?? null}
      learnerId={state.profile.id}
      learnerName={state.profile.name}
      launchUrl={packageUrl(pkg.id, pkg.launchHref)}
      plan={plan}
      activityId={activityId}
      nextActivity={nextActivity}
    />
  );
}
