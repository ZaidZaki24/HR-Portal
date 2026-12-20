import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { NoAccess, PageHeader } from "@/components/states";
import { canSee } from "@/lib/nav";
import { toolsFor } from "@/lib/oversight";
import { getSession } from "@/lib/session";

/**
 * Oversight (plan 3C): the tools that watch the system itself, as one list.
 * Each person sees the ones their role includes; the backend decides what
 * each one shows.
 */
export default async function OversightPage() {
  const session = await getSession();
  if (
    session.state !== "signed-in" ||
    !canSee("oversight", session.me, session.devPeople !== null)
  ) {
    return <NoAccess />;
  }
  const tools = toolsFor(session.me.roles);
  return (
    <>
      <PageHeader
        title="Oversight"
        description="Investigations, how people use the AI agents, and the audit log"
      />
      <ul className="border-border max-w-3xl divide-y border-y">
        {tools.map((tool) => (
          <li key={tool.id}>
            <Link
              href={tool.href}
              className="hover:bg-secondary/60 focus-visible:ring-ring/50 -mx-2 flex min-h-16 items-center gap-4 rounded-md px-2 py-3 outline-none focus-visible:ring-3"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{tool.label}</span>
                <span className="text-muted-foreground text-sm">
                  {tool.description}
                </span>
              </span>
              <ChevronRight
                aria-hidden
                className="text-muted-foreground size-4 shrink-0"
              />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
