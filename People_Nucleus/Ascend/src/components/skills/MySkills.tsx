"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { Award, ChevronDown, ClipboardCheck, MessageSquarePlus, RefreshCw, Target } from "lucide-react";
import { Badge, Button, Callout, ErrorState, Field, Input, LinkButton, Modal, Select, Skeleton, Textarea, useToast } from "@/components/ui";
import { Metric, Page, PageIntro, Section } from "@/components/ui/layout";
import { KIND_LABEL, SKILL_LEVELS, levelLabel, type Evidence, type ProfileLine, type SkillRequest } from "@/lib/skills/types";
import { DescriptorPicker, LevelRungs, LevelText, TierBadge, api, shortDate } from "./shared";

interface Data {
  person: { name: string; profileConfirmedAt: string | null };
  role: { name: string } | null;
  lines: (ProfileLine & { evidence: Evidence[] })[];
  confirmed: boolean;
  requests: SkillRequest[];
  certifications: { id: string; name: string; issuer: string; skillId: string; level: number }[];
  measureRequests: { id: string; managerName: string; skillIds: string[]; note: string; createdAt: string }[];
}

/* My skills (v2.0 C-36 to C-41): one row per skill, folded detail. */
export function MySkills() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [certifying, setCertifying] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setData(await api<Data>("/api/me/skills"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your skills could not be loaded.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (error) return <Page><ErrorState title="My skills" description={error} onRetry={load} /></Page>;
  if (!data) return <Page className="space-y-4"><Skeleton height={96} /><Skeleton height={380} /></Page>;

  const required = data.lines.filter((l) => l.required);
  const count = (t: string) => data.lines.filter((l) => l.tier === t).length;
  const due = data.lines.filter((l) => l.remeasureDue);
  const nameOf = (id: string) => data.lines.find((l) => l.skillId === id)?.skillName ?? id;

  return (
    <Page width="wide" className="space-y-5">
      <PageIntro
        eyebrow="Capability"
        title="My skills"
        description={data.role ? `Measured against what ${/^[aeiou]/i.test(data.role.name) ? "an" : "a"} ${data.role.name} needs.` : "No role is set for you yet, so no targets show."}
        actions={
          data.confirmed ? (
            <LinkButton href="/assessments">
              <Target size={15} /> Measure my skills
            </LinkButton>
          ) : (
            <LinkButton href="/skills/confirm">
              <ClipboardCheck size={15} /> Confirm your skills
            </LinkButton>
          )
        }
      />

      {!data.confirmed ? (
        <Callout tone="warning" title="Confirm your skills to get started">
          We have drafted your skills from your role and learning history. Check each one and pick the level that fits — it
          takes a few minutes. Assessment opens once you have confirmed.{" "}
          <Link href="/skills/confirm" className="font-semibold underline">Confirm now</Link>
        </Callout>
      ) : null}

      {data.measureRequests.map((m) => (
        <Callout key={m.id} tone="info" title={`${m.managerName} asked you to measure ${m.skillIds.map(nameOf).join(", ")}`}>
          {m.note || "No note added."} <Link href="/assessments" className="font-semibold underline">Start a sitting</Link>
        </Callout>
      ))}

      <div className="card grid grid-cols-2 gap-x-6 gap-y-6 p-5 sm:grid-cols-4 sm:p-6">
        <Metric label="Verified" value={count("verified")} unit={`of ${required.length}`} hint="Measured by assessment, checkpoint or certificate" />
        <Metric label="Validated" value={count("validated")} hint="Set by your manager" />
        <Metric label="Declared" value={count("declared")} hint="Your own claim" />
        <Metric label="Due to re-measure" value={due.length} hint="Verified over 18 months ago" />
      </div>

      <Section
        title="Your skills"
        description="Critical skills first, then the biggest gaps. Open a row for the level descriptions and every piece of evidence."
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setCertifying(true)}>
              <Award size={14} /> Add a certification
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setRequesting(true)}>
              <MessageSquarePlus size={14} /> Request a skill
            </Button>
          </div>
        }
        bodyClassName="p-0"
      >
        {data.lines.length ? (
          <ul className="divide-y divide-line">
            {data.lines.map((l) => (
              <SkillRow key={l.skillId} line={l} open={open === l.skillId} onToggle={() => setOpen(open === l.skillId ? null : l.skillId)} confirmed={data.confirmed} onChanged={load} />
            ))}
          </ul>
        ) : (
          <p className="p-6 text-sm text-muted">Nothing here yet. When your role is set, its skills appear with no level until there is evidence.</p>
        )}
      </Section>

      {data.requests.length ? (
        <Section title="Skills you asked for" description="The list owner decides within ten working days.">
          <ul className="space-y-3 text-sm">
            {data.requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{r.name}</p>
                  <p className="text-muted">{r.reply ?? r.reason}</p>
                </div>
                <Badge tone={r.status === "open" ? "warning" : r.status === "declined" ? "neutral" : "success"}>{r.status}</Badge>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <RequestModal open={requesting} onClose={() => setRequesting(false)} onDone={() => { setRequesting(false); toast.push({ tone: "success", title: "Request sent to the list owner" }); void load(); }} />
      <CertModal open={certifying} certifications={data.certifications} nameOf={nameOf} onClose={() => setCertifying(false)} onDone={() => { setCertifying(false); toast.push({ tone: "success", title: "Certification added as verified evidence" }); void load(); }} />
    </Page>
  );
}

function SkillRow({
  line: l,
  open,
  onToggle,
  confirmed,
  onChanged,
}: {
  line: ProfileLine & { evidence: Evidence[] };
  open: boolean;
  onToggle: () => void;
  confirmed: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [level, setLevel] = useState<number | null>(l.declaredLevel);
  const [saving, setSaving] = useState(false);
  const toast = useToast();

  const next =
    l.remeasureDue ? (
      <LinkButton size="sm" variant="secondary" href={`/assessments?skill=${l.skillId}`}><RefreshCw size={13} /> Re-measure</LinkButton>
    ) : l.tier !== "verified" && l.required && confirmed ? (
      <LinkButton size="sm" variant="secondary" href={`/assessments?skill=${l.skillId}`}>Measure</LinkButton>
    ) : null;

  const declare = async () => {
    if (!level) return;
    setSaving(true);
    try {
      await api("/api/me/skills", { body: { action: "declare", skillId: l.skillId, level } });
      toast.push({ tone: "success", title: `Your claim for ${l.skillName} is now P${level}` });
      setEditing(false);
      onChanged();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Not saved" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <li>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 basis-56 items-center gap-2 text-left">
          <ChevronDown size={15} className={clsx("shrink-0 text-muted transition-transform", open && "rotate-180")} />
          <span className="min-w-0">
            <span className="block truncate font-medium">{l.skillName}</span>
            <span className="block text-xs text-muted">
              {l.clusterName}
              {l.critical ? <span className="ml-2 font-semibold text-danger">Critical</span> : null}
              {!l.required ? <span className="ml-2">Not on your role</span> : null}
            </span>
          </span>
        </button>
        <span className="flex items-center gap-3">
          <LevelRungs level={l.level} target={l.target} />
          <span className="w-24 text-sm"><LevelText level={l.level} /></span>
        </span>
        <span className="w-28"><TierBadge tier={l.tier} /></span>
        <span className="w-24 text-sm text-muted">
          {l.target ? <>Target <b className="text-fg">P{l.target}</b>{l.gap ? <span className="ml-1 text-danger">−{l.gap}</span> : null}</> : "—"}
        </span>
        <span className="hidden w-28 text-xs text-muted md:block">{l.lastEvidenceAt ? shortDate(l.lastEvidenceAt) : "No evidence"}</span>
        <span className="w-28 text-right">{l.remeasureDue ? <Badge tone="warning" size="sm" className="mr-2">Due</Badge> : null}{next}</span>
      </div>

      {open ? (
        <div className="grid gap-6 bg-sunken/40 px-5 py-5 lg:grid-cols-2">
          <div className="space-y-3">
            <h4 className="text-sm font-semibold">Levels for this skill</h4>
            {editing ? (
              <>
                <DescriptorPicker name={`declare-${l.skillId}`} descriptors={l.descriptors} value={level} onChange={setLevel} target={l.target} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={declare} loading={saving} disabled={!level}>Save my claim</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
                </div>
              </>
            ) : (
              <>
                <ol className="space-y-1.5 text-sm">
                  {SKILL_LEVELS.map((n) => (
                    <li key={n} className={clsx("rounded-md px-2.5 py-1.5", l.level === n && "bg-brand-soft")}>
                      <b>{levelLabel(n)}</b>
                      {l.target === n ? <span className="ml-2 text-xs text-gold">Role target</span> : null}
                      <span className="block text-muted">{l.descriptors[String(n)] ?? "—"}</span>
                    </li>
                  ))}
                </ol>
                {confirmed ? (
                  <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                    Change my own claim{l.declaredLevel ? ` (now P${l.declaredLevel})` : ""}
                  </Button>
                ) : null}
              </>
            )}
            {l.subSkills.length ? (
              <p className="text-xs text-muted">Sub-skills: {l.subSkills.join(" · ")}</p>
            ) : null}
          </div>
          <div className="space-y-3">
            <h4 className="text-sm font-semibold">Evidence</h4>
            {l.evidence.length ? (
              <ul className="space-y-2 text-sm">
                {l.evidence.map((e) => (
                  <li key={e.id} className={clsx("rounded-md bg-surface px-3 py-2 shadow-[inset_0_0_0_1px_var(--line)]", e.supersededBy && "opacity-50")}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{KIND_LABEL[e.kind]}</span>
                      <span className="text-xs text-muted">{shortDate(e.observedAt)}</span>
                    </div>
                    <p className="text-muted">
                      {e.level ? `P${e.level}` : `+${e.confidenceDelta} confidence`}
                      {e.actorName ? ` · by ${e.actorName}` : e.actor.startsWith("system:") ? ` · ${e.actor.slice(7)}` : ""}
                      {e.detail?.atHire ? " · at hire" : ""}
                      {e.supersededBy ? " · corrected" : ""}
                    </p>
                    {e.reason ? <p className="mt-1 text-xs">Reason: {e.reason}</p> : null}
                    {e.note ? <p className="mt-1 text-xs">{e.note}</p> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No evidence yet. Declare it, ask your manager to validate it, or measure it.</p>
            )}
            {l.tier ? <p className="text-xs text-muted">Confidence {l.confidence}/100{l.decayAt ? ` · this level holds its tier until ${shortDate(l.decayAt)}` : ""}</p> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

function RequestModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/me/skills", { body: { action: "request", name, reason } });
      setName("");
      setReason("");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not sent");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Request a skill"
      description="Skills cannot be typed in freely. Name the one that is missing and say why; the list owner adds it, points you to an existing one, or replies."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={send} loading={busy} disabled={!name.trim() || !reason.trim()}>Send request</Button></>}
    >
      <div className="space-y-4">
        <Field label="Skill"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Graph databases" /></Field>
        <Field label="Why you need it" hint="One line."><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </Modal>
  );
}

function CertModal({
  open,
  onClose,
  onDone,
  certifications,
  nameOf,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  certifications: Data["certifications"];
  nameOf: (id: string) => string;
}) {
  const [id, setId] = useState("");
  const [issued, setIssued] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/me/skills", { body: { action: "certification", certificationId: id, issuedOn: issued } });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not added");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a certification"
      description="Only certifications on the approved list count. Each verifies one skill at a set level and expires on its own date."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={send} loading={busy} disabled={!id}>Add</Button></>}
    >
      <div className="space-y-4">
        <Field label="Certification">
          <Select value={id} onChange={(e) => setId(e.target.value)}>
            <option value="">Choose…</option>
            {certifications.map((c) => (
              <option key={c.id} value={c.id}>{c.name} — {nameOf(c.skillId)} P{c.level}</option>
            ))}
          </Select>
        </Field>
        <Field label="Issued on"><Input type="date" value={issued} onChange={(e) => setIssued(e.target.value)} /></Field>
        <p className="text-xs text-muted">The approved list is a placeholder until the talent system is linked.</p>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </div>
    </Modal>
  );
}
