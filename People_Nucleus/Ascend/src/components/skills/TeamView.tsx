"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { AlertTriangle, ChevronDown, ClipboardList, Save } from "lucide-react";
import { Badge, Button, Callout, ErrorState, Field, Modal, Skeleton, Textarea, useToast } from "@/components/ui";
import { Metric, Page, PageIntro, Section, StickyActionBar } from "@/components/ui/layout";
import { LEVEL_NAMES, SKILL_LEVELS, type Level, type Person, type ProfileLine } from "@/lib/skills/types";
import { LevelRungs, LevelText, TierBadge, api } from "./shared";

interface Member {
  person: Person;
  role: { id: string; name: string } | null;
  confirmed: boolean;
  lines: ProfileLine[];
  verified: number;
  validated: number;
  declared: number;
  dueRemeasure: number;
  biggestGap: ProfileLine | null;
  plan: { title: string; done: number; total: number } | null;
  integrityFlag: boolean;
  openRequests: { id: string; skillIds: string[] }[];
  readOnly: boolean;
}

interface Data {
  direct: Member[];
  wider: Member[];
  gaps: { skillId: string; skillName: string; people: number; totalGap: number; content: number; critical: boolean }[];
}

type Pending = Record<string, { personId: string; skillId: string; level: number; reason: string; declared: number | null; name: string; skill: string }>;

