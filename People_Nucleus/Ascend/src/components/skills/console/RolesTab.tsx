"use client";

import { useEffect, useState } from "react";
import { History, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Callout, Drawer, Field, Input, Select, Textarea, useToast } from "@/components/ui";
import type { Role } from "@/lib/skills/types";
import { SKILL_LEVELS } from "@/lib/skills/types";
import { api, shortDate } from "../shared";
import type { Overview } from "./SkillsConsole";

const MAX = 15;

type Req = { skillId: string; targetLevel: number; critical: boolean; weight: number };

/* S-47: roles, their directory titles and their requirements (S-06 to S-08). */
export function RolesTab({ data, reload }: { data: Overview; reload: () => Promise<void> }) {
  const [tenant, setTenant] = useState(data.tenants[0]?.id ?? "jazz");
  const [editing, setEditing] = useState<Role | "new" | null>(null);
  const roles = data.roles.filter((r) => r.tenantId === tenant);
  const name = (id: string) => data.skills.find((s) => s.id === id)?.name ?? id;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Tenant">
          <Select value={tenant} onChange={(e) => setTenant(e.target.value)}>
            {data.tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        <Button onClick={() => setEditing("new")}><Plus size={15} /> New role</Button>
      </div>
      {roles.length ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {roles.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setEditing(r)} className="card w-full p-4 text-left transition-shadow hover:shadow-md">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{r.name}</span>
                  <span className="flex gap-1.5">
                    <Badge size="sm" tone={r.status === "active" ? "success" : "neutral"}>{r.status}</Badge>
                    <Badge size="sm" tone="outline">{r.holders ?? 0} people</Badge>
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted">{[r.department, r.jobFamily, r.gradeBand].filter(Boolean).join(" · ") || "—"}</p>
                <p className="mt-2 text-sm">
                  {r.requirements.length
                    ? r.requirements.map((q) => `${name(q.skillId)} P${q.targetLevel}${q.critical ? "*" : ""}`).join(" · ")
                    : <span className="text-danger">No requirements yet</span>}
                </p>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No roles in this tenant yet. Create one, or build them with Cold start.</p>
      )}
      <RoleEditor role={editing} tenant={tenant} data={data} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />
    </div>
  );
}

