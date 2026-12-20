"use client";

import * as React from "react";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  Building2,
  Users as UsersIcon,
  ShieldCheck,
  Network,
  ScrollText,
  Users,
  Globe,
  Palette,
  Plug,
  Plus,
  Check,
  KeyRound,
  Webhook,
  Copy,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Empty, RowsSkeleton } from "@/components/premium/states";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { SectionCard } from "@/components/shared/section-card";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
/* Users come from /tenant/users. The invented five-person recruiter roster made
   the org look staffed when the tenant has no user records at all. */
import { Logo } from "@/components/layout/logo";
import { cn } from "@/lib/utils";

// What each role can open: the same rules the side menu and the server use
// (config/nav.ts, talent_acquisition/scope.py). Counts come from real users.
const ROLE_ACCESS: Record<string, { label: string; access: string }> = {
  admin: { label: "Admin", access: "Everything, including the Admin Console (access, AI monitoring, Alex limits, the go-live reset)." },
  super_admin: { label: "Admin", access: "Everything, including the Admin Console." },
  hr: { label: "HR / HRBP", access: "All hiring and employee-lifecycle pages, for every requisition." },
  recruiter: { label: "Recruiter", access: "All hiring pages, for every requisition." },
  tenant_admin: { label: "HR / TA", access: "All hiring pages, for every requisition." },
  line_manager: { label: "Line manager", access: "Their own requisitions, pipeline, logs, interviews and Culture Quotient, plus the marketplace." },
  hiring_manager: { label: "Line manager", access: "Their own requisitions, pipeline and interviews." },
  hod: { label: "HOD", access: "Their department's requisitions, pipeline, logs and interviews, plus the marketplace." },
  coordinator: { label: "Coordinator", access: "Scheduling and interview coordination." },
  viewer: { label: "Viewer", access: "Read-only." },
};

/**
 * Audit rows come from /admin/platform/audit.
 *
 * These were four invented entries — including a fabricated "exported candidate
 * data" event against a job code that does not exist. An audit log is the one
 * surface in the product that must never show anything that did not happen: it
 * is what a compliance reviewer reads. An empty log is the correct answer when
 * nothing has been logged.
 */
type AuditRow = {
  actor?: string; action?: string; target?: string;
  at?: string; ts?: string; ip?: string;
};

