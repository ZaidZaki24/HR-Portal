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

const roles = [
  { name: "Super Admin", users: 2, perms: "Full access", tone: "danger" as const },
  { name: "Recruiter", users: 14, perms: "Jobs, candidates, interviews", tone: "default" as const },
  { name: "Hiring Manager", users: 22, perms: "Evaluation, comparison", tone: "secondary" as const },
  { name: "Proctor", users: 5, perms: "Integrity center", tone: "warning" as const },
  { name: "Viewer", users: 8, perms: "Read-only analytics", tone: "muted" as const },
];

const permissionMatrix = [
  ["Manage jobs", true, true, false, false],
  ["View candidates", true, true, true, false],
  ["Run evaluations", true, true, true, false],
  ["Review integrity", true, false, false, true],
  ["Manage users", true, false, false, false],
  ["Configure billing", true, false, false, false],
];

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

const integrations = [
  { name: "Workday", cat: "HRMS", connected: true }, { name: "SAP SuccessFactors", cat: "HRMS", connected: false },
  { name: "Greenhouse", cat: "ATS", connected: true }, { name: "Lever", cat: "ATS", connected: false },
  { name: "BambooHR", cat: "HRMS", connected: false }, { name: "Oracle HCM", cat: "HRMS", connected: false },
  { name: "Slack", cat: "Comms", connected: true }, { name: "Microsoft Teams", cat: "Comms", connected: true },
  { name: "Zoom", cat: "Scheduling", connected: true }, { name: "Google Meet", cat: "Scheduling", connected: false },
  { name: "Google Calendar", cat: "Scheduling", connected: true }, { name: "Outlook", cat: "Scheduling", connected: false },
];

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
  const initial = params.get("tab") ?? "users";
  const [brand, setBrand] = React.useState({ primary: "#880939", secondary: "#5A024E" });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organization"
        description="Manage your tenant — users, roles, branding, integrations and governance."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Organization" }]}
        icon={<Building2 className="h-5 w-5" />}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Users" value={51} icon={UsersIcon} hint="active seats" />
        <StatCard label="Roles" value={roles.length} icon={ShieldCheck} hint="configured" />
        <StatCard label="Departments" value={5} icon={Network} hint="active" />
        <StatCard label="Integrations" value={integrations.filter((i) => i.connected).length} icon={Plug} hint="connected" />
      </div>

      <Tabs defaultValue={initial}>
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="users"><UsersIcon className="h-4 w-4" /> Users</TabsTrigger>
          <TabsTrigger value="roles"><ShieldCheck className="h-4 w-4" /> Roles</TabsTrigger>
          <TabsTrigger value="departments"><Network className="h-4 w-4" /> Departments</TabsTrigger>
          <TabsTrigger value="audit"><ScrollText className="h-4 w-4" /> Audit</TabsTrigger>
          <TabsTrigger value="domains"><Globe className="h-4 w-4" /> Domains</TabsTrigger>
          <TabsTrigger value="branding"><Palette className="h-4 w-4" /> Branding</TabsTrigger>
          <TabsTrigger value="integrations"><Plug className="h-4 w-4" /> Integrations</TabsTrigger>
        </TabsList>

        {/* Users */}
        <TabsContent value="users">
          <SectionCard title="Users" actions={<Button size="sm"><Plus className="h-4 w-4" /> Invite user</Button>} noPadding>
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
                  hint="Invite recruiters and hiring managers to give them access to this workspace."
                  action={<Button size="sm" className="h-8"><Plus className="h-3.5 w-3.5" /> Invite user</Button>}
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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {roles.map((r) => (
              <Card key={r.name} className="p-5">
                <div className="flex items-center justify-between"><Badge variant={r.tone}>{r.name}</Badge><span className="tabular text-sm font-semibold">{r.users} users</span></div>
                <p className="mt-3 text-sm text-muted-foreground">{r.perms}</p>
                <Button variant="outline" size="sm" className="mt-4 w-full">Configure permissions</Button>
              </Card>
            ))}
          </div>
          <SectionCard title="Permission Matrix" noPadding>
            <Table>
              <TableHeader><TableRow className="hover:bg-transparent"><TableHead>Permission</TableHead><TableHead className="text-center">Admin</TableHead><TableHead className="text-center">Recruiter</TableHead><TableHead className="text-center">Manager</TableHead><TableHead className="text-center">Proctor</TableHead></TableRow></TableHeader>
              <TableBody>
                {permissionMatrix.map((row) => (
                  <TableRow key={row[0] as string}>
                    <TableCell className="font-medium">{row[0]}</TableCell>
                    {row.slice(1).map((v, i) => <TableCell key={i} className="text-center"><Checkbox checked={v as boolean} className="mx-auto" /></TableCell>)}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </SectionCard>
        </TabsContent>

        {/* Departments */}
        <TabsContent value="departments">
          <SectionCard title="Departments" actions={<Button size="sm"><Plus className="h-4 w-4" /> Add department</Button>}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {["Engineering", "Data", "Design", "Security", "People"].map((d) => (
                <div key={d} className="flex items-center gap-3 rounded-lg border border-border p-4">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Network className="h-4 w-4" /></div>
                  <div><p className="text-sm font-medium">{d}</p><p className="text-xs text-muted-foreground">{[24, 12, 8, 5, 9]["Engineering Data Design Security People".split(" ").indexOf(d)]} members</p></div>
                </div>
              ))}
            </div>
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

        {/* Domains */}
        <TabsContent value="domains" className="space-y-6">
          <SectionCard title="Verified Domains" actions={<Button size="sm"><Plus className="h-4 w-4" /> Add domain</Button>}>
            <div className="space-y-2">
              {[["northwind.com", true], ["northwind-global.com", true], ["nw-careers.com", false]].map(([d, v]) => (
                <div key={d as string} className="flex items-center justify-between rounded-lg border border-border p-3">
                  <span className="flex items-center gap-2 text-sm font-medium"><Globe className="h-4 w-4 text-muted-foreground" />{d}</span>
                  {v ? <Badge variant="success"><Check className="h-3 w-3" /> Verified</Badge> : <Badge variant="warning">Pending DNS</Badge>}
                </div>
              ))}
            </div>
          </SectionCard>
          <SectionCard title="SSO Configuration">
            <div className="flex items-center justify-between"><div><p className="text-sm font-medium">SAML 2.0 Single Sign-On</p><p className="text-xs text-muted-foreground">Enforce SSO for all members</p></div><Switch defaultChecked /></div>
          </SectionCard>
        </TabsContent>

        {/* Branding / White-label */}
        <TabsContent value="branding">
          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="Theme Builder" description="White-label your candidate & recruiter experience">
              <div className="space-y-4">
                <div><Label>Organization name</Label><Input className="mt-1" defaultValue="JazzWorld" /></div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Primary color</Label><div className="mt-1 flex gap-2"><input type="color" value={brand.primary} onChange={(e) => setBrand({ ...brand, primary: e.target.value })} className="h-9 w-12 rounded-lg border border-border" /><Input value={brand.primary} onChange={(e) => setBrand({ ...brand, primary: e.target.value })} /></div></div>
                  <div><Label>Secondary color</Label><div className="mt-1 flex gap-2"><input type="color" value={brand.secondary} onChange={(e) => setBrand({ ...brand, secondary: e.target.value })} className="h-9 w-12 rounded-lg border border-border" /><Input value={brand.secondary} onChange={(e) => setBrand({ ...brand, secondary: e.target.value })} /></div></div>
                </div>
                <div><Label>Logo</Label><div className="mt-1 flex items-center gap-3 rounded-lg border border-dashed border-border p-4"><Logo /><Button variant="outline" size="sm" className="ml-auto">Upload</Button></div></div>
                <div className="flex items-center justify-between"><span className="text-sm">Branded emails & reports</span><Switch defaultChecked /></div>
                <div className="flex items-center justify-between"><span className="text-sm">Branded certificates</span><Switch defaultChecked /></div>
              </div>
            </SectionCard>
            <SectionCard title="Live Preview">
              <div className="overflow-hidden rounded-xl border border-border">
                <div className="flex items-center gap-2 p-4 text-white" style={{ background: `linear-gradient(135deg, ${brand.primary}, ${brand.secondary})` }}>
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/20"><Building2 className="h-4 w-4" /></div>
                  <span className="font-semibold">JazzWorld</span>
                </div>
                <div className="space-y-3 p-5">
                  <p className="text-sm font-medium">Your interview invitation</p>
                  <p className="text-xs text-muted-foreground">You've been invited to an AI Avatar interview for Senior Backend Engineer.</p>
                  <button className="rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: brand.primary }}>Start interview</button>
                </div>
              </div>
            </SectionCard>
          </div>
        </TabsContent>

        {/* Integrations */}
        <TabsContent value="integrations" className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {integrations.map((it) => (
              <Card key={it.name} className="flex items-center gap-3 p-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-sm font-bold">{it.name[0]}</div>
                <div className="flex-1"><p className="text-sm font-medium">{it.name}</p><p className="text-xs text-muted-foreground">{it.cat}</p></div>
                {it.connected ? <Badge variant="success"><Check className="h-3 w-3" /> Connected</Badge> : <Button size="sm" variant="outline">Connect</Button>}
              </Card>
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="API Keys" actions={<Button size="sm"><Plus className="h-4 w-4" /> New key</Button>}>
              <div className="space-y-2">
                {[["prod-key-01", "sk_live_••••4f2a"], ["staging-key", "sk_test_••••9c1d"]].map(([n, k]) => (
                  <div key={n} className="flex items-center gap-3 rounded-lg border border-border p-3">
                    <KeyRound className="h-4 w-4 text-muted-foreground" />
                    <div className="flex-1"><p className="text-sm font-medium">{n}</p><p className="font-mono text-xs text-muted-foreground">{k}</p></div>
                    <Button variant="ghost" size="icon-sm"><Copy className="h-4 w-4" /></Button>
                  </div>
                ))}
              </div>
            </SectionCard>
            <SectionCard title="Webhooks" actions={<Button size="sm"><Plus className="h-4 w-4" /> Add endpoint</Button>}>
              <div className="space-y-2">
                {[["interview.completed", "https://api.northwind.com/hooks/moxiv"], ["offer.accepted", "https://hr.northwind.com/onboard"]].map(([e, u]) => (
                  <div key={e} className="flex items-center gap-3 rounded-lg border border-border p-3">
                    <Webhook className="h-4 w-4 text-muted-foreground" />
                    <div className="min-w-0 flex-1"><p className="text-sm font-medium">{e}</p><p className="truncate font-mono text-xs text-muted-foreground">{u}</p></div>
                    <Badge variant="success">Active</Badge>
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function OrganizationPage() {
  return <Suspense fallback={<div className="p-10 text-center text-sm text-muted-foreground">Loading…</div>}><OrgInner /></Suspense>;
}
