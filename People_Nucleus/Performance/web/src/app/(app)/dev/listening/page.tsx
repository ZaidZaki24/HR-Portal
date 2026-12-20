import { notFound } from "next/navigation";

import { PageHeader } from "@/components/states";
import { getSession } from "@/lib/session";

import { ListeningLab } from "./listening-lab";

/**
 * Development only: Alex's ears without the speech service (A-92, A-328).
 * The microphone, the speech detector and the 3-second rule, shown as they
 * run, for developers and the browser tests (fake microphone).
 * Nothing heard here leaves the browser.
 */
export default async function ListeningPage() {
  const session = await getSession();
  if (session.state !== "signed-in" || session.devPeople === null) {
    notFound();
  }

  return (
    <>
      <PageHeader
        title="Listening check"
        description="How Alex decides when to listen. Development only; nothing you say leaves this browser."
      />
      <ListeningLab />
    </>
  );
}
