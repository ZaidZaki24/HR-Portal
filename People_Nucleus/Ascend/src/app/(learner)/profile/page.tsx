import { ProfileView } from "@/components/ProfileView";
import { fullCatalogue } from "@/lib/catalogue";
import {
  achievements,
  activePlan,
  competencyViews,
  isoToday,
  profileCompletion,
} from "@/lib/derive";
import { getCompetencies, getResources, getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";

export const metadata = { title: "My profile" };

export default async function ProfilePage() {
  const user = await requireUser();
  const [state, competencies, resources, packages] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getResources(),
    getScormPackages(),
  ]);

  const catalogue = fullCatalogue(resources, packages);
  const views = competencyViews(state, competencies, catalogue);

  // Development areas come from the most recent measurement of each competency,
  // so nothing is asserted that an assessment did not actually find.
  const seen = new Set<string>();
  const developmentAreas: { competency: (typeof competencies)[number]; areas: string[] }[] = [];
  for (const run of state.assessments) {
    for (const result of run.results) {
      if (seen.has(result.competencyId) || !result.gaps.length) continue;
      const competency = competencies.find((c) => c.id === result.competencyId);
      if (!competency) continue;
      seen.add(result.competencyId);
      developmentAreas.push({ competency, areas: result.gaps });
    }
  }

  return (
    <ProfileView
      profile={state.profile}
      views={views}
      plan={activePlan(state)}
      achievements={achievements(state, competencies)}
      activity={state.activity}
      today={isoToday()}
      completedCount={state.completed.length}
      totalMinutes={state.completed.reduce((s, c) => s + c.minutes, 0)}
      assessmentCount={state.assessments.length}
      developmentAreas={developmentAreas}
      completion={profileCompletion(state)}
    />
  );
}