function OrgInner() {
  const audit = useQuery({
    queryKey: ["platform-audit"],
    queryFn: () => api<AuditRow[]>("/admin/platform/audit"),
    retry: false,
  });
  const auditRows: AuditRow[] = Array.isArray(audit.data) ? audit.data : [];

  const team = useQuery({
    queryKey: ["tenant-users"],
    queryFn: () => api<any[]>("/tenant/users"),
    retry: false,
  });
  const teamRows: any[] = Array.isArray(team.data) ? team.data : [];

  // Users table: quick filters narrow the list, then it paginates 10/page.
  const [uRole, setURole] = React.useState("");
  const [uDept, setUDept] = React.useState("");
  const [uStatus, setUStatus] = React.useState("");
  const userRows = teamRows.filter(
    (r: any) =>
      (!uRole || String(r.role || "") === uRole) &&
      (!uDept || String(r.department || "") === uDept) &&
      (!uStatus || String(r.status || "") === uStatus),
  );
  const uniqUser = (key: string) =>
    Array.from(new Set(teamRows.map((r: any) => String(r[key] || "")).filter(Boolean))).sort();
  const roleOpts = uniqUser("role");
  const deptOpts = uniqUser("department");
  const statusOpts = uniqUser("status").map((s) => ({ value: s, label: s.toLowerCase() }));
  const userPg = usePagination(userRows, 10);

  // Audit log: filter by actor, then paginate 10/page.
  const [aActor, setAActor] = React.useState("");
  const filteredAudit = auditRows.filter((a) => !aActor || String(a.actor || "") === aActor);
  const actorOpts = Array.from(
    new Set(auditRows.map((a) => String(a.actor || "")).filter(Boolean)),
  ).sort();
  const auditPg = usePagination(filteredAudit, 10);

  const params = useSearchParams();
  const asked = params.get("tab") ?? "users";
  const initial = ["users", "roles", "departments", "audit"].includes(asked) ? asked : "users";
  // Roles and departments counted from the real users (these were invented).
  const roleCounts = Object.entries(teamRows.reduce((m: Record<string, number>, r: any) => {
    const k = String(r.role || "").toLowerCase() || "viewer"; m[k] = (m[k] || 0) + 1; return m; }, {}))
    .sort((a, b) => b[1] - a[1]);
  const deptCounts = Object.entries(teamRows.reduce((m: Record<string, number>, r: any) => {
    const k = String(r.department || "").trim(); if (k) m[k] = (m[k] || 0) + 1; return m; }, {}))
    .sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organization"
        description="Who uses Nucleus, by role and department, and the record of administrative actions."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Organization" }]}
        icon={<Building2 className="h-5 w-5" />}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Users" value={teamRows.length} icon={UsersIcon} hint="with HR or Admin access" />
        <StatCard label="Roles in use" value={roleCounts.length} icon={ShieldCheck} />
        <StatCard label="Departments" value={deptCounts.length} icon={Network} />
        <StatCard label="Audit entries" value={auditRows.length} icon={ScrollText} hint="administrative actions" />
      </div>

      <Tabs defaultValue={initial}>
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="users"><UsersIcon className="h-4 w-4" /> Users</TabsTrigger>
          <TabsTrigger value="roles"><ShieldCheck className="h-4 w-4" /> Roles</TabsTrigger>
          <TabsTrigger value="departments"><Network className="h-4 w-4" /> Departments</TabsTrigger>
          <TabsTrigger value="audit"><ScrollText className="h-4 w-4" /> Audit</TabsTrigger>
        </TabsList>

        {/* Users */}
        <TabsContent value="users">
          <SectionCard title="Users" description="People given HR or Admin access. Admins add or remove them in Admin Console → Manage HR access." noPadding>
            {teamRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-hairline p-4">
                <SelectFilter label="Role" value={uRole} onChange={setURole} options={roleOpts} />
                <SelectFilter label="Department" value={uDept} onChange={setUDept} options={deptOpts} />
                <SelectFilter label="Status" value={uStatus} onChange={setUStatus} options={statusOpts} />
              </div>
            )}
            <Table>
              <TableHeader><TableRow className="hover:bg-transparent"><TableHead>User</TableHead><TableHead>Role</TableHead><TableHead className="hidden sm:table-cell">Department</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
              <TableBody>
                {userPg.pageItems.map((r: any, i: number) => (
                  <TableRow key={r.user_id ?? r.email ?? i}>
                    <TableCell><UserCell name={r.name || r.email || "Unnamed"} subtitle={r.email || ""} /></TableCell>
                    <TableCell><Badge variant="muted">{r.role || "—"}</Badge></TableCell>
                    <TableCell className="hidden text-sm text-muted-foreground sm:table-cell">
                      {r.department || "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={r.status === "DISABLED" ? "muted" : "success"}>
                        {r.status ? String(r.status).toLowerCase() : "active"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {team.isLoading && <div className="p-4"><RowsSkeleton rows={3} /></div>}
            {!team.isLoading && teamRows.length === 0 && (
              <div className="p-4">
                <Empty
                  icon={Users}
                  title="No users yet"
                  hint="Admins give people HR or Admin access in Admin Console → Manage HR access."
                />
              </div>
            )}
            {!team.isLoading && teamRows.length > 0 && userRows.length === 0 && (
              <div className="p-4"><Empty icon={Users} title="No users match these filters" /></div>
            )}
            {userRows.length > 0 && (
              <div className="px-4 pb-4">
                <TablePager page={userPg.page} totalPages={userPg.totalPages} total={userPg.total} from={userPg.from} to={userPg.to} onPage={userPg.setPage} unit="users" />
              </div>
            )}
          </SectionCard>
        </TabsContent>

        {/* Roles */}
        <TabsContent value="roles" className="space-y-6">
          {roleCounts.length === 0 ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">No users yet, so no roles are in use.</Card>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {roleCounts.map(([role, n]) => (
                <Card key={role} className="p-5">
                  <div className="flex items-center justify-between">
                    <Badge variant="muted">{ROLE_ACCESS[role]?.label || role}</Badge>
                    <span className="tabular text-sm font-semibold">{n} {n === 1 ? "user" : "users"}</span>
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">{ROLE_ACCESS[role]?.access || "Access as set for this role."}</p>
                </Card>
              ))}
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            Line managers, HODs and employees don&apos;t need to be added: they sign in with their work email, and their role comes from the company directory.
          </p>
        </TabsContent>

        {/* Departments */}
        <TabsContent value="departments">
          <SectionCard title="Departments" description="From the users' records">
            {deptCounts.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No departments recorded on users yet.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {deptCounts.map(([d, n]) => (
                  <div key={d} className="flex items-center gap-3 rounded-lg border border-border p-4">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Network className="h-4 w-4" /></div>
                    <div><p className="text-sm font-medium">{d}</p><p className="text-xs text-muted-foreground">{n} {n === 1 ? "member" : "members"}</p></div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>

        {/* Audit */}
        <TabsContent value="audit">
          <SectionCard title="Audit Logs" description="Immutable record of administrative actions" noPadding>
            {auditRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-hairline p-4">
                <SelectFilter label="Actor" value={aActor} onChange={setAActor} options={actorOpts} />
              </div>
            )}
            <Table>
              <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Actor</TableHead><TableHead>Action</TableHead><TableHead className="hidden md:table-cell">IP</TableHead><TableHead className="text-right">Time</TableHead></TableRow></TableHeader>
              <TableBody>
                {auditPg.pageItems.map((a, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">{a.actor || "System"}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {a.action}{" "}
                      {a.target && <span className="font-medium text-foreground">{a.target}</span>}
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">
                      {a.ip || "—"}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      {(a.at || a.ts) ? new Date(a.at || a.ts!).toLocaleString() : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {audit.isLoading && <div className="p-4"><RowsSkeleton rows={4} /></div>}
            {!audit.isLoading && auditRows.length === 0 && (
              <div className="p-4">
                <Empty
                  icon={ScrollText}
                  title="No administrative actions logged"
                  hint="Permission changes, user invites and key rotations will appear here as they happen."
                />
              </div>
            )}
            {!audit.isLoading && auditRows.length > 0 && filteredAudit.length === 0 && (
              <div className="p-4"><Empty icon={ScrollText} title="No audit entries match this actor" /></div>
            )}
            {filteredAudit.length > 0 && (
              <div className="px-4 pb-4">
                <TablePager page={auditPg.page} totalPages={auditPg.totalPages} total={auditPg.total} from={auditPg.from} to={auditPg.to} onPage={auditPg.setPage} unit="entries" />
              </div>
            )}
          </SectionCard>
        </TabsContent>

      </Tabs>
    </div>
  );
}

export default function OrganizationPage() {
  return <Suspense fallback={<div className="p-10 text-center text-sm text-muted-foreground">Loading…</div>}><OrgInner /></Suspense>;
}
