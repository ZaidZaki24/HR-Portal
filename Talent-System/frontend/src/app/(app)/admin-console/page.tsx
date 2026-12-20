"use client";

import * as React from "react";
import {
  ShieldCheck,
  History,
  KeyRound,
  UserPlus,
  Trash2,
  RefreshCw,
  Info,
  Cpu,
  Bot,
  Mic,
  DollarSign,
  Activity,
} from "lucide-react";
import { adminConsoleApi } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";

type BadgeVariant = React.ComponentProps<typeof Badge>["variant"];

type LoginEvent = {
  id: string;
  ts?: string;
  email?: string;
  role?: string;
  event?: string;
  method?: string;
  ip?: string;
  user_agent?: string;
  detail?: string;
};

type ManagedUser = {
  user_id: string;
  email?: string;
  role?: string;
  department?: string;
  status?: string;
};

// The api() client throws Error("403: {\"detail\":\"...\"}") / "409: ...".
// Pull the human-readable detail back out so the toast isn't a raw status line.
function extractDetail(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const body = msg.replace(/^\d{3}:\s*/, "");
  try {
    const parsed = JSON.parse(body);
    const d = parsed && typeof parsed === "object" ? (parsed as any).detail : undefined;
    if (d) return typeof d === "string" ? d : JSON.stringify(d);
  } catch {
    /* not JSON — fall through to the raw body */
  }
  return body || msg;
}

function fmtTime(ts?: string): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleString();
}

// ── AI monitoring types + formatters ────────────────────────────────────────
type UsageBucket = {
  caller?: string; user?: string; model?: string;
  calls: number; reused: number; failed?: number;
  input_tokens: number; cached_input_tokens: number; output_tokens: number;
  cost_usd: number; avg_ms?: number;
};
type UsageCall = {
  at?: string; user?: string; caller?: string; agent?: string; task?: string; model?: string;
  input_tokens: number; cached_input_tokens: number; output_tokens: number;
  cost_usd: number; duration_ms: number; reused: boolean; ok: boolean;
};
type UsageReport = {
  days: number;
  total: { calls: number; input_tokens: number; cached_input_tokens: number; output_tokens: number; reused: number; cost_usd: number };
  by_user: UsageBucket[]; by_caller: UsageBucket[]; by_model: UsageBucket[]; recent: UsageCall[];
};

const nf = new Intl.NumberFormat("en-US");
function fmtTokens(n?: number): string { return nf.format(Math.round(n || 0)); }
function fmtCost(n?: number): string {
  const v = n || 0;
  return v === 0 ? "$0" : v < 0.01 ? `$${v.toFixed(5)}` : `$${v.toFixed(2)}`;
}
/** Empty user = an autonomous agent made the call, not a person. */
function actorLabel(u?: string): string { return u && u.trim() ? u : "Autonomous agent"; }

const EVENT_META: Record<string, { variant: BadgeVariant; label: string }> = {
  login_ok: { variant: "success", label: "Login" },
  login_failed: { variant: "danger", label: "Login failed" },
  otp_sent: { variant: "muted", label: "OTP sent" },
  logout: { variant: "muted", label: "Logout" },
};

function eventMeta(ev?: string): { variant: BadgeVariant; label: string } {
  const key = String(ev || "").toLowerCase();
  return EVENT_META[key] || { variant: "muted", label: ev || "—" };
}

function roleVariant(role?: string): BadgeVariant {
  const r = String(role || "").toLowerCase();
  if (r === "admin") return "danger";
  if (r === "hr") return "default";
  if (r === "manager") return "secondary";
  return "muted";
}

const EVENT_FILTERS = [
  { value: "", label: "All" },
  { value: "login_ok", label: "Sign-ins" },
  { value: "login_failed", label: "Failures" },
] as const;

/** Lightweight inline skeleton — avoids pulling in a shared states component. */
function RowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2.5 p-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 animate-pulse rounded-md bg-muted/60" />
      ))}
    </div>
  );
}

