import { Search } from "lucide-react";

import { EmptyState, NoAccess, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/server";
import { getSession } from "@/lib/session";

import { BackLink } from "../../../kpis/back-link";
import { RequestForm } from "./request-form";

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/**
 * Ask for break-glass access (R-08): find the person, then say until when
 * and why. The longest allowed is the CPO's setting, shown here and checked
 * by the backend.
 */
export default async function NewBreakGlassPage(
  props: PageProps<"/oversight/break-glass/new">,
) {
  const session = await getSession();
  if (session.state !== "signed-in") return null;
  const q = first((await props.searchParams).q).trim();
  const api = await apiClient();
  const [{ data: list }, { data: found }, { data: settings }] =
    await Promise.all([
      api.GET("/api/v1/break-glass"),
      q
        ? api.GET("/api/v1/break-glass/candidates", {
            params: { query: { q } },
          })
        : Promise.resolve({ data: [] }),
      api.GET("/api/v1/settings"),
    ]);
  if (list && !list.can_request) return <NoAccess />;
  const longest = settings?.find((row) => row.key === "break_glass_max_days");

  return (
    <>
      <BackLink href="/oversight/break-glass" label="Break-glass access" />
      <PageHeader
        title="Request break-glass access"
        description="Read-only access to one person's goals, ratings or pay for an investigation. The CPO approves it; every view is logged, and the person is not told."
      />
      <form
        method="get"
        role="search"
        aria-label="Find the person"
        className="mb-8 flex max-w-xl flex-col gap-2"
      >
        <Label htmlFor="person-search">Find the person</Label>
        <div className="flex gap-2">
          <Input
            id="person-search"
            name="q"
            type="search"
            defaultValue={q}
            autoComplete="off"
            placeholder="Name or reference"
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
          Try part of their name, or their reference.
        </EmptyState>
      ) : (
        <RequestForm
          candidates={found}
          longest={longest ? longest.display : null}
        />
      )}
    </>
  );
}