function RoleEditor({ role, tenant, data, onClose, onSaved }: { role: Role | "new" | null; tenant: string; data: Overview; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const existing = role && role !== "new" ? role : null;
  const [f, setF] = useState({ name: "", department: "", division: "", jobFamily: "", gradeBand: "", titles: "", description: "", status: "active" });
  const [reqs, setReqs] = useState<Req[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [asOf, setAsOf] = useState("");
  const [replay, setReplay] = useState<Role | null>(null);

  useEffect(() => {
    if (!role) return;
    setReplay(null);
    setAsOf("");
    setReason("");
    if (role === "new") {
      setF({ name: "", department: "", division: "", jobFamily: "", gradeBand: "", titles: "", description: "", status: "active" });
      setReqs([]);
      return;
    }
    setF({ name: role.name, department: role.department, division: role.division, jobFamily: role.jobFamily, gradeBand: role.gradeBand, titles: role.titles.join(", "), description: role.description, status: role.status });
    setReqs(role.requirements.map((q) => ({ skillId: q.skillId, targetLevel: q.targetLevel, critical: q.critical, weight: q.weight })));
  }, [role]);

  const active = data.skills.filter((s) => s.status === "active");
  const save = async () => {
    setBusy("save");
    try {
      const saved = await api<Role>("/api/admin/skills/roles", {
        body: { id: existing?.id, tenantId: existing?.tenantId ?? tenant, ...f, titles: f.titles.split(",").map((t) => t.trim()).filter(Boolean) },
      });
      await api(`/api/admin/skills/roles/${saved.id}/requirements`, { body: { requirements: reqs.filter((r) => r.skillId), reason } });
      toast.push({ tone: "success", title: "Role saved", body: "Requirement changes take effect today; earlier dates still replay the old ones." });
      await onSaved();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Not saved" });
    } finally {
      setBusy("");
    }
  };
  const retire = async () => {
    if (!existing) return;
    setBusy("retire");
    try {
      await api(`/api/admin/skills/roles/${existing.id}/delete`, { body: {} });
      toast.push({ tone: "success", title: "Role retired" });
      await onSaved();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Not retired" });
    } finally {
      setBusy("");
    }
  };
  const loadReplay = async () => {
    if (!existing || !asOf) return;
    setReplay(await api<Role>(`/api/admin/skills/role/${existing.id}?asOf=${encodeURIComponent(new Date(asOf).toISOString())}`));
  };

  return (
    <Drawer open={Boolean(role)} onClose={onClose} width={640} title={existing ? existing.name : "New role"} subtitle={existing ? `${existing.id} · ${existing.holders ?? 0} people hold it` : "A role is one distinct job, not one job title."}>
      <div className="space-y-4">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Department"><Input value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} /></Field>
          <Field label="Division"><Input value={f.division} onChange={(e) => setF({ ...f, division: e.target.value })} /></Field>
          <Field label="Job family"><Input value={f.jobFamily} onChange={(e) => setF({ ...f, jobFamily: e.target.value })} /></Field>
          <Field label="Grade band"><Input value={f.gradeBand} onChange={(e) => setF({ ...f, gradeBand: e.target.value })} /></Field>
        </div>
        <Field label="Directory titles" hint="Comma separated. Anyone synced with one of these titles lands on this role."><Textarea rows={2} value={f.titles} onChange={(e) => setF({ ...f, titles: e.target.value })} /></Field>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Requirements <span className="font-normal text-muted">({reqs.length}/{MAX})</span></p>
            <Button size="sm" variant="secondary" disabled={reqs.length >= MAX} onClick={() => setReqs([...reqs, { skillId: "", targetLevel: 3, critical: false, weight: 1 }])}><Plus size={13} /> Add skill</Button>
          </div>
          <ul className="space-y-2">
            {reqs.map((q, i) => (
              <li key={i} className="grid grid-cols-[1fr_84px_auto_72px_auto] items-center gap-2">
                <Select value={q.skillId} onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, skillId: e.target.value } : x)))} aria-label="Skill">
                  <option value="">Choose a skill…</option>
                  {active.map((s) => <option key={s.id} value={s.id} disabled={reqs.some((x, j) => j !== i && x.skillId === s.id)}>{s.name}</option>)}
                </Select>
                <Select value={q.targetLevel} onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, targetLevel: Number(e.target.value) } : x)))} aria-label="Target">
                  {SKILL_LEVELS.map((n) => <option key={n} value={n}>P{n}</option>)}
                </Select>
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={q.critical} onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, critical: e.target.checked } : x)))} /> Critical</label>
                <Input type="number" step="0.1" min="0.1" max="10" value={q.weight} aria-label="Weight" onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)))} />
                <button type="button" aria-label="Remove" className="text-muted hover:text-danger" onClick={() => setReqs(reqs.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
              </li>
            ))}
          </ul>
          <Field label="Why this change" optional hint="Kept with the change. Department head proposes; P&O reviews."><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={save} loading={busy === "save"} disabled={!f.name.trim()}>Save role</Button>
          {existing && existing.status === "active" ? <Button variant="danger" onClick={retire} loading={busy === "retire"}>Retire role</Button> : null}
        </div>

        {existing ? (
          <div className="space-y-2 border-t border-line pt-4">
            <p className="flex items-center gap-2 text-sm font-semibold"><History size={14} /> Read as of a date</p>
            <div className="flex gap-2">
              <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="max-w-44" />
              <Button size="sm" variant="secondary" onClick={loadReplay} disabled={!asOf}>Show</Button>
            </div>
            {replay ? (
              <Callout tone="info" title={`Requirements on ${shortDate(asOf)}`}>
                {replay.requirements.length
                  ? replay.requirements.map((q) => `${data.skills.find((s) => s.id === q.skillId)?.name ?? q.skillId} P${q.targetLevel}${q.critical ? " (critical)" : ""}`).join(" · ")
                  : "None at that date."}
              </Callout>
            ) : null}
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
