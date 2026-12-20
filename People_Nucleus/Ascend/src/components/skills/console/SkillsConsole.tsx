"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import clsx from "clsx";
import { Download, GitMerge, Plus, RotateCcw, Sparkles, Upload, Wrench } from "lucide-react";
import { Badge, Button, Callout, Drawer, ErrorState, Field, Input, Select, Skeleton, Textarea, useToast } from "@/components/ui";
import { LEVEL_NAMES, SKILL_LEVELS, type Cluster, type Level, type Role, type Skill, type SkillRequest, type Tenant } from "@/lib/skills/types";
import { api, shortDate } from "../shared";
import { RolesTab } from "./RolesTab";
import { ColdStartTab } from "./ColdStartTab";

export interface Overview {
  tenants: Tenant[];
  clusters: Cluster[];
  skills: Skill[];
  roles: Role[];
  openRequests: number;
  health: { skills: number; roles: number; people: number; evidence: number; lastPeopleSync: string | null; lastEventId: number };
  certifications: { id: string; name: string; issuer: string; skillId: string; level: number; validMonths: number }[];
  coverage: { skillId: string; name: string; counts: number[]; needed: number }[];
  groupWide: boolean;
  cap: number;
}

type Tab = "skills" | "requests" | "roles" | "coldstart" | "coverage" | "tenants";

/*
 * The Skills console (v2.0 A-41; layer S-45 to S-50), hosted in Ascend's
 * admin. Every change goes to the layer; Ascend keeps no copy.
 */
export function SkillsConsole({ linked = false }: { linked?: boolean } = {}) {
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) || "skills");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<Overview>("/api/admin/skills/overview"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The skills console could not be loaded.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (error) return <ErrorState title="Skills console" description={error} onRetry={load} />;
  if (!data) return <div className="space-y-3"><Skeleton height={60} /><Skeleton height={420} /></div>;

  const active = data.skills.filter((s) => s.status === "active").length;
  const TABS: { id: Tab; label: string; badge?: number }[] = [
    { id: "skills", label: "Skill list" },
    { id: "requests", label: "Requests", badge: data.openRequests },
    { id: "roles", label: "Roles & requirements" },
    { id: "coldstart", label: "Cold start" },
    { id: "coverage", label: "Coverage" },
    { id: "tenants", label: "Tenants & data" },
  ];

  return (
    <div className="space-y-5">
      <div className="card grid grid-cols-2 gap-4 p-5 sm:grid-cols-5">
        {[
          ["Active skills", `${active} / ${data.cap}`],
          ["Roles", data.health.roles],
          ["People", data.health.people],
          ["Evidence rows", data.health.evidence],
          ["Last people sync", shortDate(data.health.lastPeopleSync)],
        ].map(([k, v]) => (
          <div key={String(k)}>
            <p className="text-label text-muted">{k}</p>
            <p className="tnum text-title font-semibold">{v}</p>
          </div>
        ))}
      </div>

      <div role="tablist" className="scroll-x -mb-px flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={t.id === tab}
            onClick={() => setTab(t.id)}
            className={clsx(
              "shrink-0 border-b-2 px-4 py-2.5 text-support transition-colors",
              t.id === tab ? "border-brand font-semibold text-fg" : "border-transparent font-medium text-muted hover:text-fg",
            )}
          >
            {t.label}
            {t.badge ? <Badge tone="warning" size="sm" className="ml-2">{t.badge}</Badge> : null}
          </button>
        ))}
      </div>

      {tab === "skills" ? <SkillList linked={linked} data={data} reload={load} /> : null}
      {tab === "requests" ? <Requests data={data} reload={load} /> : null}
      {tab === "roles" ? <RolesTab data={data} reload={load} /> : null}
      {tab === "coldstart" ? <ColdStartTab data={data} reload={load} /> : null}
      {tab === "coverage" ? <Coverage data={data} /> : null}
      {tab === "tenants" ? <Tenants data={data} reload={load} /> : null}
    </div>
  );
}

/* ----------------------------- skill list ----------------------------- */

