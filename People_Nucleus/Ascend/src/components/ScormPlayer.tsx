"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  CircleCheck,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  Save,
  Sparkles,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  ErrorState,
  KeyValue,
  LinkButton,
  Progress,
  Spinner,
  useToast,
} from "./ui";
import { installScormApi } from "@/lib/scorm-runtime";
import type { RuntimeLogEntry } from "@/lib/scorm-runtime";
import type { LearningPlan, ScormPackage, ScormTrack } from "@/lib/types";

type Phase = "installing" | "loading" | "ready" | "failed";

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "outline"> = {
  completed: "success",
  passed: "success",
  failed: "danger",
  incomplete: "warning",
  browsed: "outline",
  "not attempted": "outline",
  unknown: "outline",
};

const WATCH_12 = [
  ["cmi.core.lesson_status", "Lesson status"],
  ["cmi.core.score.raw", "Score"],
  ["cmi.core.lesson_location", "Bookmark"],
  ["cmi.core.session_time", "Session time"],
  ["cmi.core.total_time", "Total time"],
  ["cmi.core.entry", "Entry"],
] as const;

const WATCH_2004 = [
  ["cmi.completion_status", "Completion"],
  ["cmi.success_status", "Success"],
  ["cmi.score.scaled", "Score (scaled)"],
  ["cmi.score.raw", "Score"],
  ["cmi.progress_measure", "Progress"],
  ["cmi.location", "Bookmark"],
  ["cmi.total_time", "Total time"],
] as const;

