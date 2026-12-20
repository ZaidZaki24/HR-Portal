import { Suspense } from "react";
import { PageHeader } from "@/components/ui";
import { SkillsConsole } from "@/components/skills/console/SkillsConsole";
import { requireAdmin } from "@/lib/session";

export const metadata = { title: "Skills" };

/**
 * The Skills Intelligence Layer's console, hosted in Ascend (v2.0 A-41).
 * The screens call the layer only; what they do is defined in the layer's BRD.
 */
export default async function AdminSkillsPage() {
  await requireAdmin();
  const linked = process.env.NUCLEUS_LINK === "true";
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Skills database"
        title="Skills, roles and requirements"
        description={
          linked
            ? "The skills every role needs and the level (P1–P7) it needs them at. Assessments, learning plans, gaps and content all measure against this. It comes from the Nucleus skills taxonomy and refreshes every 15 minutes; change it in Nucleus, not here."
            : "The skills every role needs and the level it needs them at. Assessments, learning plans, gaps and content all measure against this."
        }
      />
      <Suspense>
        <SkillsConsole linked={linked} />
      </Suspense>
    </div>
  );
}
