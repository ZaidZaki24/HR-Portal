"use client";

/**
 * Admin Console → People & permissions.
 *
 * One grid, like Workable's "Manage hiring team role permissions": every
 * Nucleus feature down the side (grouped by area), the roles across the top,
 * and any person you search for added as a column of their own. Ticked means
 * they can use it, unticked means they can't. Anything can be given to anyone.
 * "Save updates" writes it to the database; the API enforces every box
 * (backend app/core/permissions.py) and each change is recorded in Logs.
 *
 *   role columns     what everyone in that role can use
 *   person columns   that person only; a tick that differs from their role
 *                    is saved as their own right (given or taken away)
 */
import * as React from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, RotateCcw, Search, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { peopleApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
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
  last_sign_in: string | null; sign_ins: number; given: number; taken: number;
};
type State = "role" | "allow" | "deny";
type PersonDetail = Person & {
  features: { key: string; from_role: boolean | null; possible: boolean; state: State; on: boolean }[];
};

const COLS_KEY = "nucleus:permission-people";
const ROLE_LABEL: Record<string, string> = {
  admin: "Admin", hr: "HR / HRBP", hod: "HOD", line_manager: "Line manager", employee: "Employee",
};

function errText(e: unknown) {
  return String((e as any)?.message || e).replace(/^\d+:\s*/, "").replace(/^\{"detail":"(.*)"\}$/, "$1");
}

function when(iso?: string | null) {
  if (!iso) return "never signed in";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 60) return `signed in ${Math.max(1, mins)} min ago`;
  if (mins < 60 * 24) return `signed in ${Math.round(mins / 60)} h ago`;
  return `signed in ${Math.round(mins / 1440)} days ago`;
}

function sameMatrix(a: Record<string, string[]>, b: Record<string, string[]>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ([...(a[k] || [])].sort().join() !== [...(b[k] || [])].sort().join()) return false;
  return true;
}

