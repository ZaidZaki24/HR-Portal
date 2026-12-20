"use client";

/**
 * Admin Console → People & permissions.
 *
 *   People            everyone who uses Nucleus (line managers, HODs, HR and
 *                     HRBPs, employees, admins); open one to give or take away
 *                     single features for that person
 *   Role permissions  one grid, features down the side and roles across the
 *                     top: tick what each role may use
 *
 * The API enforces every box (backend app/core/permissions.py), so unticking
 * blocks the calls behind a feature, not just its button. Admins always have
 * everything. Every change is written to Logs in plain words.
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown, ChevronRight, RefreshCw, RotateCcw, Search, ShieldCheck, UserPlus, Users, KeyRound,
} from "lucide-react";
import { toast } from "sonner";
import { peopleApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type Role = { key: string; label: string };
type Feature = {
  key: string; area: string; label: string; description: string; pages: string[];
  default: string[]; possible: string[];
};
type Grid = {
  roles: Role[]; areas: { key: string; label: string }[]; features: Feature[];
  matrix: Record<string, string[]>; defaults: Record<string, string[]>;
  updated_at?: string | null; updated_by?: string | null;
};
type Person = {
  email: string; name: string; role: string | null; role_label: string; is_hrbp: boolean;
  last_sign_in: string | null; sign_ins: number; failed_sign_ins: number;
  given: number; taken: number; access_status?: string | null;
};
type PersonFeature = { key: string; from_role: boolean | null; possible: boolean; state: "role" | "allow" | "deny"; on: boolean };
type PersonDetail = Person & {
  features: PersonFeature[]; updated_at?: string | null; updated_by?: string | null;
  recent_sign_ins: { at: string; event: string; role: string; method: string }[];
};

const MANAGERS = ["hod", "line_manager"];

function errText(e: unknown) {
  return String((e as any)?.message || e).replace(/^\d+:\s*/, "").replace(/^\{"detail":"(.*)"\}$/, "$1");
}

function when(iso?: string | null) {
  if (!iso) return "Never";
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  if (mins < 60 * 24 * 7) return `${Math.round(mins / 1440)} days ago`;
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

export function PeopleTab() {
  const [view, setView] = React.useState<"people" | "grid">("people");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-heading text-lg font-bold">People &amp; permissions</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Everyone who uses Nucleus, and what they can use. Set it for a whole role, then give or take away single
            features for one person. Nucleus enforces every box on the server, and each change is recorded in Logs.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-background p-0.5" role="tablist" aria-label="View">
          {([["people", "People", Users], ["grid", "Role permissions", KeyRound]] as const).map(([v, l, Icon]) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
              className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm",
                view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              <Icon className="h-4 w-4" aria-hidden /> {l}
            </button>
          ))}
        </div>
      </div>
      {view === "people" ? <PeopleList /> : <RoleGrid />}
    </div>
  );
}

/* ── Role permissions: the grid ──────────────────────────────────────────── */
function useGrid() {
  return useQuery({ queryKey: ["perm-grid"], queryFn: () => peopleApi.grid() as Promise<Grid> });
}

function sameMatrix(a?: Record<string, string[]> | null, b?: Record<string, string[]> | null) {
  if (!a || !b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if ([...(a[k] || [])].sort().join() !== [...(b[k] || [])].sort().join()) return false;
  }
  return true;
}