function SkillList({ data, reload, linked }: { data: Overview; reload: () => Promise<void>; linked?: boolean }) {
  const [q, setQ] = useState("");
  const [cluster, setCluster] = useState("");
  const [status, setStatus] = useState("active");
  const [editing, setEditing] = useState<Skill | "new" | null>(null);
  const clusterName = (id: string | null) => data.clusters.find((c) => c.id === id)?.name ?? "—";
  const usedIn = (id: string) => data.roles.filter((r) => r.requirements.some((x) => x.skillId === id)).length;
  const rows = data.skills.filter(
    (s) =>
      (!status || s.status === status) &&
      (!cluster || s.clusterId === cluster) &&
      (!q || `${s.name} ${s.aliases.join(" ")}`.toLowerCase().includes(q.toLowerCase())),
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" className="min-w-56 flex-1"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or alias" /></Field>
        <Field label="Cluster">
          <Select value={cluster} onChange={(e) => setCluster(e.target.value)}>
            <option value="">All clusters</option>
            {data.clusters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="retired">Retired</option>
            <option value="merged">Merged</option>
          </Select>
        </Field>
        {linked ? null : <Button onClick={() => setEditing("new")}><Plus size={15} /> New skill</Button>}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-support">
          <thead>
            <tr className="border-b border-line text-left text-label uppercase tracking-[0.06em] text-subtle">
              <th className="px-4 py-2.5">Skill</th>
              <th className="px-3 py-2.5">Cluster</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Roles</th>
              <th className="px-4 py-2.5 text-right">Version</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule-soft">
            {rows.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-sunken/60" onClick={() => setEditing(s)}>
                <td className="px-4 py-2.5">
                  <span className="font-medium">{s.name}</span>
                  {s.aliases.length ? <span className="block text-xs text-muted">also: {s.aliases.slice(0, 4).join(", ")}</span> : null}
                </td>
                <td className="px-3 py-2.5 text-muted">{clusterName(s.clusterId)}</td>
                <td className="px-3 py-2.5 text-muted">{s.type}</td>
                <td className="px-3 py-2.5">
                  <Badge size="sm" tone={s.status === "active" ? "success" : s.status === "draft" ? "warning" : "neutral"}>{s.status}{s.mergedInto ? ` → ${s.mergedInto}` : ""}</Badge>
                </td>
                <td className="tnum px-3 py-2.5 text-right">{usedIn(s.id)}</td>
                <td className="tnum px-4 py-2.5 text-right text-muted">v{s.version}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length ? <p className="p-5 text-sm text-muted">No skills match.</p> : null}
      </div>
      <SkillEditor skill={editing} data={data} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
    </div>
  );
}

function SkillEditor({ skill, data, onClose, onSaved }: { skill: Skill | "new" | null; data: Overview; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const blank = { name: "", aliases: "", clusterId: "", type: "technical", tenants: [] as string[], summary: "", subSkills: "", hoursPerLevel: 12, descriptors: {} as Record<string, string> };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState("");
  const [mergeInto, setMergeInto] = useState("");
  const [history, setHistory] = useState<{ at: string; actor: string; action: string }[]>([]);
  const existing = skill && skill !== "new" ? skill : null;

  useEffect(() => {
    if (!skill) return;
    setMergeInto("");
    if (skill === "new") {
      setF(blank);
      setHistory([]);
      return;
    }
    setF({
      name: skill.name,
      aliases: skill.aliases.join(", "),
      clusterId: skill.clusterId ?? "",
      type: skill.type,
      tenants: skill.tenants,
      summary: skill.summary,
      subSkills: skill.subSkills.join(", "),
      hoursPerLevel: skill.hoursPerLevel,
      descriptors: { ...skill.descriptors },
    });
    api<{ at: string; actor: string; action: string }[]>(`/api/admin/skills/audit?entity=skill&id=${encodeURIComponent(skill.id)}`).then(setHistory).catch(() => setHistory([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skill]);

  const run = async (label: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(label);
    try {
      await fn();
      toast.push({ tone: "success", title: done });
      await onSaved();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Not saved" });
    } finally {
      setBusy("");
    }
  };

  const save = () =>
    run(
      "save",
      () =>
        api("/api/admin/skills/skills", {
          body: {
            id: existing?.id,
            name: f.name,
            aliases: f.aliases.split(",").map((x) => x.trim()).filter(Boolean),
            clusterId: f.clusterId || null,
            type: f.type,
            tenants: f.tenants,
            summary: f.summary,
            subSkills: f.subSkills.split(",").map((x) => x.trim()).filter(Boolean),
            hoursPerLevel: Number(f.hoursPerLevel) || 12,
            descriptors: f.descriptors,
            status: existing?.status === "draft" ? "draft" : "active",
          },
        }),
      "Skill saved",
    );

  const draftDescriptors = async () => {
    if (!existing) return;
    setBusy("describe");
    try {
      const out = await api<{ descriptors: Record<string, string>; subSkills: string[] }>(`/api/admin/skills/skills/${existing.id}/describe`, { body: {} });
      setF((x) => ({ ...x, descriptors: out.descriptors, subSkills: x.subSkills || out.subSkills.join(", ") }));
      toast.push({ tone: "info", title: "Draft descriptors filled in", body: "Edit them, then save. Nothing is saved until you do." });
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Could not draft" });
    } finally {
      setBusy("");
    }
  };

  const locked = existing && (existing.status === "merged" || existing.status === "retired");

  return (
    <Drawer open={Boolean(skill)} onClose={onClose} width={560} title={existing ? existing.name : "New skill"} subtitle={existing ? `${existing.id} · v${existing.version} · ${existing.status}` : "Added to the shared list for every tenant unless you scope it."}>
      <div className="space-y-4">
        {locked ? <Callout tone="info">This skill is {existing!.status}. Its history is kept; it cannot be edited.</Callout> : null}
        <Field label="Name"><Input value={f.name} disabled={Boolean(locked)} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Aliases" hint="Comma separated. A search on any alias finds this skill."><Input value={f.aliases} disabled={Boolean(locked)} onChange={(e) => setF({ ...f, aliases: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cluster">
            <Select value={f.clusterId} disabled={Boolean(locked)} onChange={(e) => setF({ ...f, clusterId: e.target.value })}>
              <option value="">None</option>
              {data.clusters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Type">
            <Select value={f.type} disabled={Boolean(locked)} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="technical">Technical</option>
              <option value="functional">Functional</option>
              <option value="behavioural">Behavioural</option>
            </Select>
          </Field>
        </div>
        <Field label="Scope" hint="Leave all unticked to share the skill across every tenant.">
          <div className="flex flex-wrap gap-3 text-sm">
            {data.tenants.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5">
                <input type="checkbox" disabled={Boolean(locked)} checked={f.tenants.includes(t.id)} onChange={(e) => setF({ ...f, tenants: e.target.checked ? [...f.tenants, t.id] : f.tenants.filter((x) => x !== t.id) })} />
                {t.name}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Summary"><Textarea rows={2} value={f.summary} disabled={Boolean(locked)} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
        <Field label="Sub-skills" hint="Comma separated; assessments report on these."><Input value={f.subSkills} disabled={Boolean(locked)} onChange={(e) => setF({ ...f, subSkills: e.target.value })} /></Field>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Level descriptors</p>
            {existing && !locked ? (
              <Button size="sm" variant="ai" onClick={draftDescriptors} loading={busy === "describe"}><Sparkles size={13} /> Draft with AI</Button>
            ) : null}
          </div>
          <p className="text-xs text-muted">Each change is dated; the previous text stays readable in history.</p>
          {SKILL_LEVELS.map((n) => (
            <Field key={n} label={`P${n} ${LEVEL_NAMES[n as Level]}`}>
              <Textarea rows={2} disabled={Boolean(locked)} value={f.descriptors[String(n)] ?? ""} onChange={(e) => setF({ ...f, descriptors: { ...f.descriptors, [String(n)]: e.target.value } })} />
            </Field>
          ))}
        </div>
        {!locked ? <Button onClick={save} loading={busy === "save"} disabled={!f.name.trim()}>Save skill</Button> : null}

        {existing && existing.status === "active" ? (
          <div className="space-y-3 border-t border-line pt-4">
            <p className="text-sm font-semibold">Merge or retire</p>
            <p className="text-xs text-muted">Merging moves every piece of evidence to the surviving skill and leaves a pointer; it can be reversed. Retiring keeps history and stops the skill being added to roles.</p>
            <div className="flex flex-wrap gap-2">
              <Select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} className="min-w-52">
                <option value="">Merge into…</option>
                {data.skills.filter((s) => s.status === "active" && s.id !== existing.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <Button variant="secondary" disabled={!mergeInto} loading={busy === "merge"} onClick={() => run("merge", () => api(`/api/admin/skills/skills/${existing.id}/merge`, { body: { into: mergeInto } }), "Merged")}><GitMerge size={14} /> Merge</Button>
              <Button variant="danger" loading={busy === "retire"} onClick={() => run("retire", () => api(`/api/admin/skills/skills/${existing.id}/retire`, { body: {} }), "Retired")}>Retire</Button>
            </div>
          </div>
        ) : null}
        {existing?.status === "merged" ? (
          <Button variant="secondary" loading={busy === "unmerge"} onClick={() => run("unmerge", () => api(`/api/admin/skills/skills/${existing.id}/unmerge`, { body: {} }), "Merge reversed")}><RotateCcw size={14} /> Reverse the merge</Button>
        ) : null}

        {history.length ? (
          <div className="border-t border-line pt-4">
            <p className="mb-2 text-sm font-semibold">History</p>
            <ul className="space-y-1 text-xs text-muted">
              {history.map((h, i) => <li key={i}>{shortDate(h.at)} · {h.action} · {h.actor}</li>)}
            </ul>
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}

/* ------------------------------ requests ------------------------------ */

function Requests({ data, reload }: { data: Overview; reload: () => Promise<void> }) {
  const [rows, setRows] = useState<SkillRequest[] | null>(null);
  const [show, setShow] = useState<"open" | "all">("open");
  const load = useCallback(async () => setRows(await api<SkillRequest[]>(`/api/admin/skills/requests${show === "open" ? "?status=open" : ""}`)), [show]);
  useEffect(() => void load(), [load]);
  if (!rows) return <Skeleton height={200} />;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm">
        <Button size="sm" variant={show === "open" ? "primary" : "secondary"} onClick={() => setShow("open")}>Open</Button>
        <Button size="sm" variant={show === "all" ? "primary" : "secondary"} onClick={() => setShow("all")}>All</Button>
        <span className="text-muted">Decide within ten working days (S-62).</span>
      </div>
      {rows.length ? (
        <ul className="space-y-3">
          {rows.map((r) => <RequestCard key={r.id} r={r} data={data} done={async () => { await load(); await reload(); }} />)}
        </ul>
      ) : (
        <p className="text-sm text-muted">No requests.</p>
      )}
    </div>
  );
}

function RequestCard({ r, data, done }: { r: SkillRequest; data: Overview; done: () => Promise<void> }) {
  const toast = useToast();
  const [reply, setReply] = useState("");
  const [name, setName] = useState(r.name);
  const [cluster, setCluster] = useState(r.clusterId ?? "");
  const [target, setTarget] = useState(r.suggestedSkillId ?? "");
  const [busy, setBusy] = useState("");
  const skillName = (id: string | null) => data.skills.find((s) => s.id === id)?.name ?? id;
  const decide = async (decision: "approve" | "merge" | "decline") => {
    setBusy(decision);
    try {
      await api(`/api/admin/skills/requests/${r.id}/decide`, { body: { decision, reply, name, clusterId: cluster || null, skillId: target } });
      toast.push({ tone: "success", title: "Decided; the requester sees your reply" });
      await done();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Not saved" });
    } finally {
      setBusy("");
    }
  };
  const suggest = async () => {
    setBusy("suggest");
    try {
      const out = await api<{ skillId: string | null }>(`/api/admin/skills/requests/${r.id}/suggest`, { body: {} });
      setTarget(out.skillId ?? "");
      toast.push({ tone: "info", title: out.skillId ? `Closest existing skill: ${skillName(out.skillId)}` : "Nothing on the list covers it" });
    } finally {
      setBusy("");
    }
  };
  return (
    <li className="card space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{r.name}</p>
          <p className="text-sm text-muted">“{r.reason}” — {r.requesterName ?? r.requesterId}, {shortDate(r.createdAt)} · {r.tenantId}</p>
          {r.suggestedSkillId ? <p className="text-xs text-ai">Possibly the same as: {skillName(r.suggestedSkillId)}</p> : null}
        </div>
        <Badge tone={r.status === "open" ? "warning" : "neutral"}>{r.status}</Badge>
      </div>
      {r.status === "open" ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Name if approved"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Cluster">
              <Select value={cluster} onChange={(e) => setCluster(e.target.value)}>
                <option value="">None</option>
                {data.clusters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Same as (to merge)">
              <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">—</option>
                {data.skills.filter((s) => s.status === "active").map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Reply to the requester"><Textarea rows={2} value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => decide("approve")} loading={busy === "approve"} disabled={!reply.trim()}>Approve into the list</Button>
            <Button size="sm" variant="secondary" onClick={() => decide("merge")} loading={busy === "merge"} disabled={!reply.trim() || !target}>Merge as alias</Button>
            <Button size="sm" variant="danger" onClick={() => decide("decline")} loading={busy === "decline"} disabled={!reply.trim()}>Decline</Button>
            <Button size="sm" variant="ghost" onClick={suggest} loading={busy === "suggest"}><Sparkles size={13} /> Suggest closest</Button>
          </div>
        </>
      ) : (
        <p className="text-sm">Reply: {r.reply}</p>
      )}
    </li>
  );
}

/* ------------------------------ coverage ------------------------------ */

function Coverage({ data }: { data: Overview }) {
  const rows = useMemo(() => [...data.coverage].sort((a, b) => b.needed - a.needed || a.name.localeCompare(b.name)), [data.coverage]);
  const gaps = rows.filter((r) => r.counts.slice(0, r.needed).some((n) => n === 0)).length;
  return (
    <div className="space-y-4">
      <Callout tone={gaps ? "warning" : "success"}>
        {gaps
          ? `${gaps} skill${gaps === 1 ? " has" : "s have"} no approved content at a level some role needs. Plans cannot schedule learning there until content is added or discovered.`
          : "Every level a role needs has approved content."}
      </Callout>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[620px] text-support">
          <thead>
            <tr className="border-b border-line text-label uppercase tracking-[0.06em] text-subtle">
              <th className="px-4 py-2.5 text-left">Skill</th>
              {SKILL_LEVELS.map((n) => <th key={n} className="px-3 py-2.5 text-center">P{n}</th>)}
              <th className="px-4 py-2.5 text-right">Needed up to</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule-soft">
            {rows.map((r) => (
              <tr key={r.skillId}>
                <td className="px-4 py-2 font-medium">{r.name}</td>
                {r.counts.map((n, i) => {
                  const needed = i < r.needed;
                  return (
                    <td key={i} className="px-3 py-2 text-center">
                      <span className={clsx("inline-block min-w-8 rounded px-1.5 py-0.5 tabular-nums", n ? "bg-success-soft text-success" : needed ? "bg-danger-soft text-danger" : "text-subtle")}>{n}</span>
                    </td>
                  );
                })}
                <td className="px-4 py-2 text-right text-muted">{r.needed ? `P${r.needed}` : "Not required"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* --------------------------- tenants & data --------------------------- */

function Tenants({ data, reload }: { data: Overview; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [edit, setEdit] = useState<Record<string, { name: string; domains: string; mobility: boolean; v: number; va: number }>>(() =>
    Object.fromEntries(data.tenants.map((t) => [t.id, { name: t.name, domains: t.emailDomains.join(", "), mobility: t.mobility, v: t.settings.verifiedDecayMonths, va: t.settings.validatedDecayMonths }])),
  );
  const [newName, setNewName] = useState("");

  const act = async (label: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(label);
    try {
      const out = await fn();
      toast.push({ tone: "success", title: done, body: out && typeof out === "object" && !Array.isArray(out) ? Object.entries(out as object).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ") : undefined });
      await reload();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy("");
    }
  };

  const saveTenant = (id: string | undefined, t: { name: string; domains: string; mobility: boolean; v: number; va: number }) =>
    act(`t-${id ?? "new"}`, () => api("/api/admin/skills/tenants", { body: { id, name: t.name, emailDomains: t.domains.split(",").map((d) => d.trim()).filter(Boolean), mobility: t.mobility, settings: { verifiedDecayMonths: Number(t.v), validatedDecayMonths: Number(t.va) } } }), "Tenant saved");

  const importFile = async (file: File) => {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      toast.push({ tone: "error", title: "That file is not JSON" });
      return;
    }
    await act("import", () => api("/api/admin/skills/import", { body: parsed }), "Imported");
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="text-support font-semibold">Tenants</h3>
        <p className="text-sm text-muted">One skill list across all entities; roles, people and evidence belong to a tenant. A person lands in the tenant their mailbox domain belongs to.</p>
        <div className="card divide-y divide-line">
          {data.tenants.map((t) => {
            const e = edit[t.id];
            return (
              <div key={t.id} className="grid items-end gap-3 p-4 sm:grid-cols-[1fr_1.4fr_auto_auto_auto_auto]">
                <Field label="Name"><Input value={e.name} disabled={!data.groupWide} onChange={(x) => setEdit({ ...edit, [t.id]: { ...e, name: x.target.value } })} /></Field>
                <Field label="Mailbox domains"><Input value={e.domains} disabled={!data.groupWide} onChange={(x) => setEdit({ ...edit, [t.id]: { ...e, domains: x.target.value } })} /></Field>
                <Field label="Verified decay (mo)"><Input type="number" className="w-24" value={e.v} disabled={!data.groupWide} onChange={(x) => setEdit({ ...edit, [t.id]: { ...e, v: Number(x.target.value) } })} /></Field>
                <Field label="Validated decay (mo)"><Input type="number" className="w-24" value={e.va} disabled={!data.groupWide} onChange={(x) => setEdit({ ...edit, [t.id]: { ...e, va: Number(x.target.value) } })} /></Field>
                <label className="flex h-9.5 items-center gap-2 text-sm"><input type="checkbox" checked={e.mobility} disabled={!data.groupWide} onChange={(x) => setEdit({ ...edit, [t.id]: { ...e, mobility: x.target.checked } })} /> Mobility</label>
                {data.groupWide ? <Button size="sm" variant="secondary" loading={busy === `t-${t.id}`} onClick={() => saveTenant(t.id, e)}>Save</Button> : null}
              </div>
            );
          })}
        </div>
        {data.groupWide ? (
          <div className="flex gap-2">
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New tenant name, e.g. Tamasha" className="max-w-xs" />
            <Button variant="secondary" disabled={!newName.trim()} loading={busy === "t-new"} onClick={() => saveTenant(undefined, { name: newName, domains: "", mobility: true, v: 18, va: 12 }).then(() => setNewName(""))}><Plus size={14} /> Add tenant</Button>
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <h3 className="text-support font-semibold">The whole list as a file</h3>
        <p className="text-sm text-muted">Export skills, clusters, roles and requirements. An import with missing names or broken links is rejected before anything is saved.</p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/admin/skills/export" className="inline-flex h-9 items-center gap-2 rounded-lg bg-surface px-3 text-sm font-medium shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2"><Download size={14} /> Export</a>
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-surface px-3 text-sm font-medium shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-surface-2">
            <Upload size={14} /> Import
            <input type="file" accept="application/json" className="sr-only" onChange={(e) => e.target.files?.[0] && void importFile(e.target.files[0])} />
          </label>
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-support font-semibold">Upkeep</h3>
        <p className="text-sm text-muted">Runs daily on its own: recomputes every profile so decay lands on its date, adds time-in-role evidence after 24 months, and retries any evidence write that was queued.</p>
        <Button variant="secondary" loading={busy === "maint"} onClick={() => act("maint", () => api("/api/admin/skills/maintenance", { body: {} }), "Upkeep done")}><Wrench size={14} /> Run now</Button>
      </section>

      <section className="space-y-3">
        <h3 className="text-support font-semibold">Approved certifications</h3>
        <p className="text-sm text-muted">Only these count as verified evidence. A placeholder list until the talent system is linked.</p>
        <ul className="card divide-y divide-line text-sm">
          {data.certifications.map((c) => (
            <li key={c.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5">
              <span>{c.name} <span className="text-muted">· {c.issuer}</span></span>
              <span className="text-muted">{data.skills.find((s) => s.id === c.skillId)?.name ?? c.skillId} P{c.level} · valid {c.validMonths} months</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
