import { notFound } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { PlanView } from "@/components/PlanView";
import { LinkButton } from "@/components/ui";
import { currentWeek, daysRemaining } from "@/lib/derive";
import { getCompetencies, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const state = await getState(user.id);
  const plan = state.plans.find((p) => p.id === id);
  return { title: plan?.title ?? "Learning journey" };
}

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const [state, competencies] = await Promise.all([getState(user.id), getCompetencies()]);
  const plan = state.plans.find((p) => p.id === id);
  if (!plan) notFound();

  return (
    <div className="space-y-4">
      {plan.status === "active" ? (
        <div className="flex justify-end">
          <LinkButton href="/plans?rebuild=1" variant="secondary" size="sm">
            <RefreshCw size={14} /> Rebuild my plan
          </LinkButton>
        </div>
      ) : null}
      <PlanView
        plan={plan}
        competencies={competencies}
        daysLeft={daysRemaining(plan)}
        currentWeek={currentWeek(plan)}
      />
    </div>
  );
}