function RoleGrid() {
  const qc = useQueryClient();
  const q = useGrid();
  const g = q.data;
  const [draft, setDraft] = React.useState<Record<string, string[]> | null>(null);
  React.useEffect(() => { if (g) setDraft(g.matrix); }, [g]);
  const [search, setSearch] = React.useState("");
  const [closed, setClosed] = React.useState<Set<string>>(new Set());
  const [confirmReset, setConfirmReset] = React.useState(false);
  const dirty = !!g && !!draft && !sameMatrix(draft, g.matrix);

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ["perm-grid"] });
    qc.invalidateQueries({ queryKey: ["people"] });
    qc.invalidateQueries({ queryKey: ["person"] });
    qc.invalidateQueries({ queryKey: ["me-permissions"] });
  };
  const save = useMutation({
    mutationFn: () => peopleApi.saveGrid(draft || {}),
    onSuccess: (r: any) => { toast.success(r?.changed ? "Permissions saved" : "Nothing to change"); refreshAll(); },
    onError: (e) => toast.error(`Couldn't save: ${errText(e)}`),
  });
  const reset = useMutation({
    mutationFn: () => peopleApi.resetGrid(),
    onSuccess: () => { toast.success("Back to the default permissions"); setConfirmReset(false); refreshAll(); },
    onError: (e) => toast.error(`Couldn't reset: ${errText(e)}`),
  });

  if (q.isLoading) return <Skeleton className="h-[480px] w-full rounded-2xl" />;
  if (!g || !draft) {
    return (
      <Card className="p-8 text-center text-sm text-muted-foreground">
        The permissions couldn&apos;t be loaded. <button className="font-medium text-primary hover:underline" onClick={() => q.refetch()}>Try again</button>
      </Card>
    );
  }

  const term = search.trim().toLowerCase();
  const match = (f: Feature) => !term || `${f.label} ${f.description}`.toLowerCase().includes(term);
  const has = (f: string, r: string) => (draft[f] || []).includes(r);
  const changed = (f: string, r: string) => has(f, r) !== (g.matrix[f] || []).includes(r);
  const toggle = (f: string, r: string, on: boolean) =>
    setDraft((d) => {
      const cur = new Set((d || {})[f] || []);
      if (on) cur.add(r); else cur.delete(r);
      return { ...(d || {}), [f]: [...cur].sort() };
    });
  const changes = g.features.reduce((n, f) => n + g.roles.filter((r) => changed(f.key, r.key)).length, 0);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h3 className="font-heading text-base font-bold">What each role can use</h3>
          <p className="text-xs text-muted-foreground">
            {g.updated_at ? `Last changed ${when(g.updated_at)}${g.updated_by ? ` by ${g.updated_by}` : ""}.` : "These are the default permissions."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setConfirmReset(true)}>
            <RotateCcw className="h-4 w-4" /> Reset to default
          </Button>
          <Button variant="outline" size="sm" disabled={!dirty || save.isPending} onClick={() => setDraft(g.matrix)}>
            Cancel
          </Button>
          <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : dirty ? `Save updates (${changes})` : "Save updates"}
          </Button>
        </div>
      </div>

      <div className="border-b border-border px-4 py-3 sm:px-5">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search permissions" className="pl-8"
            aria-label="Search permissions" />
        </div>
      </div>

      <div className="max-h-[70vh] overflow-auto">
        <table className="w-full min-w-[760px] border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b border-border text-left">
              <th scope="col" className="w-[40%] px-4 py-3 text-xs font-medium text-muted-foreground sm:px-5">Feature</th>
              <th scope="col" className="px-2 py-3 text-center text-xs font-medium text-muted-foreground">Admin</th>
              {g.roles.map((r) => (
                <th key={r.key} scope="col" className="px-2 py-3 text-center text-xs font-medium text-foreground">{r.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.areas.map((a) => {
              const feats = g.features.filter((f) => f.area === a.key && match(f));
              if (!feats.length) return null;
              const open = term ? true : !closed.has(a.key);
              return (
                <React.Fragment key={a.key}>
                  <tr className="border-b border-border bg-muted/40">
                    <th scope="rowgroup" className="px-4 py-2 text-left sm:px-5">
                      <button type="button" aria-expanded={open}
                        onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(a.key)) n.delete(a.key); else n.add(a.key); return n; })}
                        className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
                        {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
                        {a.label}
                      </button>
                    </th>
                    <td />
                    {g.roles.map((r) => {
                      const can = feats.filter((f) => f.possible.includes(r.key));
                      if (!can.length) return <td key={r.key} />;
                      const on = can.filter((f) => has(f.key, r.key)).length;
                      const state = on === 0 ? false : on === can.length ? true : "indeterminate";
                      return (
                        <td key={r.key} className="px-2 py-2 text-center">
                          <Checkbox checked={state} aria-label={`All of ${a.label} for ${r.label}`}
                            onCheckedChange={(v) => can.forEach((f) => toggle(f.key, r.key, v === true))} />
                        </td>
                      );
                    })}
                  </tr>
                  {open && feats.map((f) => (
                    <tr key={f.key} className="border-b border-border/60 last:border-0 hover:bg-muted/20">
                      <th scope="row" className="px-4 py-2.5 text-left font-normal sm:px-5">
                        <span className="block pl-5 font-medium text-foreground">{f.label}</span>
                        <span className="block pl-5 text-xs text-muted-foreground">{f.description}</span>
                      </th>
                      <td className="px-2 py-2.5 text-center">
                        <Checkbox checked disabled aria-label={`Admins always have ${f.label}`} />
                      </td>
                      {g.roles.map((r) => {
                        if (!f.possible.includes(r.key)) {
                          return (
                            <td key={r.key} className="px-2 py-2.5 text-center text-muted-foreground" title="Not available for this role">
                              <span aria-hidden>–</span><span className="sr-only">Not available for {r.label}</span>
                            </td>
                          );
                        }
                        const on = has(f.key, r.key);
                        const beyond = on && MANAGERS.includes(r.key) && !f.default.includes(r.key);
                        return (
                          <td key={r.key} className={cn("px-2 py-2.5 text-center", changed(f.key, r.key) && "bg-primary/[0.06]")}>
                            <span className="inline-flex items-center gap-1">
                              <Checkbox checked={on} aria-label={`${f.label} for ${r.label}`}
                                onCheckedChange={(v) => toggle(f.key, r.key, v === true)} />
                              {beyond && (
                                <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--warning))]"
                                  title="More than this role usually has: they'll see all of it, not only their team's" />
                              )}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">
        <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[hsl(var(--warning))] align-middle" /> More than a line manager or HOD usually has: they see all of it, not only their team&apos;s.</span>
        <span>– Employees can only use the self-service features.</span>
        <span>Approval links in emails keep working whatever is set here.</span>
      </div>

      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset to the default permissions?</DialogTitle>
            <DialogDescription>
              Every role goes back to what it could use before anything was changed here. Rights you gave or took away
              for single people stay as they are.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmReset(false)}>Keep my changes</Button>
            <Button onClick={() => reset.mutate()} disabled={reset.isPending}>{reset.isPending ? "Resetting…" : "Reset to default"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/* ── People ──────────────────────────────────────────────────────────────── */
const ROLE_FILTERS: { key: string; label: string; test: (p: Person) => boolean }[] = [
  { key: "", label: "Everyone", test: () => true },
  { key: "line_manager", label: "Line managers", test: (p) => p.role === "line_manager" },
  { key: "hod", label: "HODs", test: (p) => p.role === "hod" },
  { key: "hr", label: "HR / HRBP", test: (p) => p.role === "hr" },
  { key: "hrbp", label: "HRBPs", test: (p) => p.is_hrbp },
  { key: "employee", label: "Employees", test: (p) => p.role === "employee" },
  { key: "admin", label: "Admins", test: (p) => p.role === "admin" },
  { key: "own", label: "With their own rights", test: (p) => p.given + p.taken > 0 },
];

const ROLE_BADGE: Record<string, "default" | "warning" | "outline" | "muted" | "success"> = {
  admin: "default", hr: "success", hod: "warning", line_manager: "outline", employee: "muted",
};

function PeopleList() {
  const q = useQuery({ queryKey: ["people"], queryFn: () => peopleApi.people() as Promise<{ people: Person[] }> });
  const [filter, setFilter] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [shown, setShown] = React.useState(50);
  const [open, setOpen] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState("");
  React.useEffect(() => { setShown(50); }, [filter, search]);

  const all = q.data?.people || [];
  const f = ROLE_FILTERS.find((x) => x.key === filter) || ROLE_FILTERS[0];
  const term = search.trim().toLowerCase();
  const rows = all.filter((p) => f.test(p) && (!term || `${p.name} ${p.email}`.toLowerCase().includes(term)));
  const validNew = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adding.trim());

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div>
          <h3 className="font-heading text-base font-bold">People using Nucleus</h3>
          <p className="text-xs text-muted-foreground">
            Everyone who has signed in, been given HR or Admin access, or has their own rights. Open a person to change what they can use.
          </p>
        </div>
        <Button size="icon-sm" variant="outline" aria-label="Refresh" onClick={() => q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={cn("h-4 w-4", q.isFetching && "motion-safe:animate-spin")} />
        </Button>
      </div>

      <div className="space-y-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {ROLE_FILTERS.map((x) => {
            const n = all.filter(x.test).length;
            return (
              <button key={x.key || "all"} type="button" onClick={() => setFilter(x.key)} aria-pressed={filter === x.key}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  filter === x.key ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground",
                )}>
                {x.label} <span className="tabular-nums opacity-80">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email" className="pl-8"
              aria-label="Search people" />
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (validNew) { setOpen(adding.trim().toLowerCase()); setAdding(""); } }}>
            <Input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="name@jazz.com.pk" className="sm:w-56"
              aria-label="Add a person by email" />
            <Button type="submit" variant="outline" disabled={!validNew}><UserPlus className="h-4 w-4" /> Add person</Button>
          </form>
        </div>
      </div>

      {q.isLoading ? (
        <div className="space-y-2 p-4"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
      ) : !rows.length ? (
        <div className="px-4 py-12 text-center text-sm text-muted-foreground">
          {all.length ? "Nobody matches. Clear the search or pick another group." : "Nobody has signed in yet."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-2.5 font-medium sm:px-5">Person</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Role</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Last sign-in</th>
                <th scope="col" className="hidden px-3 py-2.5 text-right font-medium md:table-cell">Sign-ins</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Their rights</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((p) => (
                <tr key={p.email} className="cursor-pointer border-b border-border/60 last:border-0 hover:bg-muted/30"
                  onClick={() => setOpen(p.email)}>
                  <td className="px-4 py-2.5 sm:px-5">
                    <button type="button" className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                      onClick={(e) => { e.stopPropagation(); setOpen(p.email); }}>
                      <span className="block font-medium text-foreground">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">{p.email}</span>
                    </button>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <Badge variant={ROLE_BADGE[p.role || ""] || "muted"}>{p.role_label}</Badge>
                      {p.is_hrbp && <Badge variant="outline">HRBP</Badge>}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{when(p.last_sign_in)}</td>
                  <td className="hidden px-3 py-2.5 text-right tabular-nums text-muted-foreground md:table-cell">{p.sign_ins}</td>
                  <td className="px-3 py-2.5 text-xs">
                    {p.role === "admin" ? <span className="text-muted-foreground">Everything</span>
                      : p.given + p.taken === 0 ? <span className="text-muted-foreground">Same as their role</span>
                        : (
                          <span className="font-medium text-foreground">
                            {[p.given ? `${p.given} given` : "", p.taken ? `${p.taken} taken away` : ""].filter(Boolean).join(", ")}
                          </span>
                        )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > shown && (
            <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">
              <span>Showing {shown} of {rows.length}</span>
              <Button size="sm" variant="outline" onClick={() => setShown((n) => n + 50)}>Show 50 more</Button>
            </div>
          )}
        </div>
      )}
      <PersonSheet email={open} onClose={() => setOpen(null)} />
    </Card>
  );
}

/* ── One person: give or take away features ──────────────────────────────── */
function PersonSheet({ email, onClose }: { email: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const grid = useGrid();
  const q = useQuery({
    queryKey: ["person", email],
    queryFn: () => peopleApi.person(email!) as Promise<PersonDetail>,
    enabled: !!email,
  });
  const d = q.data;
  const [draft, setDraft] = React.useState<Record<string, "role" | "allow" | "deny">>({});
  React.useEffect(() => {
    if (d) setDraft(Object.fromEntries(d.features.map((f) => [f.key, f.state])));
  }, [d]);
  const dirty = !!d && d.features.some((f) => (draft[f.key] || "role") !== f.state);
  const save = useMutation({
    mutationFn: () => peopleApi.savePerson(
      email!,
      Object.entries(draft).filter(([, s]) => s === "allow").map(([k]) => k),
      Object.entries(draft).filter(([, s]) => s === "deny").map(([k]) => k),
    ),
    onSuccess: () => {
      toast.success("Saved. It applies the next time they open a page.");
      qc.invalidateQueries({ queryKey: ["person", email] });
      qc.invalidateQueries({ queryKey: ["people"] });
      qc.invalidateQueries({ queryKey: ["me-permissions"] });
    },
    onError: (e) => toast.error(`Couldn't save: ${errText(e)}`),
  });

  const g = grid.data;
  const byKey = Object.fromEntries((d?.features || []).map((f) => [f.key, f]));
  const isAdmin = d?.role === "admin";
  const roleLabel = g?.roles.find((r) => r.key === d?.role)?.label || d?.role_label;

  return (
    <Sheet open={!!email} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{d?.name || email}</SheetTitle>
          <SheetDescription>
            {email}
            {d && <> · {roleLabel}{d.is_hrbp ? " (HRBP)" : ""} · last signed in {when(d.last_sign_in).toLowerCase()}</>}
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {q.isLoading || grid.isLoading ? (
            <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
          ) : !d || !g ? (
            <p className="text-sm text-muted-foreground">This person couldn&apos;t be loaded.</p>
          ) : (
            <>
              {isAdmin ? (
                <p className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  Admins can use everything, and that can&apos;t be limited here. To change that, remove their Admin access in Manage HR access.
                </p>
              ) : d.role === null ? (
                <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
                  They haven&apos;t signed in yet, so their role isn&apos;t known. What you set here applies once they sign in.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Leave a feature on <span className="font-medium text-foreground">Role</span> to follow what {roleLabel} can use,
                  or give it to them or take it away for this person only.
                </p>
              )}
              {g.areas.map((a) => {
                const feats = g.features.filter((f) => f.area === a.key && byKey[f.key]);
                if (!feats.length) return null;
                return (
                  <section key={a.key} aria-label={a.label}>
                    <h4 className="mb-2 text-sm font-semibold text-foreground">{a.label}</h4>
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {feats.map((f) => {
                        const pf = byKey[f.key] as PersonFeature;
                        const state = draft[f.key] || "role";
                        const on = isAdmin ? true : state === "allow" ? pf.possible || d.role === null
                          : state === "deny" ? false : !!pf.from_role;
                        return (
                          <li key={f.key} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                              <p className="flex items-center gap-2 text-sm font-medium">
                                {f.label}
                                <Badge variant={on ? "success" : "muted"}>{on ? "On" : "Off"}</Badge>
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {pf.from_role === null ? f.description
                                  : `${roleLabel} ${pf.from_role ? "has" : "doesn't have"} this.`}
                                {!pf.possible && d.role !== null && !isAdmin && " Not available for this role."}
                              </p>
                            </div>
                            {!isAdmin && (
                              <div className="inline-flex shrink-0 rounded-md border border-border p-0.5" role="radiogroup" aria-label={f.label}>
                                {([["role", "Role"], ["allow", "Give"], ["deny", "Take away"]] as const).map(([v, l]) => {
                                  const disabled = v === "allow" && !pf.possible && d.role !== null;
                                  return (
                                    <button key={v} type="button" role="radio" aria-checked={state === v} disabled={disabled}
                                      title={disabled ? "Not available for this role" : undefined}
                                      onClick={() => setDraft((s) => ({ ...s, [f.key]: v }))}
                                      className={cn("rounded px-2.5 py-1 text-xs",
                                        state === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                                        disabled && "cursor-not-allowed opacity-40 hover:text-muted-foreground")}>
                                      {l}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
              {d.recent_sign_ins.length > 0 && (
                <section aria-label="Recent sign-ins">
                  <h4 className="mb-2 text-sm font-semibold text-foreground">Recent sign-ins</h4>
                  <ul className="space-y-1 text-xs text-muted-foreground">
                    {d.recent_sign_ins.slice(0, 8).map((s, i) => (
                      <li key={i}>
                        {new Date(s.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                        {" · "}{s.event === "login_ok" ? "Signed in" : s.event === "login_failed" ? "Sign-in failed" : s.event === "otp_sent" ? "Asked for a code" : s.event}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
        {!isAdmin && d && (
          <SheetFooter>
            <Button variant="outline" onClick={onClose}>Close</Button>
            <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
              {save.isPending ? "Saving…" : "Save for this person"}
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
