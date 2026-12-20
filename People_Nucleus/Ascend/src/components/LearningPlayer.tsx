"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CircleCheck,
  Clock,
  ExternalLink,
  FileText,
  Info,
  NotebookPen,
  Sparkles,
  Target,
} from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  ErrorState,
  LinkButton,
  ModalityIcon,
  Progress,
  ProficiencyMeter,
  SaveButton,
  Spinner,
  Textarea,
  formatMinutes,
  useToast,
} from "./ui";
import { MODALITY_LABELS, PROFICIENCY_LABELS } from "@/lib/types";
import type { Competency, LearningPlan, ProficiencyLevel, Resource, ResourceProgress } from "@/lib/types";

/**
 * The learning player.
 *
 * Two kinds of content are handled honestly and differently:
 * - Content we host (practice briefs, on-the-job assignments, coaching) is
 *   rendered here in full and completion is real.
 * - Third-party content (courses, books, articles) is launched at the provider,
 *   because we cannot track inside someone else's platform. The player is
 *   explicit about that rather than pretending to observe progress it cannot see.
 */
export function LearningPlayer({
  resource,
  competency,
  progress,
  saved,
  plan,
  activityId,
  nextActivity,
}: {
  resource: Resource;
  competency?: Competency;
  progress?: ResourceProgress;
  saved: boolean;
  plan?: LearningPlan;
  activityId?: string;
  nextActivity?: {
    id: string;
    title: string;
    href: string;
    minutes: number;
    modality: string;
  };
}) {
  const router = useRouter();
  const toast = useToast();
  const [notes, setNotes] = useState(progress?.notes ?? "");
  const [notesDirty, setNotesDirty] = useState(false);
  const [isSaved, setIsSaved] = useState(saved);
  const [complete, setComplete] = useState((progress?.percent ?? 0) >= 100);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [launched, setLaunched] = useState(false);
  const openedAt = useRef<number | null>(null);

  const hosted = Boolean(resource.brief);
  const external = resource.url.startsWith("http");

  // Notes save on a debounce rather than on every keystroke.
  useEffect(() => {
    if (!notesDirty) return;
    const timer = window.setTimeout(async () => {
      await fetch("/api/library", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "note", resourceId: resource.id, note: notes }),
      }).catch(() => {});
      setNotesDirty(false);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [notes, notesDirty, resource.id]);

  async function toggleSave() {
    setIsSaved((s) => !s);
    await fetch("/api/library", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "toggle-save", resourceId: resource.id }),
    }).catch(() => setIsSaved(saved));
    router.refresh();
  }

  function launch() {
    setLaunched(true);
    openedAt.current = Date.now();
    window.open(resource.url, "_blank", "noreferrer,noopener");
  }

  async function markComplete() {
    setBusy(true);
    setError(null);
    // Credit the time actually spent on this screen where we can see it,
    // falling back to the catalogue estimate for content opened elsewhere.
    const observed = openedAt.current
      ? Math.round((Date.now() - openedAt.current) / 60000)
      : 0;
    const minutes = Math.max(observed, hosted ? Math.round(resource.minutes * 0.6) : resource.minutes);
    try {
      const res = await fetch("/api/library", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "complete",
          resourceId: resource.id,
          minutes,
          planId: plan?.id,
          activityId,
        }),
      });
      if (!res.ok) throw new Error();
      setComplete(true);
      toast.push({
        tone: "success",
        title: "Marked complete",
        body: plan ? "Your journey progress has been updated." : `${minutes} minutes recorded.`,
      });
      router.refresh();
    } catch {
      setError("We couldn't record that. Your notes are safe — try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-canvas">
      {/* ============================ Player bar ====================== */}
      <header className="sticky top-0 z-40 border-b border-line bg-surface/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1200px] items-center gap-3 px-4 sm:px-6">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => (plan ? router.push(`/plans/${plan.id}`) : router.push("/my-learning"))}
          >
            <ArrowLeft size={15} />
            <span className="hidden sm:inline">{plan ? "Journey" : "My Learning"}</span>
          </Button>

          <span className="hidden h-5 w-px bg-line sm:block" />

          <div className="min-w-0 flex-1">
            <p className="truncate text-support font-medium">{resource.title}</p>
            <p className="truncate text-label text-subtle">
              {MODALITY_LABELS[resource.modality]} · {resource.provider}
              {plan ? ` · ${plan.title}` : ""}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {complete ? (
              <Badge tone="success">
                <CircleCheck size={10} /> Complete
              </Badge>
            ) : null}
            <SaveButton saved={isSaved} onToggle={() => void toggleSave()} />
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1200px] px-4 py-6 pb-24 sm:px-6 lg:py-8">
        {error ? <ErrorState className="mb-5" description={error} onRetry={() => setError(null)} /> : null}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* ========================== Content ======================= */}
          <main className="min-w-0 space-y-5">
            <Card className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start gap-4">
                <ModalityIcon modality={resource.modality} size={44} />
                <div className="min-w-0 flex-1">
                  <h1 className="text-title leading-snug sm:text-title">{resource.title}</h1>
                  <p className="mt-1.5 text-support text-muted">{resource.provider}</p>
                </div>
              </div>

              <p className="mt-4 text-body leading-relaxed text-fg/85">{resource.summary}</p>

              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-4 text-support text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={13} className="text-subtle" />
                  <span className="tnum">{formatMinutes(resource.minutes)}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Target size={13} className="text-subtle" />
                  Levels {resource.levelBand[0]}–{resource.levelBand[1]}
                </span>
                <Badge tone={resource.access === "Free" ? "success" : "outline"} size="sm">
                  {resource.access === "Paid" && resource.cost
                    ? `PKR ${resource.cost.toLocaleString("en-PK")}`
                    : resource.access}
                </Badge>
                {resource.internal ? <Badge tone="brand" size="sm">Jazz internal</Badge> : null}
              </div>
            </Card>

            {/* Hosted content renders in full */}
            {hosted ? (
              <Card className="p-5 sm:p-7">
                <div className="mb-4 flex items-center gap-2">
                  <FileText size={14} className="text-subtle" />
                  <h2 className="text-body">Your brief</h2>
                </div>
                <div className="prose-brief">{resource.brief}</div>
                {!complete ? (
                  <Callout
                    tone="info"
                    className="mt-6"
                    icon={<Info size={15} />}
                    title="This is deliberate practice, not reading"
                  >
                    Work it on something real from your own job. Mark it complete once you have
                    actually done it — the point is the doing, and your coach adapts your journey
                    from what you finish.
                  </Callout>
                ) : null}
              </Card>
            ) : (
              /* Third-party content is launched, and we say so plainly */
              <Card className="p-5 sm:p-6">
                <h2 className="text-body">Open this at {resource.provider}</h2>
                <p className="mt-2 max-w-xl text-support leading-relaxed text-muted">
                  This content is hosted by the provider, so it opens in a new tab. We cannot see
                  your progress inside their platform — mark it complete here when you have
                  finished and the time will be recorded against your journey.
                </p>
                <div className="mt-5 flex flex-wrap gap-2.5">
                  <Button size="lg" onClick={launch} variant={launched ? "secondary" : "primary"}>
                    <ExternalLink size={15} />
                    {launched ? "Open again" : "Open the content"}
                  </Button>
                  {launched && !complete ? (
                    <Button size="lg" variant="primary" onClick={() => void markComplete()} loading={busy}>
                      <Check size={15} /> I've finished this
                    </Button>
                  ) : null}
                </div>
                {launched && !complete ? (
                  <p className="mt-3 text-label text-subtle">
                    Opened in a new tab. Come back here when you are done.
                  </p>
                ) : null}
              </Card>
            )}

            {/* Notes are genuinely persisted */}
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <NotebookPen size={14} className="text-subtle" />
                  <h2 className="text-body">Your notes</h2>
                </div>
                <span className="text-label text-subtle">
                  {notesDirty ? "Saving…" : notes ? "Saved" : "Saved automatically"}
                </span>
              </div>
              <Textarea
                rows={5}
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  setNotesDirty(true);
                }}
                placeholder="What did you take from this? What will you do differently this week?"
                aria-label="Your notes on this activity"
              />
              <p className="mt-2 text-label text-subtle">
                Notes stay on your record and are visible to you only.
              </p>
            </Card>
          </main>

          {/* ============================ Rail ======================== */}
          <aside className="space-y-5">
            {!complete ? (
              <Card variant="raised" className="p-5">
                <h2 className="text-body">Mark your progress</h2>
                <p className="mt-1.5 text-support leading-relaxed text-muted">
                  {hosted
                    ? "Completing this credits the time to your record and advances your journey."
                    : "Finished at the provider? Record it here."}
                </p>
                <Button block className="mt-4" onClick={() => void markComplete()} loading={busy}>
                  <Check size={15} /> Mark complete
                </Button>
                {progress && progress.percent > 0 ? (
                  <div className="mt-4">
                    <Progress value={progress.percent} size="sm" label="Progress" />
                    <p className="mt-1.5 text-label text-subtle">
                      {progress.percent}% recorded · {formatMinutes(progress.minutes)} spent
                    </p>
                  </div>
                ) : null}
              </Card>
            ) : (
              <Card variant="raised" className="p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-success-soft text-success">
                    <CircleCheck size={17} />
                  </span>
                  <div>
                    <p className="text-support font-medium">Completed</p>
                    <p className="text-label text-muted">Recorded on your learning record</p>
                  </div>
                </div>
                {nextActivity ? (
                  <>
                    <p className="mt-4 text-support text-muted">Next in your journey:</p>
                    <Link
                      href={nextActivity.href}
                      className="mt-2 block rounded-md bg-surface-2 p-3 shadow-[inset_0_0_0_1px_var(--line)] transition-colors hover:bg-sunken"
                    >
                      <p className="text-support font-medium">{nextActivity.title}</p>
                      <p className="tnum mt-0.5 text-label text-muted">
                        {nextActivity.modality} · {formatMinutes(nextActivity.minutes)}
                      </p>
                    </Link>
                    <LinkButton href={nextActivity.href} block className="mt-3">
                      Continue <ArrowRight size={15} />
                    </LinkButton>
                  </>
                ) : plan ? (
                  <LinkButton href={`/plans/${plan.id}`} block variant="secondary" className="mt-4">
                    Back to journey
                  </LinkButton>
                ) : (
                  <LinkButton href="/explore" block variant="secondary" className="mt-4">
                    Find something else
                  </LinkButton>
                )}
              </Card>
            )}

            {competency ? (
              <Card className="p-5">
                <p className="eyebrow mb-2.5">Develops</p>
                <Link
                  href={`/competencies/${competency.id}`}
                  className="text-body font-medium hover:text-brand"
                >
                  {competency.name}
                </Link>
                <p className="mt-2 text-support leading-relaxed text-muted">{competency.summary}</p>
                {plan ? (
                  <ProficiencyMeter
                    className="mt-4"
                    size="sm"
                    current={plan.gapAnalysis.find((g) => g.competencyId === competency.id)?.from}
                    target={plan.gapAnalysis.find((g) => g.competencyId === competency.id)?.to}
                  />
                ) : null}
              </Card>
            ) : null}

            {plan && activityId ? (
              <Card variant="ai" className="p-5">
                <div className="flex items-center gap-2">
                  <Sparkles size={13} className="text-ai" />
                  <span className="eyebrow text-ai">Why this is in your journey</span>
                </div>
                <p className="mt-2.5 text-support leading-relaxed text-fg/85">
                  {plan.weeks
                    .flatMap((w) => w.activities)
                    .find((a) => a.id === activityId)?.rationale ??
                    "Selected to close a gap your assessment identified."}
                </p>
                <p className="mt-3 text-label text-subtle">
                  Ask your coach for more from the sparkle in the header.
                </p>
              </Card>
            ) : null}

            <Card className="p-5">
              <p className="eyebrow mb-2.5 flex items-center gap-1.5">
                <BookOpen size={11} /> Resources
              </p>
              <ul className="space-y-2 text-support">
                <li>
                  <a
                    href={resource.url}
                    target={external ? "_blank" : undefined}
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1.5 text-brand hover:underline"
                  >
                    {external ? "Open at provider" : "Open content"}
                    {external ? <ExternalLink size={11} /> : null}
                  </a>
                </li>
                <li>
                  <Link href="/explore" className="text-muted hover:text-fg hover:underline">
                    Similar content in Explore
                  </Link>
                </li>
              </ul>
            </Card>
          </aside>
        </div>
      </div>
    </div>
  );
}