export default function AdminConsolePage() {
  // ── Tab 1: login / audit history ──────────────────────────────────────────
  const [events, setEvents] = React.useState<LoginEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = React.useState(true);
  const [eventFilter, setEventFilter] = React.useState<string>("");

  const loadAudit = React.useCallback(async (filter: string) => {
    setLoadingEvents(true);
    try {
      const r: any = await adminConsoleApi.loginAudit({
        limit: 200,
        ...(filter ? { event: filter } : {}),
      });
      const list = Array.isArray(r?.events) ? r.events : Array.isArray(r) ? r : [];
      setEvents(list as LoginEvent[]);
    } catch (e) {
      toast.error(extractDetail(e));
      setEvents([]);
    } finally {
      setLoadingEvents(false);
    }
  }, []);

  React.useEffect(() => {
    loadAudit(eventFilter);
  }, [eventFilter, loadAudit]);

  // ── Tab 2: manage HR access ───────────────────────────────────────────────
  const [users, setUsers] = React.useState<ManagedUser[]>([]);
  const [loadingUsers, setLoadingUsers] = React.useState(true);
  const [newEmail, setNewEmail] = React.useState("");
  const [newRole, setNewRole] = React.useState("hr");
  const [granting, setGranting] = React.useState(false);
  const [revoking, setRevoking] = React.useState<string | null>(null);

  const loadUsers = React.useCallback(async () => {
    setLoadingUsers(true);
    try {
      const r: any = await adminConsoleApi.listUsers();
      const list = Array.isArray(r) ? r : r.users || r || [];
      setUsers((Array.isArray(list) ? list : []) as ManagedUser[]);
    } catch (e) {
      toast.error(extractDetail(e));
      setUsers([]);
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  React.useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  // Only the login-granting roles belong on this screen.
  const accessUsers = users.filter((u) => {
    const r = String(u.role || "").toLowerCase();
    return r === "hr" || r === "admin";
  });

  async function grant() {
    const email = newEmail.trim();
    if (!email) {
      toast.error("Enter a work email first.");
      return;
    }
    setGranting(true);
    try {
      await adminConsoleApi.addUser(email, newRole);
      toast.success(`Granted ${newRole.toUpperCase()} access to ${email}.`);
      setNewEmail("");
      await loadUsers();
    } catch (e) {
      toast.error(extractDetail(e));
    } finally {
      setGranting(false);
    }
  }

  async function revoke(u: ManagedUser) {
    setRevoking(u.user_id);
    try {
      await adminConsoleApi.disableUser(u.user_id);
      toast.success(`Revoked access for ${u.email || "user"}.`);
      await loadUsers();
    } catch (e) {
      toast.error(extractDetail(e));
    } finally {
      setRevoking(null);
    }
  }

  // ── Tab 3: AI monitoring (Alex + agents) ────────────────────────────────────
  const [usage, setUsage] = React.useState<UsageReport | null>(null);
  const [loadingUsage, setLoadingUsage] = React.useState(true);
  const [days, setDays] = React.useState("7");
  const [voiceOn, setVoiceOn] = React.useState<boolean | null>(null);
  const [savingVoice, setSavingVoice] = React.useState(false);

  const loadUsage = React.useCallback(async (d: string) => {
    setLoadingUsage(true);
    try {
      const r: any = await adminConsoleApi.aiUsage(Number(d) || 7);
      setUsage(r as UsageReport);
    } catch (e) {
      toast.error(extractDetail(e));
      setUsage(null);
    } finally {
      setLoadingUsage(false);
    }
  }, []);
  React.useEffect(() => {
    loadUsage(days);
  }, [days, loadUsage]);

  const loadVoice = React.useCallback(async () => {
    try {
      const r: any = await adminConsoleApi.aiSettings();
      setVoiceOn(Boolean(r?.alex_voice_enabled));
    } catch {
      setVoiceOn(null);
    }
  }, []);
  React.useEffect(() => {
    loadVoice();
  }, [loadVoice]);

  async function toggleVoice(next: boolean) {
    setSavingVoice(true);
    const prev = voiceOn;
    setVoiceOn(next);
    try {
      const r: any = await adminConsoleApi.setVoice(next);
      setVoiceOn(Boolean(r?.alex_voice_enabled));
      toast.success(next ? "Alex voice enabled." : "Alex voice disabled for everyone.");
    } catch (e) {
      setVoiceOn(prev);
      toast.error(extractDetail(e));
    } finally {
      setSavingVoice(false);
    }
  }

  const total = usage?.total;

  return (
    <div className="space-y-6">
      {/* Header — mirrors the Organization page's single-line header. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="flex items-center gap-2 truncate text-xl font-semibold tracking-tight text-foreground">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Admin Console
          </h1>
          <p className="text-sm text-muted-foreground">
            Review sign-in activity and control who can reach the HR and Admin consoles.
          </p>
        </div>
      </div>

      <Tabs defaultValue="login-history">
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="login-history">
            <History className="h-4 w-4" /> Login history
          </TabsTrigger>
          <TabsTrigger value="manage-access">
            <KeyRound className="h-4 w-4" /> Manage HR access
          </TabsTrigger>
          <TabsTrigger value="ai-monitoring">
            <Cpu className="h-4 w-4" /> AI monitoring
          </TabsTrigger>
        </TabsList>

        {/* ── Tab 1 ─────────────────────────────────────────────────────────── */}
        <TabsContent value="login-history">
          <Card className="overflow-hidden">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b border-hairline bg-surface-1/60 px-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <CardTitle className="truncate text-sm">Login history</CardTitle>
                <CardDescription className="text-xs">
                  Sign-ins, failures and one-time-code sends across every method.
                </CardDescription>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg border border-border p-0.5">
                  {EVENT_FILTERS.map((f) => (
                    <Button
                      key={f.value || "all"}
                      size="sm"
                      variant={eventFilter === f.value ? "default" : "ghost"}
                      className="h-7"
                      onClick={() => setEventFilter(f.value)}
                    >
                      {f.label}
                    </Button>
                  ))}
                </div>
                <Button
                  size="icon-sm"
                  variant="outline"
                  onClick={() => loadAudit(eventFilter)}
                  aria-label="Refresh"
                  title="Refresh"
                >
                  <RefreshCw className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Time</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="hidden sm:table-cell">Method</TableHead>
                    <TableHead>Event</TableHead>
                    <TableHead className="hidden md:table-cell">IP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {events.map((ev, i) => {
                    const meta = eventMeta(ev.event);
                    return (
                      <TableRow key={ev.id ?? i}>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                          {fmtTime(ev.ts)}
                        </TableCell>
                        <TableCell className="font-medium">{ev.email || "—"}</TableCell>
                        <TableCell>
                          <Badge variant={roleVariant(ev.role)}>
                            {ev.role ? String(ev.role).toLowerCase() : "—"}
                          </Badge>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          <Badge variant="muted">
                            {ev.method ? String(ev.method).toLowerCase() : "—"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </TableCell>
                        <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">
                          {ev.ip || "—"}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {loadingEvents && <RowsSkeleton rows={5} />}
              {!loadingEvents && events.length === 0 && (
                <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                  <History className="h-6 w-6 text-muted-foreground" />
                  <p className="text-sm font-medium">No sign-in activity yet</p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    {eventFilter
                      ? "No events match this filter."
                      : "Logins, failed attempts and one-time-code sends will appear here as they happen."}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Tab 2 ─────────────────────────────────────────────────────────── */}
        <TabsContent value="manage-access" className="space-y-6">
          <Card className="overflow-hidden">
            <CardHeader className="space-y-1.5 border-b border-hairline bg-surface-1/60 px-4 py-3">
              <CardTitle className="text-sm">Add HR access</CardTitle>
              <CardDescription className="text-xs">
                Grant a colleague the HR or Admin console.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!granting) grant();
                }}
                className="flex flex-col gap-3 sm:flex-row sm:items-end"
              >
                <div className="flex-1 space-y-1">
                  <Label htmlFor="hr-email">Work email</Label>
                  <Input
                    id="hr-email"
                    type="email"
                    placeholder="name@company.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="hr-role">Role</Label>
                  <Select value={newRole} onValueChange={setNewRole}>
                    <SelectTrigger id="hr-role" className="w-full sm:w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="hr">HR</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" loading={granting} className="sm:w-auto">
                  <UserPlus className="h-4 w-4" /> Grant access
                </Button>
              </form>
              <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                People added here can sign in via the HR (or Admin) tab using their work
                email and a one-time code (OTP) sent to that mailbox.
              </p>
            </CardContent>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 border-b border-hairline bg-surface-1/60 px-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <CardTitle className="truncate text-sm">HR &amp; Admin users</CardTitle>
                <CardDescription className="text-xs">
                  Everyone who can currently sign in to a privileged console.
                </CardDescription>
              </div>
              <Button
                size="icon-sm"
                variant="outline"
                onClick={() => loadUsers()}
                aria-label="Refresh"
                title="Refresh"
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accessUsers.map((u, i) => {
                    const disabled = String(u.status || "").toLowerCase() === "disabled";
                    return (
                      <TableRow key={u.user_id ?? u.email ?? i}>
                        <TableCell className="font-medium">{u.email || "—"}</TableCell>
                        <TableCell>
                          <Badge variant={roleVariant(u.role)}>
                            {u.role ? String(u.role).toLowerCase() : "—"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={disabled ? "muted" : "success"}>
                            {u.status ? String(u.status).toLowerCase() : "active"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={disabled}
                            loading={revoking === u.user_id}
                            onClick={() => revoke(u)}
                          >
                            <Trash2 className="h-4 w-4" /> Revoke
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {loadingUsers && <RowsSkeleton rows={3} />}
              {!loadingUsers && accessUsers.length === 0 && (
                <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                  <KeyRound className="h-6 w-6 text-muted-foreground" />
                  <p className="text-sm font-medium">No HR or Admin users yet</p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    Use the form above to grant someone access to a privileged console.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── Tab 3: AI monitoring ──────────────────────────────────────────── */}
        <TabsContent value="ai-monitoring" className="space-y-6">
          {/* Controls + voice switch */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Label htmlFor="ai-days" className="text-xs text-muted-foreground">Window</Label>
              <Select value={days} onValueChange={setDays}>
                <SelectTrigger id="ai-days" className="h-8 w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Last 24 h</SelectItem>
                  <SelectItem value="7">Last 7 days</SelectItem>
                  <SelectItem value="30">Last 30 days</SelectItem>
                  <SelectItem value="90">Last 90 days</SelectItem>
                </SelectContent>
              </Select>
              <Button size="icon-sm" variant="outline" onClick={() => loadUsage(days)} aria-label="Refresh" title="Refresh">
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-1/60 px-3 py-2">
              <Mic className="h-4 w-4 text-primary" />
              <div className="leading-tight">
                <p className="text-sm font-medium">Alex voice</p>
                <p className="text-xs text-muted-foreground">
                  {voiceOn === null ? "…" : voiceOn ? "On for everyone" : "Disabled for everyone"}
                </p>
              </div>
              <Switch
                checked={!!voiceOn}
                disabled={voiceOn === null || savingVoice}
                onCheckedChange={toggleVoice}
                aria-label="Toggle Alex voice"
              />
            </div>
          </div>

          {/* Totals */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { icon: Activity, label: "AI calls", value: fmtTokens(total?.calls) },
              { icon: Cpu, label: "Input tokens", value: fmtTokens(total?.input_tokens) },
              { icon: Cpu, label: "Output tokens", value: fmtTokens(total?.output_tokens) },
              { icon: DollarSign, label: "Est. cost", value: fmtCost(total?.cost_usd) },
            ].map((s) => (
              <Card key={s.label}>
                <CardContent className="flex items-center gap-3 p-4">
                  <s.icon className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="truncate text-xs text-muted-foreground">{s.label}</p>
                    <p className="truncate text-lg font-semibold tabular-nums">{s.value}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Usage by user */}
          <Card className="overflow-hidden">
            <CardHeader className="space-y-0.5 border-b border-hairline bg-surface-1/60 px-4 py-3">
              <CardTitle className="text-sm">Usage by user</CardTitle>
              <CardDescription className="text-xs">
                Who used AI (Alex) and how many tokens. Autonomous agents aren&apos;t a person.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>User</TableHead>
                    <TableHead className="text-right">Calls</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Input</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Output</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(usage?.by_user || []).map((b, i) => (
                    <TableRow key={(b.user || "sys") + i}>
                      <TableCell className="font-medium">{actorLabel(b.user)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtTokens(b.calls)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">{fmtTokens(b.input_tokens)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">{fmtTokens(b.output_tokens)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtCost(b.cost_usd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {loadingUsage && <RowsSkeleton rows={4} />}
              {!loadingUsage && !(usage?.by_user || []).length && (
                <div className="px-4 py-10 text-center text-xs text-muted-foreground">No AI usage in this window yet.</div>
              )}
            </CardContent>
          </Card>

          {/* Usage by AI system / agent */}
          <Card className="overflow-hidden">
            <CardHeader className="space-y-0.5 border-b border-hairline bg-surface-1/60 px-4 py-3">
              <CardTitle className="flex items-center gap-2 text-sm"><Bot className="h-4 w-4" /> Usage by AI system / agent</CardTitle>
              <CardDescription className="text-xs">
                Which AI systems and agents are running, and their token spend.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>AI system / agent</TableHead>
                    <TableHead className="text-right">Calls</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Input</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Output</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(usage?.by_caller || []).map((b, i) => (
                    <TableRow key={(b.caller || "?") + i}>
                      <TableCell className="font-mono text-xs">{b.caller || "unknown"}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtTokens(b.calls)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">{fmtTokens(b.input_tokens)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums text-muted-foreground sm:table-cell">{fmtTokens(b.output_tokens)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtCost(b.cost_usd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {loadingUsage && <RowsSkeleton rows={4} />}
              {!loadingUsage && !(usage?.by_caller || []).length && (
                <div className="px-4 py-10 text-center text-xs text-muted-foreground">No AI usage in this window yet.</div>
              )}
            </CardContent>
          </Card>

          {/* Recent AI calls — each task, each token */}
          <Card className="overflow-hidden">
            <CardHeader className="space-y-0.5 border-b border-hairline bg-surface-1/60 px-4 py-3">
              <CardTitle className="text-sm">Recent AI calls</CardTitle>
              <CardDescription className="text-xs">Every AI task — newest first (latest 200).</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Time</TableHead>
                    <TableHead>User</TableHead>
                    <TableHead>Agent</TableHead>
                    <TableHead className="hidden md:table-cell">Task</TableHead>
                    <TableHead className="hidden lg:table-cell">Model</TableHead>
                    <TableHead className="text-right">In</TableHead>
                    <TableHead className="text-right">Out</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Cost</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(usage?.recent || []).map((c, i) => (
                    <TableRow key={(c.at || "") + i}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtTime(c.at)}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{actorLabel(c.user)}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{c.agent || "—"}</TableCell>
                      <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground md:table-cell">{c.task || "—"}</TableCell>
                      <TableCell className="hidden whitespace-nowrap font-mono text-xs text-muted-foreground lg:table-cell">{c.model || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{fmtTokens(c.input_tokens)}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{fmtTokens(c.output_tokens)}</TableCell>
                      <TableCell className="hidden text-right tabular-nums text-xs sm:table-cell">{fmtCost(c.cost_usd)}</TableCell>
                      <TableCell>
                        <Badge variant={c.reused ? "muted" : c.ok ? "success" : "danger"}>
                          {c.reused ? "cached" : c.ok ? "ok" : "failed"}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {loadingUsage && <RowsSkeleton rows={6} />}
              {!loadingUsage && !(usage?.recent || []).length && (
                <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
                  <Cpu className="h-6 w-6 text-muted-foreground" />
                  <p className="text-sm font-medium">No AI activity yet</p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    Alex queries and agent runs will appear here with their tokens and cost.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
