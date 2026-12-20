"use client";

/**
 * Admin Console → Alumni activity: a filterable log of everything done in the
 * Alumni app (JazzWorld Connect) — admin actions plus a mirror of the
 * notifications sent to members. Data: GET /alumni/activity (admin only), via
 * alumniApi.activity({limit}). Mirrors the look of the Login history tab: a
 * single Card with a bordered header, a shadcn Table, and lightweight filters.
 *
 * It also houses the entry point to the standalone Alumni admin console
 * (/alumni-admin), so a super-admin can reach it from here.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  Bell,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";
import { alumniApi, type AlumniActivityRow } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { SelectFilter, TablePager, usePagination } from "@/components/shared/table-pager";
import { cn } from "@/lib/utils";

type BadgeVariant = React.ComponentProps<typeof Badge>["variant"];

function fmtTime(ts?: string): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleString();
}

/** Same role→badge mapping the Login history tab uses, kept local so this tab
 *  stands on its own. */
function roleVariant(role?: string | null): BadgeVariant {
  const r = String(role || "").toLowerCase();
  if (r === "admin" || r === "super_admin") return "danger";
  if (r === "hr") return "default";
  if (r === "manager") return "secondary";
  return "muted";
}

/** Human label for a meta.area code (alumni_admin, alumni_notification, …). */
function areaLabel(area?: string): string {
  const a = String(area || "").trim();
  if (!a) return "—";
  return a
    .replace(/^alumni_/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function areaVariant(area?: string): BadgeVariant {
  switch (String(area || "")) {
    case "alumni_notification":
      return "secondary";
    case "alumni_hr":
      return "default";
    case "alumni_admin":
      return "muted";
    default:
      return "outline";
  }
}

export function AlumniActivityTab() {
  const [area, setArea] = React.useState("");
  const [q, setQ] = React.useState("");

  const query = useQuery({
    queryKey: ["alumni-activity"],
    // Every entry; the table pages through them 25 at a time.
    queryFn: () => alumniApi.activity(5000),
    refetchInterval: 30_000,
  });

  const all: AlumniActivityRow[] = React.useMemo(
    () => (Array.isArray(query.data?.activity) ? query.data!.activity : []),
    [query.data],
  );

  // Distinct meta.area values actually present, for the Area filter.
  const areas = React.useMemo(() => {
    const set = new Set<string>();
    for (const r of all) if (r.meta?.area) set.add(String(r.meta.area));
    return Array.from(set).sort();
  }, [all]);

  const needle = q.trim().toLowerCase();
  const rows = React.useMemo(
    () =>
      all.filter((r) => {
        if (area && String(r.meta?.area || "") !== area) return false;
        if (!needle) return true;
        return `${r.action || ""} ${r.message || ""}`.toLowerCase().includes(needle);
      }),
    [all, area, needle],
  );

  const pg = usePagination(rows, 25);

  return (
    <div className="space-y-6">
      {/* House the standalone Alumni admin console. */}
      <Card className="overflow-hidden">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Users className="h-5 w-5" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-semibold text-foreground">Alumni admin console</p>
              <p className="text-xs text-muted-foreground">
                Manage JazzWorld Connect — events, news, spotlights, benefits, communities,
                member messages and admins.
              </p>
            </div>
          </div>
          <Button asChild className="shrink-0">
            <Link href="/alumni-admin">
              Open Alumni admin <ArrowUpRight className="h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      {/* Activity log — mirrors the Login history card. */}
      <Card className="overflow-hidden">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b border-hairline bg-surface-1/60 px-4 py-3">
          <div className="min-w-0 space-y-0.5">
            <CardTitle className="truncate text-sm">Alumni activity</CardTitle>
            <CardDescription className="text-xs">
              Admin actions in JazzWorld Connect, plus a mirror of the notifications sent to members.
            </CardDescription>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="relative min-w-[13rem]">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search action or detail"
                className="h-8 pl-8"
                aria-label="Search alumni activity"
              />
            </div>
            {areas.length > 0 && (
              <SelectFilter
                label="Area"
                value={area}
                onChange={setArea}
                options={areas.map((a) => ({ value: a, label: areaLabel(a) }))}
              />
            )}
            <Button
              size="icon-sm"
              variant="outline"
              onClick={() => query.refetch()}
              disabled={query.isFetching}
              aria-label="Refresh"
              title="Refresh"
            >
              <RefreshCw className={cn("h-4 w-4", query.isFetching && "motion-safe:animate-spin")} />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {query.isLoading ? (
            <div className="space-y-2.5 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={Activity}
              title={all.length ? "No activity matches these filters" : "No alumni activity yet"}
              description={
                all.length
                  ? "Try clearing the search or the area filter."
                  : "Admin actions and member notifications from JazzWorld Connect will appear here as they happen."
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 font-medium">Time</th>
                      <th className="px-4 py-2.5 font-medium">Actor</th>
                      <th className="px-4 py-2.5 font-medium">Action</th>
                      <th className="px-4 py-2.5 font-medium">Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pg.pageItems.map((r, i) => {
                      const isNotification = String(r.meta?.area || "") === "alumni_notification";
                      return (
                        <tr
                          key={r.sk ?? `${r.at ?? ""}-${i}`}
                          className="border-b border-border/60 last:border-0 align-top"
                        >
                          <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                            {fmtTime(r.at)}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-col gap-1">
                              <span className="font-medium">
                                {r.actor_name || r.actor_email || (isNotification ? "System" : "—")}
                              </span>
                              <span className="flex flex-wrap items-center gap-1.5">
                                {r.actor_role && (
                                  <Badge variant={roleVariant(r.actor_role)}>
                                    {String(r.actor_role).toLowerCase()}
                                  </Badge>
                                )}
                                {r.meta?.area && (
                                  <Badge variant={areaVariant(r.meta.area)}>
                                    {areaLabel(r.meta.area)}
                                  </Badge>
                                )}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              {isNotification && <Bell className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />}
                              {r.action || "—"}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground">
                            <span className="block">{r.message || "—"}</span>
                            {isNotification && (r.meta?.recipient || r.meta?.ntype) && (
                              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                                {r.meta?.ntype && <Badge variant="outline">{r.meta.ntype}</Badge>}
                                {r.meta?.recipient && (
                                  <span className="text-muted-foreground">→ {r.meta.recipient}</span>
                                )}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="px-4 pb-3">
                <TablePager
                  page={pg.page}
                  totalPages={pg.totalPages}
                  total={pg.total}
                  from={pg.from}
                  to={pg.to}
                  onPage={pg.setPage}
                  unit="entries"
                />
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