export function PeopleTab() {
  const qc = useQueryClient();
  const gridQ = useQuery({ queryKey: ["perm-grid"], queryFn: () => peopleApi.grid() as Promise<Grid> });
  const peopleQ = useQuery({ queryKey: ["people"], queryFn: () => peopleApi.people() as Promise<{ people: Person[] }> });
  const g = gridQ.data;

  // Person columns, remembered in this browser.
  const [cols, setCols] = React.useState<string[]>([]);
  React.useEffect(() => {
    try { setCols(JSON.parse(localStorage.getItem(COLS_KEY) || "[]").filter((x: unknown) => typeof x === "string")); } catch { /* */ }
  }, []);
  const saveCols = (next: string[]) => {
    setCols(next);
    try { localStorage.setItem(COLS_KEY, JSON.stringify(next)); } catch { /* */ }
  };
  const personQs = useQueries({
    queries: cols.map((email) => ({
      queryKey: ["person", email],
      queryFn: () => peopleApi.person(email) as Promise<PersonDetail>,
    })),
  });
  const details: Record<string, PersonDetail | undefined> = Object.fromEntries(cols.map((e, i) => [e, personQs[i]?.data]));

  // Drafts: the role grid, and each person's own rights.
  const [roleDraft, setRoleDraft] = React.useState<Record<string, string[]> | null>(null);
  React.useEffect(() => { if (g) setRoleDraft(g.matrix); }, [g]);
  const [personDraft, setPersonDraft] = React.useState<Record<string, Record<string, State>>>({});
  const savedStates = (email: string): Record<string, State> =>
    Object.fromEntries((details[email]?.features || []).map((f) => [f.key, f.state]));
  React.useEffect(() => {
    setPersonDraft((d) => {
      let changed = false;
      const next = { ...d };
      for (const email of cols) {
        if (!next[email] && details[email]) { next[email] = savedStates(email); changed = true; }
      }
      return changed ? next : d;
    });
  }, [cols, personQs.map((q) => q.dataUpdatedAt).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const [search, setSearch] = React.useState("");
  const [closed, setClosed] = React.useState<Set<string>>(new Set());
  const [confirmReset, setConfirmReset] = React.useState(false);

  const roleDirty = !!g && !!roleDraft && !sameMatrix(roleDraft, g.matrix);
  const peopleDirty = cols.filter((email) => {
    const saved = savedStates(email);
    const d = personDraft[email];
    return d && Object.keys(saved).some((k) => (d[k] || "role") !== saved[k]);
  });
  const dirty = roleDirty || peopleDirty.length > 0;

  const refreshAll = () => {
    for (const k of ["perm-grid", "people", "person", "me-permissions"]) qc.invalidateQueries({ queryKey: [k] });
  };
  const save = useMutation({
    mutationFn: async () => {
      if (roleDirty && roleDraft) await peopleApi.saveGrid(roleDraft);
      for (const email of peopleDirty) {
        const d = personDraft[email] || {};
        await peopleApi.savePerson(email,
          Object.keys(d).filter((k) => d[k] === "allow"), Object.keys(d).filter((k) => d[k] === "deny"));
      }
    },
    onSuccess: () => {
      toast.success("Permissions saved. They apply the next time each person opens a page.");
      setPersonDraft({});
      refreshAll();
    },
    onError: (e) => toast.error(`Couldn't save: ${errText(e)}`),
  });
  const reset = useMutation({
    mutationFn: () => peopleApi.resetGrid(),
    onSuccess: () => { toast.success("Roles are back to the default permissions"); setConfirmReset(false); refreshAll(); },
    onError: (e) => toast.error(`Couldn't reset: ${errText(e)}`),
  });
  const cancel = () => { if (g) setRoleDraft(g.matrix); setPersonDraft({}); };

  if (gridQ.isLoading) return <Skeleton className="h-[560px] w-full rounded-2xl" />;
  if (!g || !roleDraft) {
    return (
      <Card className="p-8 text-center text-sm text-muted-foreground">
        The permissions couldn&apos;t be loaded. <button className="font-medium text-primary hover:underline" onClick={() => gridQ.refetch()}>Try again</button>
      </Card>
    );
  }

  // ── cell logic ──
  const roleHas = (f: string, r: string) => (roleDraft[f] || []).includes(r);
  const roleChanged = (f: string, r: string) => roleHas(f, r) !== (g.matrix[f] || []).includes(r);
  const toggleRole = (f: string, r: string, on: boolean) => setRoleDraft((d) => {
    const cur = new Set((d || {})[f] || []);
    if (on) cur.add(r); else cur.delete(r);
    return { ...(d || {}), [f]: [...cur].sort() };
  });
  const personRole = (email: string) => details[email]?.role ?? null;
  const fromRole = (email: string, f: string) => {
    const r = personRole(email);
    return !!r && r !== "admin" && roleHas(f, r);
  };
  const personState = (email: string, f: string): State => personDraft[email]?.[f] || savedStates(email)[f] || "role";
  const personOn = (email: string, f: string) => {
    if (personRole(email) === "admin") return true;
    const s = personState(email, f);
    return s === "allow" ? true : s === "deny" ? false : fromRole(email, f);
  };
  const togglePerson = (email: string, f: string, on: boolean) => setPersonDraft((d) => {
    const base = d[email] || savedStates(email);
    const state: State = on === fromRole(email, f) ? "role" : on ? "allow" : "deny";
    return { ...d, [email]: { ...base, [f]: state } };
  });
  const personChanged = (email: string, f: string) => personState(email, f) !== (savedStates(email)[f] || "role");

  const term = search.trim().toLowerCase();
  const match = (f: Feature) => !term || `${f.label} ${f.description}`.toLowerCase().includes(term);
  const changeCount = g.features.reduce((n, f) => n + g.roles.filter((r) => roleChanged(f.key, r.key)).length
    + cols.filter((e) => details[e] && personChanged(e, f.key)).length, 0);

  return (
    <div className="space-y-4">
      {/* ── Title and actions ── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-heading text-lg font-bold">Manage role permissions</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Tick what each role can use. Search for a person to add them as a column and change what they alone can use.
            Anything can be given to anyone.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" disabled={!dirty || save.isPending} onClick={cancel}>Cancel</Button>
          <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : dirty ? `Save updates (${changeCount})` : "Save updates"}
          </Button>
        </div>
      </div>
      <div className="flex justify-end">
        <button type="button" onClick={() => setConfirmReset(true)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
          <RotateCcw className="h-4 w-4" aria-hidden /> Reset to default
        </button>
      </div>

      <Card className="overflow-hidden">
        {/* ── Search: people (adds a column) and permissions ── */}
        <div className="flex flex-col gap-2 border-b border-border p-3 sm:flex-row sm:items-center sm:p-4">
          <PeopleSearch people={peopleQ.data?.people || []} exclude={cols}
            onPick={(email) => { if (!cols.includes(email)) saveCols([...cols, email]); }} />
          <div className="relative sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search permissions" className="pl-8"
              aria-label="Search permissions" />
          </div>
        </div>

        <div className="max-h-[72vh] overflow-auto">
          <table className="w-full border-collapse text-sm" style={{ minWidth: 720 + cols.length * 150 }}>
            <thead className="sticky top-0 z-20">
              <tr className="bg-muted text-left">
                <th scope="col" className="sticky left-0 z-10 min-w-[280px] bg-muted px-4 py-3 text-xs font-medium text-muted-foreground">
                  Feature
                </th>
                <th scope="col" className="px-2 py-3 text-center text-xs font-medium text-muted-foreground">Admin</th>
                {g.roles.map((r) => (
                  <th key={r.key} scope="col" className="px-2 py-3 text-center text-sm font-medium text-foreground">{r.label}</th>
                ))}
                {cols.map((email, i) => {
                  const d = details[email];
                  return (
                    <th key={email} scope="col" className="min-w-[150px] border-l border-border px-2 py-2 text-center align-top">
                      <div className="flex items-start justify-center gap-1">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground" title={email}>
                            {d?.name || email.split("@")[0]}
                          </p>
                          <p className="truncate text-[11px] font-normal text-muted-foreground">
                            {personQs[i]?.isLoading ? "Loading…" : d ? `${ROLE_LABEL[d.role || ""] || "Role not known yet"}${d.is_hrbp ? " · HRBP" : ""}` : "Couldn't load"}
                          </p>
                        </div>
                        <button type="button" aria-label={`Remove ${d?.name || email} from the table`}
                          onClick={() => { saveCols(cols.filter((x) => x !== email)); setPersonDraft((p) => { const n = { ...p }; delete n[email]; return n; }); }}
                          className="mt-0.5 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {g.areas.map((a) => {
                const feats = g.features.filter((f) => f.area === a.key && match(f));
                if (!feats.length) return null;
                const open = term ? true : !closed.has(a.key);
                const tri = (on: number) => (on === 0 ? false : on === feats.length ? true : "indeterminate");
                return (
                  <React.Fragment key={a.key}>
                    <tr className="border-y border-border bg-muted/50">
                      <th scope="rowgroup" className="sticky left-0 z-10 bg-muted/95 px-4 py-2 text-left">
                        <button type="button" aria-expanded={open}
                          onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(a.key)) n.delete(a.key); else n.add(a.key); return n; })}
                          className="inline-flex items-center gap-1.5 rounded text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
                          {a.label}
                        </button>
                      </th>
                      <td />
                      {g.roles.map((r) => (
                        <td key={r.key} className="px-2 py-2 text-center">
                          <Checkbox checked={tri(feats.filter((f) => roleHas(f.key, r.key)).length)}
                            aria-label={`All of ${a.label} for ${r.label}`}
                            onCheckedChange={(v) => feats.forEach((f) => toggleRole(f.key, r.key, v === true))} />
                        </td>
                      ))}
                      {cols.map((email) => (
                        <td key={email} className="border-l border-border px-2 py-2 text-center">
                          {details[email] && (
                            <Checkbox checked={tri(feats.filter((f) => personOn(email, f.key)).length)}
                              disabled={personRole(email) === "admin"} aria-label={`All of ${a.label} for ${details[email]?.name}`}
                              onCheckedChange={(v) => feats.forEach((f) => togglePerson(email, f.key, v === true))} />
                          )}
                        </td>
                      ))}
                    </tr>
                    {open && feats.map((f) => (
                      <tr key={f.key} className="border-b border-border/60 hover:bg-muted/20">
                        <th scope="row" className="sticky left-0 z-10 bg-card px-4 py-2.5 text-left font-normal">
                          <span className="block pl-5 text-sm text-foreground">{f.label}</span>
                          <span className="block pl-5 text-xs text-muted-foreground">{f.description}</span>
                        </th>
                        <td className="px-2 py-2.5 text-center">
                          <Checkbox checked disabled aria-label={`Admins always have ${f.label}`} />
                        </td>
                        {g.roles.map((r) => {
                          const on = roleHas(f.key, r.key);
                          const beyond = on && r.key !== "hr" && !f.default.includes(r.key);
                          return (
                            <td key={r.key} className={cn("px-2 py-2.5 text-center", roleChanged(f.key, r.key) && "bg-primary/[0.07]")}>
                              <span className="relative inline-flex">
                                <Checkbox checked={on} aria-label={`${f.label} for ${r.label}`}
                                  onCheckedChange={(v) => toggleRole(f.key, r.key, v === true)} />
                                {beyond && <Dot title="More than this role usually has: they'll see all of it, not only their team's" />}
                              </span>
                            </td>
                          );
                        })}
                        {cols.map((email) => {
                          const d = details[email];
                          if (!d) return <td key={email} className="border-l border-border" />;
                          const own = personRole(email) !== "admin" && personState(email, f.key) !== "role";
                          return (
                            <td key={email} className={cn("border-l border-border px-2 py-2.5 text-center",
                              personChanged(email, f.key) && "bg-primary/[0.07]")}>
                              <span className="relative inline-flex">
                                <Checkbox checked={personOn(email, f.key)} disabled={personRole(email) === "admin"}
                                  aria-label={`${f.label} for ${d.name}`}
                                  onCheckedChange={(v) => togglePerson(email, f.key, v === true)} />
                                {own && <Dot primary title={personOn(email, f.key) ? "Given to this person only" : "Taken away from this person only"} />}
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

        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><Dot inline primary /> Set for this person only, not their role</span>
          <span className="inline-flex items-center gap-1.5"><Dot inline /> More than this role usually has: they see all of it, not only their team&apos;s</span>
          <span>{g.updated_at ? `Roles last changed ${new Date(g.updated_at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}${g.updated_by ? ` by ${g.updated_by}` : ""}.` : "Roles are on their default permissions."}</span>
        </div>
      </Card>

      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset the roles to their default permissions?</DialogTitle>
            <DialogDescription>
              Every role goes back to what it could use before anything was changed here. What you set for single people stays as it is.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmReset(false)}>Keep my changes</Button>
            <Button onClick={() => reset.mutate()} disabled={reset.isPending}>{reset.isPending ? "Resetting…" : "Reset to default"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Dot({ title, primary, inline }: { title?: string; primary?: boolean; inline?: boolean }) {
  return (
    <span title={title} aria-hidden={!title}
      className={cn("h-1.5 w-1.5 rounded-full", primary ? "bg-primary" : "bg-[hsl(var(--warning))]",
        inline ? "inline-block" : "absolute -right-2 -top-1")} />
  );
}

/* ── Find a person and add them as a column ──────────────────────────────── */
function PeopleSearch({ people, exclude, onPick }: { people: Person[]; exclude: string[]; onPick: (email: string) => void }) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const term = q.trim().toLowerCase();
  const results = people
    .filter((p) => !exclude.includes(p.email) && (!term || `${p.name} ${p.email}`.toLowerCase().includes(term)))
    .slice(0, 8);
  const typedEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(term) && !people.some((p) => p.email === term) && !exclude.includes(term)
    ? term : null;
  const options = [...results.map((p) => p.email), ...(typedEmail ? [typedEmail] : [])];
  const pick = (email: string) => { onPick(email); setQ(""); setActive(0); setOpen(false); };

  return (
    <div ref={box} className="relative flex-1">
      <UserPlus className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input value={q} placeholder="Search people by name or email to add them to the table"
        className="pl-8" aria-label="Search people" role="combobox" aria-expanded={open} aria-controls="people-results"
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          if (e.key === "Enter" && options[active]) { e.preventDefault(); pick(options[active]); }
          if (e.key === "Escape") setOpen(false);
        }} />
      {open && (
        <ul id="people-results" role="listbox"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
          {!options.length && (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {term ? "Nobody matches. Type their full work email to add them." : "Everyone is already in the table."}
            </li>
          )}
          {results.map((p, i) => (
            <li key={p.email} role="option" aria-selected={active === i}>
              <button type="button" onMouseEnter={() => setActive(i)} onClick={() => pick(p.email)}
                className={cn("flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left",
                  active === i ? "bg-muted" : "hover:bg-muted")}>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground">{p.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{p.email}</span>
                </span>
                <span className="shrink-0 text-right text-xs text-muted-foreground">
                  <span className="block font-medium text-foreground">{ROLE_LABEL[p.role || ""] || "Not signed in yet"}{p.is_hrbp ? " · HRBP" : ""}</span>
                  <span className="block">{when(p.last_sign_in)}</span>
                </span>
              </button>
            </li>
          ))}
          {typedEmail && (
            <li role="option" aria-selected={active === results.length}>
              <button type="button" onClick={() => pick(typedEmail)}
                className={cn("w-full rounded-md px-3 py-2 text-left text-sm", active === results.length ? "bg-muted" : "hover:bg-muted")}>
                Add <span className="font-medium">{typedEmail}</span> (hasn&apos;t signed in yet)
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
