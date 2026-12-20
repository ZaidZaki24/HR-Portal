import { Sparkles } from "lucide-react";
import { MyLearning } from "@/components/MyLearning";
import { LinkButton, PageHeader } from "@/components/ui";
import { fullCatalogue } from "@/lib/catalogue";
import { getResources, getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";

export const metadata = { title: "My Learning" };

export default async function MyLearningPage() {
  const user = await requireUser();
  const [state, resources, packages] = await Promise.all([
    getState(user.id),
    getResources(),
    getScormPackages(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Learning"
        description="Everything you are part-way through, assigned, saved or have completed."
        actions={
          <LinkButton href="/plans" variant="secondary">
            <Sparkles size={15} /> Build a journey
          </LinkButton>
        }
      />
      <MyLearning
        resources={fullCatalogue(resources, packages)}
        progress={state.resourceProgress}
        saved={state.saved}
        assigned={state.assigned}
        completed={state.completed}
        plans={state.plans}
      />
    </div>
  );
}
