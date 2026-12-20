import Link from "next/link";
import { notFound } from "next/navigation";

import { sendSampleNotification } from "@/app/(app)/notifications/actions";
import { PersonAvatar } from "@/components/people/person-avatar";
import { RoleList } from "@/components/people/role-list";
import { PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";

import { PeopleTable } from "./people-table";

/**
 * Development only: shows what the access rules (BRD section 12) let the
 * current person see, straight from the backend, to check them by hand.
 * Open anyone in the list to see their roles and act as them.
 */
export default async function AccessCheckPage() {
  const session = await getSession();
  if (session.state !== "signed-in" || session.devPeople === null) {
    notFound();
  }
  const api = await apiClient();
  const { data: access } = await api.GET("/api/v1/dev/access");
  if (!access) {
    notFound();
  }
  const { me, devPeople } = session;
  const rolesByRef = Object.fromEntries(
    devPeople.map((person) => [person.person_ref, person.roles]),
  );
  const manager = devPeople.find((p) => p.person_ref === me.manager_ref);
  const goalsCount = access.goals_people.length;

  return (
    <>
      <PageHeader
        title="Access check"
        description="What the access rules let this person see. Development only."
      />
      <p className="text-muted-foreground -mt-4 mb-6 text-sm">
        Also for development:{" "}
        <Link href="/dev/forms" className="underline underline-offset-4">
          Form check
        </Link>
        , the shared form pattern.
      </p>
      <form action={sendSampleNotification} className="-mt-3 mb-6">
        <Button
          type="submit"
          variant="outline"
          size="sm"
          className="h-11 sm:h-8"
        >
          Send me a sample notification
        </Button>
      </form>

      <section
        aria-labelledby="roles-heading"
        className="mb-10 grid gap-6 md:grid-cols-[16rem_1fr]"
      >
        <div className="flex items-start gap-3">
          <PersonAvatar name={me.display_name} size="lg" tone="you" />
          <div className="min-w-0">
            <p className="truncate font-medium" dir="auto">
              {me.display_name}
            </p>
            <p className="text-muted-foreground text-sm">{me.unit_name}</p>
            <p className="text-muted-foreground text-sm">
              {manager ? (
                <>
                  Reports to <span dir="auto">{manager.display_name}</span>
                </>
              ) : me.manager_ref ? (
                <>
                  Reports to{" "}
                  <span className="font-mono text-xs">{me.manager_ref}</span>
                </>
              ) : (
                "Reports to no one"
              )}
            </p>
          </div>
        </div>
        <div>
          <h2 id="roles-heading" className="title-section mb-2">
            Roles
          </h2>
          <RoleList roles={me.roles} />
        </div>
      </section>

      <section aria-labelledby="scorecards-heading" className="mb-10">
        <h2 id="scorecards-heading" className="title-section mb-1">
          Scorecards they can see
        </h2>
        <p className="text-sm" data-testid="scorecards-scope">
          {access.scorecards_everyone
            ? "All scorecards"
            : [
                ...(access.scorecards_jazzworld ? ["JazzWorld"] : []),
                ...access.scorecard_units.map((unit) => unit.unit_name),
              ].join(", ") || "None"}
        </p>
      </section>

      <section aria-labelledby="goals-heading">
        <h2 id="goals-heading" className="title-section mb-1">
          Goals they can see
        </h2>
        <p
          className="text-muted-foreground mb-3 text-sm"
          data-testid="goals-scope"
        >
          {access.goals_everyone
            ? "Everyone's goals"
            : `${goalsCount} ${goalsCount === 1 ? "person" : "people"}`}
        </p>
        <PeopleTable
          people={access.goals_people}
          rolesByRef={rolesByRef}
          currentRef={me.person_ref}
        />
      </section>
    </>
  );
}
