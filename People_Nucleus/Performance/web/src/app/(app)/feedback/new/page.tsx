import { ChevronRight, Search } from "lucide-react";
import Link from "next/link";

import { EmptyState, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/server";
import { KIND_LABELS, type FeedbackKind } from "@/lib/feedback";
import { getSession } from "@/lib/session";

import { BackLink } from "../../kpis/back-link";
import { GiveForm } from "./give-form";

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

const LINK =
  "focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 items-center rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 md:min-h-9";

/**
 * Give feedback (section 6; FBK-01 *). From a KPI, a person on the team
 * list, a request or the Feedback page, the person and the kind come in the
 * address; otherwise the giver finds the person first. What may be given is
 * the backend's (`GET /perf/feedback/options`).
 */
export default async function GiveFeedbackPage(
  props: PageProps<"/feedback/new">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const params = await props.searchParams;
  const about = first(params.about).trim();
  const q = first(params.q).trim();
  const api = await apiClient();

  if (!about) {
    const { me } = session;
    // One-tap choices for the people feedback most often goes to: the line
    // manager and, for a manager, their direct reports. Who may be given what
    // is still the backend's, on the next page.
    const [{ data: found }, { data: manager }, { data: team }] =
      await Promise.all([
        q
          ? api.GET("/api/v1/perf/feedback/people", {
              params: { query: { q } },
            })
          : Promise.resolve({ data: [] }),
        me.manager_ref
          ? api.GET("/api/v1/perf/feedback/options", {
              params: { query: { about: me.manager_ref } },
            })
          : Promise.resolve({ data: undefined }),
        me.roles.includes("line_manager")
          ? api.GET("/api/v1/perf/team", { params: { query: {} } })
          : Promise.resolve({ data: undefined }),
      ]);
    const quick = [
      ...(manager
        ? [{ person: manager.about, note: "Your line manager" }]
        : []),
      ...(team?.people ?? [])
        .filter((row) => row.manager?.person_ref === me.person_ref)
        .slice(0, 12)
        .map((row) => ({ person: row.person, note: "Reports to you" })),
    ];
    return (
      <>
        <BackLink href="/feedback" label="Feedback" />
        <PageHeader
          title="Give feedback"
          description="Find the colleague, then write a few lines. Or give your own self-reflection."
        />
        <p className="mb-6 text-sm">
          <Link
            href={`/feedback/new?about=${encodeURIComponent(session.me.person_ref)}&kind=self_reflection`}
            className={LINK}
          >
            Write your self-reflection
          </Link>
        </p>
        {quick.length > 0 && !q ? (
          <section aria-labelledby="quick-heading" className="mb-8 max-w-xl">
            <h2 id="quick-heading" className="title-section mb-1">
              People you work with
            </h2>
            <ul className="divide-border border-border divide-y border-y">
              {quick.map(({ person, note }) => (
                <li key={person.person_ref}>
                  <Link
                    href={`/feedback/new?about=${encodeURIComponent(person.person_ref)}`}
                    className="group hover:bg-muted/50 focus-visible:ring-ring/50 -mx-2 flex min-h-12 items-center justify-between gap-3 rounded-md px-2 py-2 outline-none focus-visible:ring-3"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium" dir="auto">
                        {person.display_name}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {note}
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
          </section>
        ) : null}
        <form
          method="get"
          role="search"
          aria-label="Find a colleague"
          className="mb-6 flex max-w-xl flex-col gap-2"
        >
          <Label htmlFor="person-search">
            {quick.length > 0 && !q
              ? "Or find a colleague"
              : "Find a colleague"}
          </Label>
          <div className="flex gap-2">
            <Input
              id="person-search"
              name="q"
              type="search"
              defaultValue={q}
              autoComplete="off"
              placeholder="Name"
              className="h-11 md:h-9"
            />
            <Button type="submit" variant="outline" className="h-11 md:h-9">
              <Search aria-hidden />
              Find
            </Button>
          </div>
        </form>
        {!q ? null : !found || found.length === 0 ? (
          <EmptyState title={`Nobody found for “${q}”`} scene="search">
            Try part of their name.
          </EmptyState>
        ) : (
          <ul
            className="divide-border max-w-xl divide-y"
            aria-label="Colleagues found"
          >
            {found.map((p) => (
              <li key={p.person_ref} className="flex flex-col py-1">
                <Link
                  href={`/feedback/new?about=${encodeURIComponent(p.person_ref)}`}
                  className={LINK}
                  dir="auto"
                >
                  {p.display_name}
                </Link>
                {p.unit_name ? (
                  <span className="text-muted-foreground text-xs">
                    {p.unit_name}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }

  const { data: options } = await api.GET("/api/v1/perf/feedback/options", {
    params: { query: { about } },
  });
  if (!options) {
    return (
      <EmptyState title="This person could not be found">
        Go back and choose someone in the organisation.
      </EmptyState>
    );
  }
  const asked = first(params.kind) as FeedbackKind;
  const kind = options.kinds.includes(asked) ? asked : options.kinds[0];
  const self = about === session.me.person_ref;
  // Where what was given can be seen: the giver always sees it (A-31).
  const returnTo = "/feedback?tab=given&done=sent";

  return (
    <>
      <BackLink href="/feedback" label="Feedback" />
      <PageHeader
        title={
          self
            ? "Your self-reflection"
            : `Feedback for ${options.about.display_name}`
        }
        description={
          kind ? KIND_LABELS[kind] : "Feedback you can give this person"
        }
      />
      {!kind ? (
        <EmptyState title="Nothing to give just now" scene="check">
          {options.answered_round
            ? "You have already given upward feedback this round."
            : "You cannot give feedback to this person at the moment."}
        </EmptyState>
      ) : (
        <GiveForm
          options={options}
          kind={kind}
          kpiId={first(params.kpi)}
          requestId={first(params.request)}
          returnTo={returnTo}
          initialText={first(params.text).slice(0, 2000)}
        />
      )}
    </>
  );
}
