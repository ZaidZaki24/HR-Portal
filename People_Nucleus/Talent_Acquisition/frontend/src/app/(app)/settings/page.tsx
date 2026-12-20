"use client";

/**
 * Settings: the organisation's real settings (GET / PUT /tenant/settings).
 *
 * It used to be a preview full of invented values (a "northwind.com" support
 * email, 2FA / SSO switches, a billing plan, interview policies) that saved
 * nothing. Now it shows only what Nucleus actually stores and uses, and points
 * to where everything else is managed.
 */
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Building2, Settings as SettingsIcon } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/page-header";
import { SectionCard } from "@/components/shared/section-card";
import { LoadProblem } from "@/components/shared/load-problem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, getRole } from "@/lib/api";
import { isAdmin } from "@/config/nav";

type TenantSettings = {
  tenant_id?: string; name?: string; timezone?: string;
  retention_days?: number; interview_time_limit?: number;
};

const TIMEZONES = [
  { value: "Asia/Karachi", label: "Pakistan (PKT, UTC+5)" },
  { value: "UTC", label: "UTC" },
  { value: "Asia/Dubai", label: "Gulf (UTC+4)" },
  { value: "Europe/London", label: "London" },
];

export default function SettingsPage() {
  const qc = useQueryClient();
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => { setRole(getRole()); }, []);
  const q = useQuery({ queryKey: ["tenant-settings"], queryFn: () => api<TenantSettings>("/tenant/settings") });
  const [form, setForm] = React.useState<TenantSettings>({});
  React.useEffect(() => { if (q.data) setForm(q.data); }, [q.data]);
  const save = useMutation({
    mutationFn: () => api("/tenant/settings", {
      method: "PUT",
      body: {
        name: (form.name || "").trim(),
        timezone: form.timezone || "Asia/Karachi",
        retention_days: Math.max(30, Math.min(3650, Number(form.retention_days) || 365)),
        interview_time_limit: Math.max(300, Math.min(7200, Number(form.interview_time_limit) || 1800)),
      },
    }),
    onSuccess: () => { toast.success("Settings saved"); qc.invalidateQueries({ queryKey: ["tenant-settings"] }); },
    onError: (e: any) => toast.error(`Couldn't save: ${String(e?.message || e).replace(/^\d+:\s*/, "")}`),
  });
  const dirty = !!q.data && JSON.stringify({ ...q.data, ...form }) !== JSON.stringify(q.data);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Your organisation's settings in Nucleus."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Settings" }]}
        icon={<SettingsIcon className="h-5 w-5" />}
      />

      {q.isLoading ? <Skeleton className="h-64 w-full" /> : q.error ? (
        <LoadProblem error={q.error} what="settings" onRetry={() => q.refetch()} back={{ href: "/dashboard", label: "Back to the dashboard" }} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <SectionCard title="Organisation" className="lg:col-span-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="org-name">Organisation name</Label>
                <Input id="org-name" value={form.name || ""} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label>Time zone</Label>
                <Select value={form.timezone || "Asia/Karachi"} onValueChange={(v) => setForm((f) => ({ ...f, timezone: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{TIMEZONES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="retention">Keep candidate data for (days)</Label>
                <Input id="retention" type="number" min={30} max={3650} value={form.retention_days ?? 365}
                  onChange={(e) => setForm((f) => ({ ...f, retention_days: Number(e.target.value) }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="time-limit">AI interview time limit (minutes)</Label>
                <Input id="time-limit" type="number" min={5} max={120} value={Math.round((form.interview_time_limit ?? 1800) / 60)}
                  onChange={(e) => setForm((f) => ({ ...f, interview_time_limit: Number(e.target.value) * 60 }))} />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              {dirty && <Button variant="ghost" onClick={() => setForm(q.data || {})}>Undo changes</Button>}
              <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty || !(form.name || "").trim()}>Save changes</Button>
            </div>
          </SectionCard>

          <SectionCard title="Managed elsewhere">
            <ul className="space-y-2 text-sm">
              <Where href="/organization" label="People and roles" sub="Who uses Nucleus, by role and department" icon={Building2} />
              {isAdmin(role) && <Where href="/admin-console" label="Admin Console" sub="HR and Admin access, AI monitoring, Alex limits, the go-live reset" />}
              <Where href="/agents" label="Assistants" sub="Switch assistants on or off and change how often they run" />
              <Where href="/profile" label="Your profile" sub="Your account and how sign-in works" />
            </ul>
          </SectionCard>
        </div>
      )}
    </div>
  );
}

function Where({ href, label, sub, icon: Icon = ArrowRight }: { href: string; label: string; sub: string; icon?: any }) {
  return (
    <li>
      <Link href={href} className="flex items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:border-primary/40">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span><span className="font-medium">{label}</span><br /><span className="text-xs text-muted-foreground">{sub}</span></span>
      </Link>
    </li>
  );
}