/* The manager's team (v2.0 M-01 to M-07). */
export function TeamView() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>({});
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<Member | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setData(await api<Data>("/api/team"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your team could not be loaded.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  const items = Object.values(pending);
  const missingReason = items.filter((i) => i.declared && i.level < i.declared && !i.reason.trim());

  const save = async () => {
    setSaving(true);
    try {
      await api("/api/team", {
        body: { action: "validate", items: items.map((i) => ({ personId: i.personId, skillId: i.skillId, level: i.level, reason: i.reason || undefined })) },
      });
      toast.push({ tone: "success", title: `${items.length} validation${items.length === 1 ? "" : "s"} saved` });
      setPending({});
      await load();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Not saved" });
    } finally {
      setSaving(false);
    }
  };

  if (error) return <Page><ErrorState title="My team" description={error} onRetry={load} /></Page>;
  if (!data) return <Page className="space-y-4"><Skeleton height={96} /><Skeleton height={380} /></Page>;

  const confirmed = data.direct.filter((m) => m.confirmed).length;

  return (
    <Page width="wide" className="space-y-5">
      <PageIntro eyebrow="Manager" title="My team" description="Your direct reports' skills. Validate what you have seen them do, and ask for a measure where you are not sure." />

      <div className="card grid grid-cols-2 gap-x-6 gap-y-6 p-5 sm:grid-cols-4 sm:p-6">
        <Metric label="Direct reports" value={data.direct.length} />
        <Metric label="Profiles confirmed" value={confirmed} unit={`of ${data.direct.length}`} />
        <Metric label="Skills verified" value={data.direct.reduce((s, m) => s + m.verified, 0)} />
        <Metric label="Skills validated" value={data.direct.reduce((s, m) => s + m.validated, 0)} hint="By you" />
      </div>

      {!data.direct.length ? (
        <Callout tone="info">Nobody reports to you in the directory yet. When the people record lists your reports, they appear here.</Callout>
      ) : null}

      <Section title="Team members" description="Open a person to validate their skills. Lowering a level below what they declared needs a one-line reason they will see." bodyClassName="p-0">
        <ul className="divide-y divide-line">
          {data.direct.map((m) => (
            <MemberRow
              key={m.person.id}
              m={m}
              open={open === m.person.id}
              onToggle={() => setOpen(open === m.person.id ? null : m.person.id)}
              pending={pending}
              setPending={setPending}
              onAsk={() => setAsking(m)}
            />
          ))}
        </ul>
      </Section>

      {data.gaps.length ? (
        <Section title="Team gaps" description="Skills where the team is short of its role targets, and how much learning content exists for each.">
          <ul className="divide-y divide-line text-sm">
            {data.gaps.map((g) => (
              <li key={g.skillId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span className="font-medium">{g.skillName} {g.critical ? <Badge tone="danger" size="sm">Critical</Badge> : null}</span>
                <span className="text-muted">{g.people} {g.people === 1 ? "person" : "people"} short · {g.totalGap} level{g.totalGap === 1 ? "" : "s"} in total · {g.content ? `${g.content} learning items` : <span className="text-danger">no content yet</span>}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {data.wider.length ? (
        <Section title="Wider team (read only)" description="People who report to your reports. You can see their progress but not validate them.">
          <ul className="divide-y divide-line text-sm">
            {data.wider.map((m) => (
              <li key={m.person.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span><b>{m.person.name}</b> <span className="text-muted">· {m.role?.name ?? m.person.title}</span></span>
                <span className="text-muted">{m.verified} verified · {m.validated} validated · {m.declared} declared{m.biggestGap?.gap ? ` · biggest gap ${m.biggestGap.skillName}` : ""}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {items.length ? (
        <StickyActionBar>
          <p className="text-sm text-muted">
            {items.length} validation{items.length === 1 ? "" : "s"} ready
            {missingReason.length ? <span className="ml-2 text-danger">· {missingReason.length} need{missingReason.length === 1 ? "s" : ""} a reason</span> : null}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setPending({})}>Discard</Button>
            <Button onClick={save} loading={saving} disabled={missingReason.length > 0}><Save size={15} /> Save validations</Button>
          </div>
        </StickyActionBar>
      ) : null}

      <AskModal member={asking} onClose={() => setAsking(null)} onDone={() => { setAsking(null); toast.push({ tone: "success", title: "Request sent; it shows on their Today" }); void load(); }} />
    </Page>
  );
}

function MemberRow({
  m,
  open,
  onToggle,
  pending,
  setPending,
  onAsk,
}: {
  m: Member;
  open: boolean;
  onToggle: () => void;
  pending: Pending;
  setPending: React.Dispatch<React.SetStateAction<Pending>>;
  onAsk: () => void;
}) {
  const [focus, setFocus] = useState<string | null>(null);
  const lines = m.lines.filter((l) => l.required);
  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3.5">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 basis-60 items-center gap-2 text-left">
          <ChevronDown size={15} className={clsx("shrink-0 text-muted transition-transform", open && "rotate-180")} />
          <span className="min-w-0">
            <span className="block truncate font-medium">{m.person.name}</span>
            <span className="block truncate text-xs text-muted">{m.role?.name ?? (m.person.title || "No role set")}</span>
          </span>
        </button>
        <span className="w-28">{m.confirmed ? <Badge tone="success" size="sm">Confirmed</Badge> : <Badge tone="warning" size="sm">Not confirmed</Badge>}</span>
        <span className="w-44 text-xs text-muted">{m.verified} verified · {m.validated} validated · {m.declared} declared</span>
        <span className="w-44 truncate text-xs">{m.biggestGap?.gap ? <>Biggest gap: <b>{m.biggestGap.skillName}</b> (−{m.biggestGap.gap})</> : <span className="text-muted">No gap</span>}</span>
        <span className="w-32 text-xs text-muted">{m.plan ? `Plan ${m.plan.done}/${m.plan.total}` : "No plan"}</span>
        <span className="flex w-20 justify-end gap-1">
          {m.integrityFlag ? <span title="Latest sitting ended for integrity" className="text-danger"><AlertTriangle size={15} /></span> : null}
          {m.openRequests.length ? <Badge tone="info" size="sm">Asked</Badge> : null}
        </span>
      </div>
      {open ? (
        <div className="space-y-3 bg-sunken/40 px-5 py-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted">Pick a level to validate it. The team&apos;s spread for a skill shows beside it.</p>
            <Button size="sm" variant="secondary" onClick={onAsk}><ClipboardList size={14} /> Request a measure</Button>
          </div>
          {lines.length ? (
            <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
              <ul className="divide-y divide-line rounded-lg bg-surface shadow-[inset_0_0_0_1px_var(--line)]">
                {lines.map((l) => {
                  const key = `${m.person.id}|${l.skillId}`;
                  const p = pending[key];
                  return (
                    <li key={l.skillId} className={clsx("flex flex-wrap items-center gap-3 px-4 py-3", focus === l.skillId && "bg-brand-soft/40")}>
                      <span className="min-w-0 flex-1 basis-44">
                        <span className="block font-medium">{l.skillName}{l.critical ? <span className="ml-2 text-xs text-danger">Critical</span> : null}</span>
                        <span className="text-xs text-muted">Declared {l.declaredLevel ? `P${l.declaredLevel}` : "—"} · target {l.target ? `P${l.target}` : "—"}</span>
                      </span>
                      <LevelRungs level={l.level} target={l.target} />
                      <span className="w-20 text-sm"><LevelText level={l.level} /></span>
                      <TierBadge tier={l.tier} />
                      <select
                        aria-label={`Validate ${l.skillName}`}
                        className="h-8 rounded-md bg-surface px-2 text-sm shadow-[inset_0_0_0_1px_var(--line-strong)]"
                        value={p?.level ?? ""}
                        onFocus={() => setFocus(l.skillId)}
                        onChange={(e) => {
                          const level = Number(e.target.value);
                          setFocus(l.skillId);
                          setPending((prev) => {
                            const next = { ...prev };
                            if (!level) delete next[key];
                            else next[key] = { personId: m.person.id, skillId: l.skillId, level, reason: prev[key]?.reason ?? "", declared: l.declaredLevel, name: m.person.name, skill: l.skillName };
                            return next;
                          });
                        }}
                      >
                        <option value="">Validate…</option>
                        {SKILL_LEVELS.map((n) => <option key={n} value={n}>P{n} {LEVEL_NAMES[n as Level]}</option>)}
                      </select>
                      {p && l.declaredLevel && p.level < l.declaredLevel ? (
                        <input
                          className="h-8 w-full rounded-md bg-surface px-2 text-sm shadow-[inset_0_0_0_1px_var(--danger)]"
                          placeholder={`Why lower than their P${l.declaredLevel}? They will see this.`}
                          value={p.reason}
                          onChange={(e) => setPending((prev) => ({ ...prev, [key]: { ...prev[key], reason: e.target.value } }))}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <Distribution skillId={focus} personId={m.person.id} lines={lines} />
            </div>
          ) : (
            <p className="text-sm text-muted">This person has no role with skills yet.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}

/* S-33: the level spread for the skill being validated, so inflation shows before it is saved. */
function Distribution({ skillId, personId, lines }: { skillId: string | null; personId: string; lines: ProfileLine[] }) {
  const [d, setD] = useState<{ organisation: Record<string, number>; role: Record<string, number> | null; team: Record<string, number> | null; target: number | null } | null>(null);
  useEffect(() => {
    if (!skillId) return;
    let live = true;
    api<typeof d>(`/api/team?distribution=${encodeURIComponent(skillId)}&person=${encodeURIComponent(personId)}`).then((x) => live && setD(x)).catch(() => {});
    return () => {
      live = false;
    };
  }, [skillId, personId]);
  const name = useMemo(() => lines.find((l) => l.skillId === skillId)?.skillName, [lines, skillId]);
  if (!skillId || !d) {
    return <div className="rounded-lg bg-surface p-4 text-sm text-muted shadow-[inset_0_0_0_1px_var(--line)]">Choose a level on a skill to see how the team and the organisation are spread on it.</div>;
  }
  const bars = (label: string, dist: Record<string, number> | null) => {
    if (!dist) return null;
    const total = Object.values(dist).reduce((s, n) => s + n, 0);
    return (
      <div>
        <p className="mb-1 text-xs font-medium">{label} <span className="text-muted">({total})</span></p>
        <div className="space-y-1">
          {SKILL_LEVELS.map((n) => (
            <div key={n} className="flex items-center gap-2 text-xs">
              <span className={clsx("w-6", d.target === n && "font-bold text-gold")}>P{n}</span>
              <span className="h-2 flex-1 rounded bg-sunken">
                <span className="block h-2 rounded bg-brand" style={{ width: total ? `${(dist[String(n)] / total) * 100}%` : 0 }} />
              </span>
              <span className="w-6 text-right tabular-nums text-muted">{dist[String(n)]}</span>
            </div>
          ))}
        </div>
      </div>
    );
  };
  return (
    <div className="space-y-4 rounded-lg bg-surface p-4 shadow-[inset_0_0_0_1px_var(--line)]">
      <p className="text-sm font-semibold">{name}: validated and verified levels</p>
      {bars("Your team", d.team)}
      {bars("Same role", d.role)}
      {bars("Organisation", d.organisation)}
      {d.target ? <p className="text-xs text-gold">Role target P{d.target}</p> : null}
    </div>
  );
}

function AskModal({ member, onClose, onDone }: { member: Member | null; onClose: () => void; onDone: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setChosen([]);
    setNote("");
    setError(null);
  }, [member]);
  if (!member) return null;
  const send = async () => {
    setBusy(true);
    try {
      await api("/api/team", { body: { action: "request-measure", personId: member.person.id, skillIds: chosen, note } });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not sent");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Ask ${member.person.name} to measure`}
      description="They will see your note on their Today. The request closes when a sitting measures every skill you name."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={send} loading={busy} disabled={!chosen.length}>Send</Button></>}
    >
      <div className="space-y-4">
        <fieldset className="grid gap-1.5">
          {member.lines.filter((l) => l.required).map((l) => (
            <label key={l.skillId} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={chosen.includes(l.skillId)} onChange={(e) => setChosen((c) => (e.target.checked ? [...c, l.skillId] : c.filter((x) => x !== l.skillId)))} />
              {l.skillName} <span className="text-muted">({l.tier ?? "no evidence"})</span>
            </label>
          ))}
        </fieldset>
        <Field label="Why" optional><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Before we staff you on the fraud-model project." /></Field>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </Modal>
  );
}