export function ScormPlayer({
  pkg,
  track,
  learnerId,
  learnerName,
  launchUrl,
  plan,
  activityId,
  nextActivity,
}: {
  pkg: ScormPackage;
  track: ScormTrack | null;
  learnerId: string;
  learnerName: string;
  launchUrl: string;
  plan?: LearningPlan;
  activityId?: string;
  nextActivity?: { title: string; href: string; minutes: number } | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [cmi, setCmi] = useState<Record<string, string>>(track?.cmi ?? {});
  const [log, setLog] = useState<RuntimeLogEntry[]>([]);
  const [phase, setPhase] = useState<Phase>("installing");
  // The iframe must not exist until the run-time API is on the window: a SCO
  // resolves its LMS during its own load, and if the bridge is not there yet it
  // gives up and never reports anything.
  const [installed, setInstalled] = useState(false);
  const [theatre, setTheatre] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(track?.updatedAt ?? null);
  const [saveError, setSaveError] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const loadTimer = useRef<number | null>(null);

  const watch = pkg.version === "1.2" ? WATCH_12 : WATCH_2004;
  const resuming = Boolean(track?.location || track?.suspendData);

  const status = useMemo(() => {
    if (pkg.version === "1.2") return cmi["cmi.core.lesson_status"] ?? "not attempted";
    const success = cmi["cmi.success_status"];
    if (success === "passed" || success === "failed") return success;
    return cmi["cmi.completion_status"] ?? "not attempted";
  }, [cmi, pkg.version]);

  const complete = status === "completed" || status === "passed";
  const scorePercent =
    track?.scoreRaw !== undefined && track.scoreMax
      ? Math.round((track.scoreRaw / track.scoreMax) * 100)
      : undefined;

  /* --------------------- Install the API bridge -------------------- */
  // Must happen before the iframe loads: the SCO walks window.parent looking
  // for `API` (1.2) or `API_1484_11` (2004) during its own initialisation.
  useEffect(() => {
    const persist = async (
      snapshot: Record<string, string>,
      reason: "init" | "commit" | "terminate",
    ) => {
      setSaving(true);
      setSaveError(false);
      try {
        const res = await fetch("/api/scorm/track", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ packageId: pkg.id, cmi: snapshot, reason }),
        });
        if (!res.ok) throw new Error();
        const data = (await res.json()) as { newlyComplete?: boolean };
        setSavedAt(new Date().toISOString());
        if (data.newlyComplete) {
          setJustCompleted(true);
          toast.push({
            tone: "success",
            title: "Course completed",
            body: plan
              ? "Your journey has been updated with this completion."
              : "Recorded on your learning record.",
          });
          router.refresh();
        }
      } catch {
        // The course keeps running; the next commit retries. The learner is
        // told, because a silent tracking failure is worse than a visible one.
        setSaveError(true);
      } finally {
        setSaving(false);
      }
    };

    const { uninstall } = installScormApi(window, {
      version: pkg.version,
      learnerId,
      learnerName,
      masteryScore: pkg.masteryScore,
      initial: track?.cmi,
      onPersist: (snapshot, reason) => void persist(snapshot, reason),
      onLog: (entry) => setLog((prev) => [...prev.slice(-299), entry]),
      onChange: setCmi,
    });

    setInstalled(true);
    setPhase("loading");

    // If the SCO never loads, say so rather than showing a blank frame forever.
    loadTimer.current = window.setTimeout(() => {
      setPhase((p) => (p === "loading" ? "failed" : p));
    }, 20000);

    const flush = () => {
      const api = (window as unknown as Record<string, unknown>).API as
        | Record<string, (...a: string[]) => string>
        | undefined;
      api?.LMSCommit?.("");
    };
    window.addEventListener("pagehide", flush);

    return () => {
      window.removeEventListener("pagehide", flush);
      if (loadTimer.current) window.clearTimeout(loadTimer.current);
      uninstall();
    };
    // Installed once per package; learner identity does not change mid-session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pkg.id]);

  const onFrameLoad = useCallback(() => {
    if (loadTimer.current) window.clearTimeout(loadTimer.current);
    setPhase("ready");
  }, []);

  const relaunch = () => {
    setLog([]);
    setPhase("loading");
    if (frameRef.current) frameRef.current.src = launchUrl;
  };

  return (
    <div className="min-h-screen bg-canvas">
      {/* ============================ Player bar ====================== */}
      <header className="sticky top-0 z-40 border-b border-line bg-surface/90 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-3 px-4 sm:px-6">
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
            <p className="truncate text-support font-medium">{pkg.title}</p>
            <p className="truncate text-label text-subtle">
              SCORM {pkg.version} · {pkg.scos.length} learning object
              {pkg.scos.length === 1 ? "" : "s"}
              {track?.attempts ? ` · attempt ${track.attempts}` : ""}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Badge tone={STATUS_TONE[status] ?? "outline"}>
              {complete ? <CircleCheck size={10} /> : null} {status}
            </Badge>
            {saveError ? (
              <span className="hidden items-center gap-1.5 text-label text-danger sm:flex">
                <TriangleAlert size={11} /> not saved
              </span>
            ) : saving ? (
              <span className="hidden items-center gap-1.5 text-label text-subtle sm:flex">
                <Spinner size={11} /> saving
              </span>
            ) : savedAt ? (
              <span className="hidden items-center gap-1.5 text-label text-subtle sm:flex">
                <Save size={11} /> saved {savedAt.slice(11, 16)}
              </span>
            ) : null}
            <Button variant="ghost" size="sm" onClick={relaunch}>
              <RotateCcw size={14} />
              <span className="hidden md:inline">Relaunch</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setTheatre((t) => !t)}>
              {theatre ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span className="hidden md:inline">{theatre ? "Exit wide" : "Wide"}</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1400px] px-4 py-5 pb-24 sm:px-6 lg:py-6">
        {/* Resume notice, only when there is something to resume */}
        {resuming && phase !== "failed" && !justCompleted ? (
          <Callout
            tone="info"
            className="mb-4"
            icon={<BookmarkCheck size={15} />}
            title="Resuming where you left off"
          >
            Your bookmark{track?.location ? ` (${track.location})` : ""} and saved answers were sent
            back to the course. If it opens at the start, use the course&rsquo;s own navigation —
            some packages ignore the resume signal.
          </Callout>
        ) : null}

        {justCompleted ? (
          <Callout
            tone="success"
            className="mb-4"
            icon={<CircleCheck size={15} />}
            title="Course complete"
            action={
              nextActivity ? (
                <LinkButton href={nextActivity.href} size="sm">
                  Next: {nextActivity.title} <ArrowRight size={14} />
                </LinkButton>
              ) : plan ? (
                <LinkButton href={`/plans/${plan.id}`} size="sm" variant="secondary">
                  Back to your journey
                </LinkButton>
              ) : undefined
            }
          >
            {scorePercent !== undefined
              ? `Reported with a score of ${scorePercent}%. `
              : "Completion reported by the course. "}
            {plan
              ? "The matching activity in your journey has been closed automatically."
              : "It has been added to your learning record."}
          </Callout>
        ) : null}

        <div className={clsx("grid gap-5", theatre ? "grid-cols-1" : "lg:grid-cols-[1fr_312px]")}>
          {/* ============================ Stage ======================= */}
          <div className="min-w-0">
            <Card className="relative overflow-hidden p-0">
              {phase === "failed" ? (
                <div className="p-6">
                  <ErrorState
                    title="This course didn't load"
                    description="The package is on the platform but its launch file did not open. It may be an incomplete export, or it may depend on something outside the package."
                    detail={`Launch file: ${pkg.launchHref}\nPackage: ${pkg.id} (SCORM ${pkg.version}, ${pkg.fileCount} files)`}
                    onRetry={relaunch}
                  />
                </div>
              ) : (
                <>
                  {phase !== "ready" ? (
                    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-surface">
                      <Spinner size={20} className="text-brand" />
                      <p className="text-support text-muted">
                        {phase === "installing"
                          ? "Installing the SCORM run-time…"
                          : "Loading course content…"}
                      </p>
                    </div>
                  ) : null}
                  {installed ? (
                    <iframe
                      ref={frameRef}
                      src={launchUrl}
                      title={pkg.title}
                      onLoad={onFrameLoad}
                      className="scorm-stage block w-full rounded-lg"
                      style={{ height: theatre ? "82vh" : "min(72vh, 660px)" }}
                      // Same-origin access is required: the SCO reaches the API
                      // bridge through window.parent. Everything else authoring
                      // tools commonly need is allowed explicitly.
                      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-presentation"
                      allow="autoplay; fullscreen"
                    />
                  ) : (
                    <div style={{ height: theatre ? "82vh" : "min(72vh, 660px)" }} />
                  )}
                </>
              )}
            </Card>

            {saveError ? (
              <ErrorState
                className="mt-4"
                compact
                title="Progress isn't being saved"
                description="The course is still running, and it will retry on its next save. If this persists, note where you are and relaunch."
                onRetry={() => setSaveError(false)}
              />
            ) : null}
          </div>

          {/* ============================= Rail ======================= */}
          {!theatre ? (
            <aside className="space-y-5">
              <Card className="p-5">
                <div className="mb-3 flex items-center gap-2">
                  <Activity size={12} className="text-subtle" />
                  <span className="eyebrow">Live tracking</span>
                </div>
                {scorePercent !== undefined ? (
                  <div className="mb-4">
                    <div className="flex items-baseline justify-between">
                      <span className="text-support text-muted">Score</span>
                      <span className="tnum text-body font-semibold">{scorePercent}%</span>
                    </div>
                    <Progress
                      value={scorePercent}
                      size="sm"
                      className="mt-1.5"
                      tone={
                        pkg.masteryScore && scorePercent < pkg.masteryScore ? "brand" : "success"
                      }
                      label="Course score"
                    />
                    {pkg.masteryScore ? (
                      <p className="mt-1.5 text-label text-subtle">
                        Mastery threshold {pkg.masteryScore}%
                        {scorePercent < pkg.masteryScore
                          ? " — your coach will add reinforcement."
                          : " — passed."}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                <dl className="divide-y divide-rule-soft">
                  {watch.map(([key, label]) => (
                    <KeyValue
                      key={key}
                      label={label}
                      value={
                        cmi[key] ? (
                          <span className="tnum break-all">{cmi[key]}</span>
                        ) : (
                          <span className="text-subtle">—</span>
                        )
                      }
                    />
                  ))}
                </dl>
                {cmi["cmi.suspend_data"] ? (
                  <p className="mt-3 border-t border-line pt-3 text-label text-subtle">
                    {cmi["cmi.suspend_data"].length} characters of suspend data stored — this course
                    will resume where you leave it.
                  </p>
                ) : null}
              </Card>

              {plan && activityId ? (
                <Card variant="ai" className="p-5">
                  <div className="flex items-center gap-2">
                    <Sparkles size={13} className="text-ai" />
                    <span className="eyebrow text-ai">In your journey</span>
                  </div>
                  <p className="mt-2.5 text-support leading-relaxed text-fg/85">
                    {plan.weeks
                      .flatMap((w) => w.activities)
                      .find((a) => a.id === activityId)?.rationale ??
                      "Scheduled to close a gap your assessment identified."}
                  </p>
                  <LinkButton
                    href={`/plans/${plan.id}`}
                    variant="secondary"
                    size="sm"
                    block
                    className="mt-3.5"
                  >
                    View journey
                  </LinkButton>
                </Card>
              ) : null}

              <Card className="p-5">
                <div className="mb-3 flex items-center gap-2">
                  <Layers size={12} className="text-subtle" />
                  <span className="eyebrow">Course structure</span>
                </div>
                <ol className="space-y-2">
                  {pkg.scos.map((sco, i) => (
                    <li key={`${sco.identifier}-${i}`} className="flex gap-2.5">
                      <span className="tnum mt-[3px] text-label text-subtle">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-support">{sco.title}</span>
                        <span className="block truncate font-mono text-label text-subtle">
                          {sco.href}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
                <p className="mt-3 border-t border-line pt-3 text-label text-subtle">
                  Navigation between objects is handled by the course itself.
                </p>
              </Card>

              <Card className="p-5">
                <button
                  onClick={() => setShowLog((s) => !s)}
                  aria-expanded={showLog}
                  className="flex w-full items-center justify-between"
                >
                  <span className="eyebrow flex items-center gap-1.5">
                    <Terminal size={11} /> Run-time log
                  </span>
                  <span className="tnum text-label text-subtle">{log.length}</span>
                </button>
                {showLog ? (
                  <div className="scroll-y mt-3 max-h-64 rounded-md bg-sunken p-2.5 font-mono text-label leading-relaxed">
                    {log.length === 0 ? (
                      <p className="text-subtle">Nothing yet. Calls appear as the course runs.</p>
                    ) : (
                      log
                        .slice()
                        .reverse()
                        .map((entry, i) => (
                          <div
                            key={`${entry.at}-${i}`}
                            className={clsx(
                              "border-b border-line/60 py-1 last:border-0",
                              entry.error ? "text-danger" : "text-muted",
                            )}
                          >
                            <span className="text-fg">{entry.call}</span>
                            {entry.detail ? ` (${entry.detail})` : ""} → {entry.result || '""'}
                            {entry.error ? ` [err ${entry.error}]` : ""}
                          </div>
                        ))
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-label leading-relaxed text-muted">
                    Every call the course makes to the LMS is recorded here — useful when validating
                    a vendor package.
                  </p>
                )}
              </Card>

              <p className="px-1 text-label leading-relaxed text-subtle">
                Managed in{" "}
                <Link href="/admin" className="underline underline-offset-2 hover:text-fg">
                  Framework admin
                </Link>
                .
              </p>
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}
