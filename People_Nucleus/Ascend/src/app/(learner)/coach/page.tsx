import { Suspense } from "react";
import { Page } from "@/components/ui/layout";
import { SkeletonCard } from "@/components/ui";
import { CoachPanel } from "@/components/CoachPanel";
import { requireUser } from "@/lib/session";
import { agentAvailable } from "@/lib/agent";

export const metadata = { title: "Learning coach" };

/**
 * No page intro: the coach is a chat surface and owns the whole viewport,
 * and its idle state already carries the title. A header above it would push
 * the composer down and reintroduce the dead band at the top.
 */
export default async function CoachPage() {
  await requireUser();
  return (
    <Page>
      <Suspense fallback={<SkeletonCard lines={4} />}>
        <CoachPanel available={agentAvailable()} />
      </Suspense>
    </Page>
  );
}
