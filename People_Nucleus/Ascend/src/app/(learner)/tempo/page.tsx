import { TempoHome } from "@/components/tempo/TempoHome";
import { requireUser } from "@/lib/session";
import { getState } from "@/lib/store";
import { tempoView } from "@/lib/server/tempo";

export const metadata = { title: "Tempo" };

export default async function TempoPage() {
  const user = await requireUser();
  const view = await tempoView(user, await getState(user.id));
  return <TempoHome initial={view} />;
}
