import { AdminWorkspace } from "@/components/AdminWorkspace";
import { PageHeader } from "@/components/ui";
import { getAllStates, getCompetencies, getResources, getScormPackages } from "@/lib/store";
import type { ScormRollup } from "@/lib/types";

export const metadata = { title: "SCORM packages" };

export default async function AdminScormPage() {
  const [competencies, resources, packages, states] = await Promise.all([
    getCompetencies(),
    getResources(),
    getScormPackages(),
    getAllStates(),
  ]);

  /*
   * How the organisation is doing on each package.
   *
   * This used to be Object.assign over every learner's track map, which is
   * last-write-wins: the console showed one arbitrary learner's status and
   * score as though it were the package's. With one learner that is invisible;
   * with fifty it is wrong every time. A rollup is the only honest answer to
   * "how is this course going" anyway.
   */
  const rollups: Record<string, ScormRollup> = {};
  for (const pkg of packages) {
    const tracked = states
      .map(({ state }) => state.scormTracks[pkg.id])
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
    const completed = tracked.filter(
      (t) => t.lessonStatus === "completed" || t.lessonStatus === "passed",
    );
    const scored = tracked.filter(
      (t) => t.scoreRaw !== undefined && (t.scoreMax ?? 100) > 0,
    );
    rollups[pkg.id] = {
      learners: states.length,
      attempted: tracked.length,
      completed: completed.length,
      attempts: tracked.reduce((sum, t) => sum + (t.attempts ?? 0), 0),
      averageScore: scored.length
        ? Math.round(
            scored.reduce((sum, t) => sum + (t.scoreRaw! / (t.scoreMax ?? 100)) * 100, 0) /
              scored.length,
          )
        : undefined,
      scheduledActivities: states.reduce(
        (sum, { state }) =>
          sum +
          state.plans
            .flatMap((p) => p.weeks)
            .flatMap((w) => w.activities)
            .filter((a) => a.scormPackageId === pkg.id).length,
        0,
      ),
    };
  }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="SCORM" title="Hosted SCORM courses" />
      <AdminWorkspace
        competencies={competencies}
        resources={resources}
        packages={packages}
        rollups={rollups}
      />
    </div>
  );
}
