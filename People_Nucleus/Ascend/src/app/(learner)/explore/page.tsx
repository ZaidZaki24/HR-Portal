import { Suspense } from "react";
import { ExploreGrid } from "@/components/ExploreGrid";
import { SkeletonCard } from "@/components/ui";
import { Page, PageIntro } from "@/components/ui/layout";
import { fullCatalogue } from "@/lib/catalogue";
import { getCompetencies, getResources, getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Explore" };

export default async function ExplorePage() {
  const user = await requireUser();
  const [state, competencies, resources, packages] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getResources(),
    getScormPackages(),
  ]);

  const catalogue = fullCatalogue(resources, packages);

  return (
    <Page width="wide" className="space-y-7">
      <PageIntro eyebrow="Library" title="Explore the catalogue" />
      <Suspense fallback={<SkeletonCard lines={5} />}>
        <ExploreGrid
          resources={catalogue}
          competencies={competencies}
          levels={state.levels}
          saved={state.saved}
        />
      </Suspense>
    </Page>
  );
}
