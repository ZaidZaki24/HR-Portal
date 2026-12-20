import { ConfirmSkills } from "@/components/skills/ConfirmSkills";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Confirm your skills" };

export default async function ConfirmSkillsPage() {
  await requireUser();
  return <ConfirmSkills />;
}
