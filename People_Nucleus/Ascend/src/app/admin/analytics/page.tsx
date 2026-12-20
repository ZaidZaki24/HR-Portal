import { AnalyticsConsole } from "@/components/admin/AnalyticsConsole";
import { agentAvailable } from "@/lib/agent";

export const metadata = { title: "Analytics" };

/**
 * Ask the learning data a question.
 *
 * No page header: the console is a chat surface and owns the whole viewport,
 * and its idle state already carries the title. A header above it would push
 * the composer down and reintroduce the dead band this page used to have.
 */
export default function AdminAnalyticsPage() {
  return <AnalyticsConsole agentReady={agentAvailable()} />;
}
