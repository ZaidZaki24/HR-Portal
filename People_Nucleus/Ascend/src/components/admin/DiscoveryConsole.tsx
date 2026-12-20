"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ExternalLink,
  Globe,
  Radar,
  Trash2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  Field,
  Input,
  Select,
  Spinner,
  useToast,
} from "@/components/ui";
import { PROFICIENCY_FRAMEWORK } from "@/lib/types";
import type { Competency, ContentCandidate, ProficiencyLevel } from "@/lib/types";
import { LEVELS } from "@/lib/types";

export function DiscoveryConsole({
  competencies,
  initial,
  agentReady,
}: {
  competencies: Competency[];
  initial: ContentCandidate[];
  agentReady: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [candidates, setCandidates] = useState(initial);
  const [competencyId, setCompetencyId] = useState(competencies[0]?.id ?? "");
  const [levelFrom, setLevelFrom] = useState<ProficiencyLevel>(1);
  const [levelTo, setLevelTo] = useState<ProficiencyLevel>(3);
  const [providers, setProviders] = useState("");
  const [maxResults, setMaxResults] = useState(10);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const competencyName = (id: string) => competencies.find((c) => c.id === id)?.name ?? id;

  const run = async () => {
    setRunning(true);
    setNotice(null);
    try {
      const response = await fetch("/api/content/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          competencyId,
          levelFrom,
          levelTo,
          maxResults,
          preferredProviders: providers
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean),
        }),
      });
      const data = (await response.json()) as {
        created?: ContentCandidate[];
        candidates?: ContentCandidate[];
        notice?: string;
        error?: string;
      };
      if (!response.ok) {
        setNotice(data.error ?? "The search could not be run.");
        return;
      }
      if (data.candidates) setCandidates(data.candidates);
      if (data.notice) setNotice(data.notice);
      if (data.created?.length) {
        toast.push({
          tone: "success",
          title: `${data.created.length} candidate${data.created.length === 1 ? "" : "s"} found`,
          body: "Review each one before it enters the catalogue.",
        });
      }
    } catch {
      setNotice("The search did not come back. Try a narrower level band.");
    } finally {
      setRunning(false);
    }
  };

  const decide = async (candidate: ContentCandidate, decision: "approved" | "rejected") => {
    setBusyId(candidate.id);
    try {
      const response = await fetch("/api/content/discover", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: candidate.id, decision }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.push({ tone: "error", title: "That did not work", body: data.error });
        return;
      }
      setCandidates((prev) =>
        prev.map((c) => (c.id === candidate.id ? { ...c, status: decision } : c)),
      );
      toast.push({
        tone: "success",
        title: decision === "approved" ? "Added to the catalogue" : "Rejected",
        body:
          decision === "approved"
            ? `“${candidate.title}” is now available to the planner for ${competencyName(candidate.competencyIds[0])}.`
            : undefined,
      });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const [approvingAll, setApprovingAll] = useState(false);

  /** Approve every pending candidate in one action. */
  const approveAll = async () => {
    const toApprove = candidates.filter((c) => c.status === "pending");
    if (!toApprove.length || approvingAll) return;
    setApprovingAll(true);
    let ok = 0;
    try {
      // Sequential, not parallel: each approval writes the same candidates
      // file, and firing them at once would race the last-writer-wins store.
      for (const c of toApprove) {
        const response = await fetch("/api/content/discover", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: c.id, decision: "approved" }),
        });
        if (response.ok) {
          ok += 1;
          setCandidates((prev) =>
            prev.map((x) => (x.id === c.id ? { ...x, status: "approved" } : x)),
          );
        }
      }
      toast.push({
        tone: ok === toApprove.length ? "success" : "info",
        title: `${ok} added to the catalogue`,
        body:
          ok < toApprove.length
            ? `${toApprove.length - ok} could not be added — try those individually.`
            : "All are now available to the planner.",
      });
      router.refresh();
    } finally {
      setApprovingAll(false);
    }
  };

  const drop = async (candidate: ContentCandidate) => {
    setBusyId(candidate.id);
    await fetch("/api/content/discover", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: candidate.id }),
    });
    setCandidates((prev) => prev.filter((c) => c.id !== candidate.id));
    setBusyId(null);
  };

  const pending = candidates.filter((c) => c.status === "pending");
  const decided = candidates.filter((c) => c.status !== "pending");

  return (
    <div className="space-y-5">
      <Card variant="raised" className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <Radar size={15} className="text-ai" />
          <h2 className="text-body font-semibold">Run a discovery sweep</h2>
        </div>
        <p className="mb-4 text-support leading-relaxed text-muted">
          The agent searches the live web for content that develops one competency across a level
          band, then reports what the search results actually support — with the URLs it consulted.
          Nothing reaches the catalogue until you approve it.
        </p>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Competency" htmlFor="d-comp" className="lg:col-span-2">
            <Select
              id="d-comp"
              value={competencyId}
              onChange={(e) => setCompetencyId(e.target.value)}
            >
              {competencies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="From level" htmlFor="d-from">
            <Select
              id="d-from"
              value={levelFrom}
              onChange={(e) => {
                const v = Number(e.target.value) as ProficiencyLevel;
                setLevelFrom(v);
                if (v > levelTo) setLevelTo(v);
              }}
            >
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {PROFICIENCY_FRAMEWORK[l]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="To level" htmlFor="d-to">
            <Select
              id="d-to"
              value={levelTo}
              onChange={(e) => setLevelTo(Number(e.target.value) as ProficiencyLevel)}
            >
              {LEVELS
                .filter((l) => l >= levelFrom)
                .map((l) => (
                  <option key={l} value={l}>
                    {PROFICIENCY_FRAMEWORK[l]}
                  </option>
                ))}
            </Select>
          </Field>
          <Field
            label="Licensed providers"
            htmlFor="d-prov"
            hint="Comma-separated. The agent prefers these."
            optional
            className="lg:col-span-3"
          >
            <Input
              id="d-prov"
              value={providers}
              onChange={(e) => setProviders(e.target.value)}
              placeholder="Coursera, LinkedIn Learning, Harvard Business Review"
            />
          </Field>
          <Field label="How many" htmlFor="d-max">
            <Select
              id="d-max"
              value={maxResults}
              onChange={(e) => setMaxResults(Number(e.target.value))}
            >
              {[5, 10, 15].map((n) => (
                <option key={n} value={n}>
                  Up to {n} items
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={() => void run()} disabled={running || !agentReady || !competencyId}>
            {running ? <Spinner /> : <Globe size={14} />}
            {running ? "Searching the web…" : "Search for content"}
          </Button>
          {running ? (
            <span className="text-label text-muted">
              This takes 30–90 seconds — the agent runs several searches, then verifies what it
              found.
            </span>
          ) : null}
        </div>

        {!agentReady ? (
          <Callout tone="info" className="mt-4">
            Discovery is the one feature that needs a key beyond AWS: Bedrock does not provide
            web search. Set{" "}
            <code className="rounded bg-sunken px-1 py-0.5 text-label">ANTHROPIC_API_KEY</code> in{" "}
            <code className="rounded bg-sunken px-1 py-0.5 text-label">.env.local</code> to use
            Claude&rsquo;s own web search, or a search-provider key for the built-in crawler. Every
            item comes from a page that was actually read — discovery will not guess one.
            Everything else in the catalogue editor works without it.
          </Callout>
        ) : null}

        {notice ? (
          <Callout tone="warning" className="mt-4">
            {notice}
          </Callout>
        ) : null}
      </Card>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-support font-semibold uppercase tracking-[0.06em] text-muted">
            Awaiting review
            {pending.length ? <Badge tone="warning">{pending.length}</Badge> : null}
          </h2>
          {pending.length > 1 ? (
            <Button
              size="sm"
              onClick={() => void approveAll()}
              loading={approvingAll}
              disabled={approvingAll || busyId !== null}
            >
              {approvingAll ? <Spinner /> : <Check size={13} />} Approve all ({pending.length})
            </Button>
          ) : null}
        </div>
        {pending.length === 0 ? (
          <EmptyState
            compact
            icon={<Radar size={18} />}
            title="Nothing waiting on you"
            description="Run a sweep above and anything the agent finds will appear here for approval."
          />
        ) : (
          <div className="space-y-3">
            {pending.map((c) => (
              <CandidateCard
                key={c.id}
                candidate={c}
                competencyName={competencyName(c.competencyIds[0] ?? "")}
                busy={busyId === c.id}
                onApprove={() => void decide(c, "approved")}
                onReject={() => void decide(c, "rejected")}
              />
            ))}
          </div>
        )}
      </section>

      {decided.length ? (
        <section>
          <h2 className="mb-3 text-support font-semibold uppercase tracking-[0.06em] text-muted">
            Already decided
          </h2>
          <Card className="divide-y divide-rule-soft">
            {decided.map((c) => (
              <div key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                <Badge tone={c.status === "approved" ? "success" : "neutral"}>
                  {c.status === "approved" ? "In catalogue" : "Rejected"}
                </Badge>
                <span className="min-w-0 flex-1 truncate text-support">
                  {c.title}
                  <span className="text-subtle"> · {c.provider}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${c.title} from the review list`}
                  onClick={() => void drop(c)}
                  disabled={busyId === c.id}
                  className="rounded-md p-1.5 text-subtle hover:bg-sunken hover:text-fg"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </Card>
        </section>
      ) : null}
    </div>
  );
}

function CandidateCard({
  candidate,
  competencyName,
  busy,
  onApprove,
  onReject,
}: {
  candidate: ContentCandidate;
  competencyName: string;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const [showSources, setShowSources] = useState(false);

  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="neutral">{candidate.modality}</Badge>
            <Badge tone="neutral">{candidate.access}</Badge>
            <Badge tone="brand">
              Levels {candidate.levelBand[0]}–{candidate.levelBand[1]}
            </Badge>
            <span className="text-label text-subtle">{competencyName}</span>
          </div>
          <h3 className="mt-2 text-body font-semibold leading-snug">{candidate.title}</h3>
          <p className="mt-0.5 text-label text-muted">
            {candidate.provider} · {candidate.minutes} min
          </p>
          <p className="mt-2 text-support leading-relaxed text-fg/85">{candidate.summary}</p>
          <p className="mt-2 rounded-md bg-sunken px-3 py-2 text-support leading-relaxed text-muted">
            <span className="font-semibold text-fg">Why the agent proposed it. </span>
            {candidate.rationale}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-label">
            <a
              href={candidate.url}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-brand hover:underline"
            >
              Open the source <ExternalLink size={11} />
            </a>
            {candidate.sources.length ? (
              <button
                type="button"
                onClick={() => setShowSources((v) => !v)}
                className="text-muted underline-offset-2 hover:text-fg hover:underline"
              >
                {showSources ? "Hide" : `${candidate.sources.length} search results consulted`}
              </button>
            ) : null}
          </div>

          {showSources ? (
            <ul className="mt-2 space-y-1 rounded-md bg-sunken p-3">
              {candidate.sources.map((s) => (
                <li key={s} className="truncate text-label">
                  <a
                    href={s}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-muted hover:text-fg hover:underline"
                  >
                    {s}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="flex shrink-0 gap-2">
          <Button size="sm" onClick={onApprove} disabled={busy}>
            {busy ? <Spinner /> : <Check size={13} />} Approve
          </Button>
          <Button size="sm" variant="secondary" onClick={onReject} disabled={busy}>
            <X size={13} /> Reject
          </Button>
        </div>
      </div>
    </Card>
  );
}
