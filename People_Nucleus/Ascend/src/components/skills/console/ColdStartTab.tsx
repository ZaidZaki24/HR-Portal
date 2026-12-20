"use client";

import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { Check, Sparkles, X } from "lucide-react";
import { Badge, Button, Callout, Field, Input, Select, Skeleton, useToast } from "@/components/ui";
import type { Run } from "@/lib/skills/coldstart";
import { LEVEL_NAMES, SKILL_LEVELS, type Level } from "@/lib/skills/types";
import { api, shortDate } from "../shared";
import type { Overview } from "./SkillsConsole";

const STAGES: { id: Run["stage"]; label: string }[] = [
  { id: "export", label: "1 · Titles counted" },
  { id: "roles", label: "2 · Roles approved" },
  { id: "requirements", label: "3 · Requirements drafted" },
  { id: "merge", label: "4 · Merge pass" },
  { id: "review", label: "5 · Review new skills" },
  { id: "loaded", label: "6 · Loaded" },
];

/*
 * Cold start (layer S-37 to S-43, console S-48). AI proposes at every step;
 * nothing is created until the load, after a person has approved each piece.
 */
export function ColdStartTab({ data, reload }: { data: Overview; reload: () => Promise<void> }) {
  const toast = useToast();
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [tenant, setTenant] = useState(data.tenants[0]?.id ?? "jazz");
  const [depts, setDepts] = useState<{ department: string; people: string; titles: string }[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState("");

  const loadRuns = useCallback(async () => setRuns(await api<Run[]>("/api/admin/skills/coldstart")), []);
  useEffect(() => void loadRuns(), [loadRuns]);
  useEffect(() => {
    setChosen([]);
    api<typeof depts>(`/api/admin/skills/coldstart/departments?tenant=${tenant}`).then(setDepts).catch(() => setDepts([]));
  }, [tenant]);

  const step = async (label: string, path: string, body: unknown = {}) => {
    if (!run) return;
    setBusy(label);
    try {
      const next = await api<Run>(`/api/admin/skills/coldstart/${run.id}/${path}`, { body });
      setRun(next);
      if (next.stage === "loaded") await reload();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "That step failed" });
    } finally {
      setBusy("");
    }
  };

  const start = async () => {
    setBusy("start");
    try {
      const r = await api<Run>("/api/admin/skills/coldstart", { body: { tenantId: tenant, departments: chosen } });
      setRun(r);
      await loadRuns();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Could not start" });
    } finally {
      setBusy("");
    }
  };

  if (!runs) return <Skeleton height={220} />;

  if (!run) {
    return (
      <div className="space-y-5">
        <Callout tone="info">
          Builds roles and their skill requirements from the people record. Job titles that mean the same job are grouped
          into roles, each role gets 6–12 drafted skills, synonyms are merged, and new skills get level descriptors — all
          proposed by AI and approved by you before anything is created. Start with one department or a few.
        </Callout>
        <div className="card space-y-4 p-5">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Tenant">
              <Select value={tenant} onChange={(e) => setTenant(e.target.value)}>
                {data.tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </Field>
            <p className="text-sm text-muted">{chosen.length} department{chosen.length === 1 ? "" : "s"} chosen · {depts.filter((d) => chosen.includes(d.department)).reduce((s, d) => s + Number(d.titles), 0)} distinct titles</p>
          </div>
          <div className="max-h-72 overflow-y-auto rounded-lg shadow-[inset_0_0_0_1px_var(--line)]">
            {depts.length ? (
              <ul className="divide-y divide-line text-sm">
                {depts.map((d) => (
                  <li key={d.department || "(none)"}>
                    <label className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 hover:bg-sunken">
                      <span className="flex items-center gap-2">
                        <input type="checkbox" checked={chosen.includes(d.department)} onChange={(e) => setChosen(e.target.checked ? [...chosen, d.department] : chosen.filter((x) => x !== d.department))} />
                        {d.department || "(no department)"}
                      </span>
                      <span className="text-muted">{d.people} people · {d.titles} titles</span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-4 text-sm text-muted">Nobody with a job title in this tenant yet. Sync people from Teams first.</p>
            )}
          </div>
          <Button onClick={start} loading={busy === "start"} disabled={!chosen.length}>Count titles and start</Button>
        </div>
        {runs.length ? (
          <div className="space-y-2">
            <h3 className="text-support font-semibold">Earlier runs</h3>
            <ul className="card divide-y divide-line text-sm">
              {runs.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setRun(r)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-sunken">
                    <span>{r.id} · {r.tenantId} · {r.data.departments.join(", ")}</span>
                    <span className="text-muted">{STAGES.find((s) => s.id === r.stage)?.label} · {shortDate(r.updatedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    );
  }

  const d = run.data;
  const approved = d.proposals.filter((p) => p.status === "approved");
  const skillName = (id: string | null) => data.skills.find((s) => s.id === id)?.name ?? id;
  const stageIndex = STAGES.findIndex((s) => s.id === run.stage);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => { setRun(null); void loadRuns(); }}>← All runs</Button>
        <span className="text-sm text-muted">{run.id} · {run.tenantId} · {d.departments.join(", ")}</span>
      </div>
      <ol className="flex flex-wrap gap-2">
        {STAGES.map((s, i) => (
          <li key={s.id} className={clsx("rounded-full px-3 py-1 text-xs font-medium", i < stageIndex ? "bg-success-soft text-success" : i === stageIndex ? "bg-brand text-onbrand" : "bg-sunken text-muted")}>{s.label}</li>
        ))}
      </ol>

      {run.stage === "export" ? (
        <div className="card space-y-3 p-5">
          <p className="text-sm">{d.titles.length} distinct titles, {d.titles.reduce((s, t) => s + t.people, 0)} people.</p>
          <ul className="max-h-60 overflow-y-auto text-sm text-muted">
            {d.titles.slice(0, 200).map((t) => <li key={`${t.department}|${t.title}`}>{t.title} <span className="text-subtle">({t.people}) · {t.department}</span></li>)}
          </ul>
          <Button variant="ai" onClick={() => step("cluster", "cluster")} loading={busy === "cluster"}><Sparkles size={14} /> Group titles into roles</Button>
        </div>
      ) : null}

      {run.stage === "roles" ? (
        <RolesStep run={run} busy={busy} onSave={(edits) => step("roles", "roles", { edits })} onNext={() => step("draft", "draft")} />
      ) : null}

      {run.stage === "requirements" ? (
        <div className="space-y-4">
          {approved.map((p) => (
            <DraftEditor key={p.id} name={p.name} lines={d.drafts[p.id] ?? []} skillName={skillName} onSave={(lines) => step(`d-${p.id}`, "drafts", { proposalId: p.id, lines })} busy={busy === `d-${p.id}`} />
          ))}
          <Button variant="ai" onClick={() => step("merge", "merge")} loading={busy === "merge"}><Sparkles size={14} /> Run the merge pass</Button>
        </div>
      ) : null}

      {run.stage === "merge" ? (
        <div className="space-y-3">
          {d.merges.length ? (
            <ul className="space-y-2">
              {d.merges.map((m, i) => (
                <li key={i} className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                  <span><b>{m.keep}</b> ← {m.merge.join(", ")} <span className="block text-xs text-muted">{m.why}</span></span>
                  <span className="flex gap-2">
                    <Button size="sm" variant={m.status === "accepted" ? "primary" : "secondary"} onClick={() => step(`m${i}`, "merges", { decisions: [{ index: i, status: "accepted" }] })}><Check size={13} /> Accept</Button>
                    <Button size="sm" variant={m.status === "rejected" ? "primary" : "secondary"} onClick={() => step(`m${i}`, "merges", { decisions: [{ index: i, status: "rejected" }] })}><X size={13} /> Reject</Button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No synonyms found among the new skill names.</p>
          )}
          <Button variant="ai" onClick={() => step("describe", "describe")} loading={busy === "describe"} disabled={d.merges.some((m) => m.status === "proposed")}><Sparkles size={14} /> Write descriptors for new skills</Button>
        </div>
      ) : null}

      {run.stage === "review" ? (
        <div className="space-y-3">
          <Callout tone="info">Review each new skill before it goes on the list. Untick any you do not want; its requirement lines are dropped at load.</Callout>
          {d.newSkills.map((s) => (
            <div key={s.name} className={clsx("card space-y-2 p-4", !s.keep && "opacity-60")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" checked={s.keep} onChange={(e) => step(`s-${s.name}`, "skill", { name: s.name, patch: { keep: e.target.checked } })} /> {s.name}
                </label>
                <Select value={s.clusterId ?? ""} onChange={(e) => step(`s-${s.name}`, "skill", { name: s.name, patch: { clusterId: e.target.value || null } })} className="max-w-56" aria-label="Cluster">
                  <option value="">No cluster</option>
                  {data.clusters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </div>
              <p className="text-sm text-muted">{s.summary}</p>
              <ol className="grid gap-1 text-xs sm:grid-cols-5">
                {SKILL_LEVELS.map((n) => <li key={n} className="rounded bg-sunken p-2"><b>P{n} {LEVEL_NAMES[n as Level]}</b><br />{s.descriptors[String(n)]}</li>)}
              </ol>
            </div>
          ))}
          {!d.newSkills.length ? <p className="text-sm text-muted">Every drafted requirement matched a skill already on the list.</p> : null}
          <Button onClick={() => step("load", "load")} loading={busy === "load"}>Load roles and skills</Button>
        </div>
      ) : null}

      {run.stage === "loaded" && d.loaded ? (
        <Callout tone="success" title="Loaded">
          {d.loaded.roles} roles and {d.loaded.skills} new skills went live on {shortDate(d.loaded.at)}. {d.loaded.people} people were placed on a role by their title; their profiles now show the role&apos;s skills with no level until there is evidence.
        </Callout>
      ) : null}

      {d.log?.length ? (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">Run log</summary>
          <ul className="mt-2 space-y-0.5">{d.log.map((l, i) => <li key={i}>{shortDate(l.at)} · {l.step} · {l.detail}</li>)}</ul>
        </details>
      ) : null}
    </div>
  );
}

function RolesStep({ run, busy, onSave, onNext }: { run: Run; busy: string; onSave: (edits: unknown[]) => Promise<void>; onNext: () => Promise<void> }) {
  const [edits, setEdits] = useState<Record<string, { name?: string; status?: string; mergeInto?: string }>>({});
  const props = run.data.proposals;
  const approvedCount = props.filter((p) => (edits[p.id]?.status ?? p.status) === "approved").length;
  const save = async () => {
    await onSave(Object.entries(edits).map(([id, e]) => ({ id, ...e })));
    setEdits({});
  };
  return (
    <div className="space-y-3">
      <Callout tone="info">The HRBP&apos;s one screen: approve each proposed role, rename it, reject it, or fold it into another. Titles already mapped to a role are shown as such and left alone.</Callout>
      <ul className="space-y-2">
        {props.map((p) => {
          const e = edits[p.id] ?? {};
          const status = e.status ?? p.status;
          return (
            <li key={p.id} className="card grid items-center gap-3 p-3 sm:grid-cols-[1fr_auto]">
              <div className="min-w-0 space-y-1">
                <Input value={e.name ?? p.name} onChange={(x) => setEdits({ ...edits, [p.id]: { ...e, name: x.target.value } })} aria-label="Role name" />
                <p className="text-xs text-muted">{p.people} people · {p.department} · {p.titles.join(" · ")}</p>
                {p.existingRoleId ? <Badge size="sm" tone="outline">Already on role {p.existingRoleId}</Badge> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant={status === "approved" ? "primary" : "secondary"} onClick={() => setEdits({ ...edits, [p.id]: { ...e, status: "approved" } })}>Approve</Button>
                <Button size="sm" variant={status === "rejected" ? "primary" : "secondary"} onClick={() => setEdits({ ...edits, [p.id]: { ...e, status: "rejected" } })}>Reject</Button>
                <Select value={e.mergeInto ?? ""} onChange={(x) => setEdits({ ...edits, [p.id]: { ...e, mergeInto: x.target.value || undefined } })} className="max-w-44" aria-label="Fold into">
                  <option value="">Fold into…</option>
                  {props.filter((x) => x.id !== p.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={save} loading={busy === "roles"} disabled={!Object.keys(edits).length}>Save decisions</Button>
        <Button variant="ai" onClick={onNext} loading={busy === "draft"} disabled={Object.keys(edits).length > 0 || !approvedCount}><Sparkles size={14} /> Draft requirements for {approvedCount} role{approvedCount === 1 ? "" : "s"}</Button>
      </div>
    </div>
  );
}

function DraftEditor({
  name,
  lines,
  skillName,
  onSave,
  busy,
}: {
  name: string;
  lines: Run["data"]["drafts"][string];
  skillName: (id: string | null) => string | null;
  onSave: (lines: Run["data"]["drafts"][string]) => Promise<void>;
  busy: boolean;
}) {
  const [rows, setRows] = useState(lines);
  useEffect(() => setRows(lines), [lines]);
  const dirty = JSON.stringify(rows) !== JSON.stringify(lines);
  return (
    <div className="card space-y-2 p-4">
      <p className="font-semibold">{name} <span className="text-xs font-normal text-muted">draft — not used for anything until loaded</span></p>
      {rows.length ? (
        <ul className="space-y-1.5 text-sm">
          {rows.map((r, i) => (
            <li key={i} className={clsx("grid items-center gap-2 sm:grid-cols-[auto_1fr_80px_auto]", !r.keep && "opacity-50")}>
              <input type="checkbox" checked={r.keep} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, keep: e.target.checked } : x)))} aria-label="Keep" />
              <span>
                {r.existingSkillId ? <b>{skillName(r.existingSkillId)}</b> : <><b>{r.skillName}</b> <Badge size="sm" tone="ai">new</Badge></>}
                <span className="block text-xs text-muted">{r.why}</span>
              </span>
              <Select value={r.targetLevel} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, targetLevel: Number(e.target.value) as Level } : x)))} aria-label="Target">
                {SKILL_LEVELS.map((n) => <option key={n} value={n}>P{n}</option>)}
              </Select>
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={r.critical} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, critical: e.target.checked } : x)))} /> Critical</label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">The AI returned no draft for this role (AI may be switched off). Add requirements in Roles & requirements after loading.</p>
      )}
      {dirty ? <Button size="sm" variant="secondary" onClick={() => onSave(rows)} loading={busy}>Save edits</Button> : null}
    </div>
  );
}
