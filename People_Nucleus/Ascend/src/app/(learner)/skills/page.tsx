import { MySkills } from "@/components/skills/MySkills";
import { requireUser } from "@/lib/session";

export const metadata = { title: "My skills" };

export default async function MySkillsPage() {
  await requireUser();
  return <MySkills />;
}
