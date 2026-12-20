import { redirect } from "next/navigation";
import { TeamView } from "@/components/skills/TeamView";
import { requireUser } from "@/lib/session";
import { isManager } from "@/lib/skills/service";
import { ensureSeeded } from "@/lib/skills/seed";

export const metadata = { title: "My team" };

/** v2.0 M-01: only people with direct reports in the people record see this. */
export default async function TeamPage() {
  const user = await requireUser();
  await ensureSeeded();
  if (!(await isManager(user.id))) redirect("/home");
  return <TeamView />;
}
