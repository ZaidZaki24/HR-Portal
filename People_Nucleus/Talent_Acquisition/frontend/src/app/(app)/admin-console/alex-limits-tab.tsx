"use client";

/**
 * Admin Console → Alex usage & limits.
 *
 *   1. who used Alex, and how much: today against their daily allowance, and
 *      the chosen period's totals, tokens and cost
 *   2. the daily allowance for each role (questions and spoken replies)
 *   3. per-person controls: more, less, or Alex switched off for someone
 *
 * Allowances reset at midnight Pakistan time. Spoken replies are the costly
 * part, so they have their own, smaller allowance. Background assistants
 * never use anyone's allowance. Data: GET /admin/alex-usage, PUT
 * /admin/alex-limits (admin only; backend app/modules/copilot/quota.py).
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, MessageSquareText, Mic, Pencil, Plus, RefreshCw, Search, Users, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { alexLimitsApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SelectFilter } from "@/components/shared/table-pager";
import { cn } from "@/lib/utils";

type Lim = { text: number | null; voice: number | null };
type Person = {
  email: string; name: string; role: string; group: string; group_label: string;
  today: { text: number; voice: number }; period: { text: number; voice: number };
  limit: Lim; blocked: boolean; limit_source: "role" | "person";
  tokens: number; cost_usd: number | null; last_used: string | null; at_limit: boolean;
};
type Override = Lim & { blocked: boolean; note: string };
type Usage = {
  days: number; resets_at: string;
  settings: { roles: Record<string, Lim>; people: Record<string, Override> };
  groups: Record<string, string>;
  people: Person[];
  totals: { text: number; voice: number; people: number; at_limit: number };
};

const GROUP_ORDER = ["employee", "manager", "hr", "admin"];

export function AlexLimitsTab() {
  const [days, setDays] = React.useState(1);
  const q = useQuery({
    queryKey: ["alex-usage", days],
    queryFn: () => alexLimitsApi.usage(days) as Promise<Usage>,
    refetchInterval: 30_000,
  });
  const d = q.data;
  const resets = d ? new Date(d.resets_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-heading text-lg font-bold">Alex usage &amp; limits</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Everyone gets a daily allowance of questions to Alex, and a smaller one for spoken replies (the costly part).
            Allowances reset at midnight Pakistan time{resets ? ` (next reset ${resets})` : ""}. Background assistants never use anyone&apos;s allowance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label="Period">
            {[[1, "Today"], [7, "7 days"], [30, "30 days"]].map(([v, l]) => (
              <button key={v} onClick={() => setDays(v as number)} aria-pressed={days === v}
                className={cn("rounded-md px-3 py-1.5 text-sm", days === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                {l}
              </button>
            ))}
          </div>
          <Button size="icon-sm" variant="outline" aria-label="Refresh" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cn("h-4 w-4", q.isFetching && "motion-safe:animate-spin")} />
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-56 w-full" /><Skeleton className="h-72 w-full" /></div>
      ) : !d ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          The usage couldn&apos;t be loaded. <button className="font-medium text-primary hover:underline" onClick={() => q.refetch()}>Try again</button>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile icon={Users} label={days === 1 ? "People using Alex today" : `People using Alex, ${days} days`} value={d.totals.people} />
            <Tile icon={MessageSquareText} label="Questions asked" value={d.totals.text} />
            <Tile icon={Mic} label="Spoken replies" value={d.totals.voice} />
            <Tile icon={AlertTriangle} label="At their limit today" value={d.totals.at_limit} warn={d.totals.at_limit > 0} />
          </div>
          <RoleLimits d={d} />
          <People d={d} />
        </>
      )}
    </div>
  );
}

function Tile({ icon: Icon, label, value, warn }: { icon: any; label: string; value: number; warn?: boolean }) {
  return (
    <Card className="p-4">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className="h-3.5 w-3.5" aria-hidden /> {label}</p>
      <p className={cn("mt-1 font-heading text-2xl font-bold tabular-nums", warn && "text-[hsl(var(--warning))]")}>{value}</p>
    </Card>
  );
}

/* ── Daily allowance per role ─────────────────────────────────────────────── */
function RoleLimits({ d }: { d: Usage }) {
  const qc = useQueryClient();
  const [draft, setDraft] = React.useState<Record<string, Lim>>(d.settings.roles);
  React.useEffect(() => { setDraft(d.settings.roles); }, [d.settings.roles]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(d.settings.roles);
  const save = useMutation({
    mutationFn: () => alexLimitsApi.save({ roles: draft }),
    onSuccess: () => { toast.success("Daily allowances saved"); qc.invalidateQueries({ queryKey: ["alex-usage"] }); },
    onError: (e: any) => toast.error(`Couldn't save: ${String(e?.message || e).replace(/^\d+:\s*/, "")}`),
  });
  const set = (g: string, k: keyof Lim, v: number | null) => setDraft((s) => ({ ...s, [g]: { ...s[g], [k]: v } }));

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-heading text-base font-bold">Daily allowance by role</h3>
        <p className="text-sm text-muted-foreground">Applies to everyone in the role unless you set a person&apos;s own limit below.</p>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="pb-2 pr-3 font-medium">Role</th>
              <th className="pb-2 pr-3 font-medium">Questions per day</th>
              <th className="pb-2 font-medium">Spoken replies per day</th>
            </tr>
          </thead>
          <tbody>
            {GROUP_ORDER.map((g) => (
              <tr key={g} className="border-b border-border/60 last:border-0">
                <td className="py-3 pr-3 font-medium">{d.groups[g]}</td>
                <td className="py-3 pr-3"><LimitInput value={draft[g]?.text ?? null} onChange={(v) => set(g, "text", v)} label={`Questions per day for ${d.groups[g]}`} /></td>
                <td className="py-3"><LimitInput value={draft[g]?.voice ?? null} onChange={(v) => set(g, "voice", v)} label={`Spoken replies per day for ${d.groups[g]}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {dirty && <Button variant="ghost" size="sm" onClick={() => setDraft(d.settings.roles)}>Undo changes</Button>}
        <Button size="sm" onClick={() => save.mutate()} loading={save.isPending} disabled={!dirty}>Save allowances</Button>
      </div>
    </Card>
  );
}

/** A number, or "No limit". */
function LimitInput({ value, onChange, label }: { value: number | null; onChange: (v: number | null) => void; label: string }) {
  const unlimited = value === null;
  return (
    <div className="flex items-center gap-3">
      <Input type="number" min={0} max={10000} inputMode="numeric" aria-label={label} disabled={unlimited}
        value={unlimited ? "" : String(value)} placeholder={unlimited ? "No limit" : ""}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Math.max(0, Math.min(10000, Math.floor(Number(e.target.value) || 0))))}
        className="h-9 w-24" />
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Switch checked={unlimited} onCheckedChange={(on) => onChange(on ? null : 10)} aria-label={`No limit: ${label}`} />
        No limit
      </label>
    </div>
  );
}

/* ── People ───────────────────────────────────────────────────────────────── */
function People({ d }: { d: Usage }) {
  const [q, setQ] = React.useState("");
  const [group, setGroup] = React.useState("");
  const [onlyLimit, setOnlyLimit] = React.useState(false);
  const [editing, setEditing] = React.useState<{ email: string; name?: string } | null>(null);
  const rows = d.people.filter((p) =>
    (!group || p.group === group) && (!onlyLimit || p.at_limit || p.blocked) &&
    (!q.trim() || `${p.name} ${p.email}`.toLowerCase().includes(q.trim().toLowerCase())));

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-heading text-base font-bold">People</h3>
        <Button size="sm" variant="outline" onClick={() => setEditing({ email: "" })}><Plus className="h-4 w-4" /> Set a limit for someone</Button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" className="pl-8" aria-label="Search people" />
        </div>
        <SelectFilter label="Role" value={group} onChange={setGroup} options={GROUP_ORDER.map((g) => ({ value: g, label: d.groups[g] }))} />
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Switch checked={onlyLimit} onCheckedChange={setOnlyLimit} /> Only at their limit or switched off
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="mt-6 rounded-xl bg-muted/50 p-6 text-center text-sm text-muted-foreground">
          {d.people.length ? "Nobody matches these filters." : "Nobody has used Alex in this period yet."}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="pb-2 pr-3 font-medium">Person</th>
                <th className="pb-2 pr-3 font-medium">Questions today</th>
                <th className="pb-2 pr-3 font-medium">Spoken today</th>
                <th className="pb-2 pr-3 font-medium">{d.days === 1 ? "Today" : `${d.days} days`}</th>
                <th className="pb-2 pr-3 font-medium">Est. cost</th>
                <th className="pb-2 pr-3 font-medium">Last used</th>
                <th className="pb-2 pr-3 font-medium">Allowance</th>
                <th className="pb-2"><span className="sr-only">Change</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.email} className={cn("border-b border-border/60 last:border-0 align-top", p.at_limit && "bg-warning/[0.05]")}>
                  <td className="py-3 pr-3">
                    <p className="font-medium">{p.name || p.email.split("@")[0]}</p>
                    <p className="text-xs text-muted-foreground">{p.email} · {p.group_label}</p>
                  </td>
                  <td className="py-3 pr-3"><Meter used={p.today.text} limit={p.limit.text} blocked={p.blocked} /></td>
                  <td className="py-3 pr-3"><Meter used={p.today.voice} limit={p.limit.voice} blocked={p.blocked} /></td>
                  <td className="py-3 pr-3 tabular-nums text-muted-foreground">{p.period.text} questions · {p.period.voice} spoken</td>
                  <td className="py-3 pr-3 tabular-nums text-muted-foreground">{p.cost_usd != null ? `$${p.cost_usd.toFixed(p.cost_usd < 1 ? 3 : 2)}` : "—"}</td>
                  <td className="py-3 pr-3 text-muted-foreground">{p.last_used ? new Date(p.last_used).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                  <td className="py-3 pr-3">
                    {p.blocked ? <Badge variant="danger" className="gap-1"><Ban className="h-3 w-3" /> Switched off</Badge>
                      : p.limit_source === "person" ? <Badge variant="warning">Own limit</Badge>
                      : <Badge variant="muted">Role default</Badge>}
                  </td>
                  <td className="py-3">
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ email: p.email, name: p.name })} aria-label={`Change ${p.email}'s allowance`}>
                      <Pencil className="h-3.5 w-3.5" /> Change
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PersonDialog d={d} editing={editing} onClose={() => setEditing(null)} />
    </Card>
  );
}

function Meter({ used, limit, blocked }: { used: number; limit: number | null; blocked: boolean }) {
  if (blocked) return <span className="text-xs text-muted-foreground">Off</span>;
  if (limit === null) return <span className="tabular-nums">{used} <span className="text-xs text-muted-foreground">· no limit</span></span>;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  const full = used >= limit;
  return (
    <div className="w-28">
      <p className={cn("tabular-nums", full && "font-semibold text-[hsl(var(--warning))]")}>{used} of {limit}</p>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={cn("h-full rounded-full", full ? "bg-warning" : "bg-primary")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** One person's own allowance, switch-off, or back to the role default. */
function PersonDialog({ d, editing, onClose }: { d: Usage; editing: { email: string; name?: string } | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = React.useState("");
  const [lim, setLim] = React.useState<Override>({ text: 20, voice: 5, blocked: false, note: "" });
  React.useEffect(() => {
    if (!editing) return;
    const e = editing.email.toLowerCase();
    setEmail(e);
    const own = d.settings.people[e];
    const person = d.people.find((p) => p.email === e);
    setLim(own ? { ...own } : { text: person?.limit.text ?? 20, voice: person?.limit.voice ?? 5, blocked: false, note: "" });
  }, [editing, d]);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const save = useMutation({
    mutationFn: (people: Record<string, Override>) => alexLimitsApi.save({ people }),
    onSuccess: () => { toast.success("Saved"); qc.invalidateQueries({ queryKey: ["alex-usage"] }); onClose(); },
    onError: (e: any) => toast.error(`Couldn't save: ${String(e?.message || e).replace(/^\d+:\s*/, "")}`),
  });
  const others = () => Object.fromEntries(Object.entries(d.settings.people).filter(([k]) => k !== email.trim().toLowerCase()));
  const hasOwn = !!d.settings.people[email.trim().toLowerCase()];

  return (
    <Dialog open={!!editing} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing?.email ? `Allowance for ${editing.name || editing.email}` : "Set a limit for someone"}</DialogTitle>
          <DialogDescription>Their own daily limits replace their role&apos;s. Switching Alex off blocks it for them completely.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {!editing?.email && (
            <div className="space-y-1.5">
              <Label htmlFor="alex-person-email">Work email</Label>
              <Input id="alex-person-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@jazz.com.pk" />
            </div>
          )}
          <label className="flex items-center justify-between gap-3 rounded-lg border border-border p-3 text-sm">
            <span><span className="font-medium">Switch Alex off for this person</span><br />
              <span className="text-xs text-muted-foreground">They see a message that an admin has switched it off.</span></span>
            <Switch checked={lim.blocked} onCheckedChange={(v) => setLim((s) => ({ ...s, blocked: v }))} />
          </label>
          {!lim.blocked && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label>Questions per day</Label><LimitInput value={lim.text} onChange={(v) => setLim((s) => ({ ...s, text: v }))} label="Questions per day" /></div>
              <div className="space-y-1.5"><Label>Spoken replies per day</Label><LimitInput value={lim.voice} onChange={(v) => setLim((s) => ({ ...s, voice: v }))} label="Spoken replies per day" /></div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="alex-person-note">Why (optional)</Label>
            <Input id="alex-person-note" value={lim.note} onChange={(e) => setLim((s) => ({ ...s, note: e.target.value }))} placeholder="For example: pilot user, or heavy recruiting week" />
          </div>
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {hasOwn && (
            <Button variant="outline" onClick={() => save.mutate(others())} loading={save.isPending}>Use the role default</Button>
          )}
          <Button onClick={() => save.mutate({ ...others(), [email.trim().toLowerCase()]: lim })} disabled={!valid} loading={save.isPending}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
