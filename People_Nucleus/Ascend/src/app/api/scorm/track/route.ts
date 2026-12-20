import { NextResponse } from "next/server";
import { getScormPackages, getState, mutateState } from "@/lib/store";
import { apiUser } from "@/lib/session";
import type { ScormTrack } from "@/lib/types";
import { badJson, readJson } from "@/lib/server/request";

/** Minutes credited when a SCO reports completion without a usable session time. */
const DEFAULT_CREDIT_MINUTES = 30;

/**
 * The most one run-time write may credit. Vendor packages report wild
 * session_time when a tab is left open overnight or the device clock jumps, and
 * a single write claiming a day of learning is always a bug, never a fact.
 */
const MAX_CREDIT_PER_WRITE = 240;

const num = (v: string | undefined) => {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** Parses SCORM 1.2 `HHHH:MM:SS.SS` and SCORM 2004 ISO-8601 `PT1H30M` durations. */
function durationToMinutes(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const iso = raw.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/i);
  if (iso && (iso[1] || iso[2] || iso[3] || iso[4])) {
    const [, d, h, m, s] = iso;
    return (
      Number(d ?? 0) * 1440 + Number(h ?? 0) * 60 + Number(m ?? 0) + Number(s ?? 0) / 60
    );
  }
  const hms = raw.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (hms) {
    const [, h, m, s] = hms;
    return Number(h) * 60 + Number(m) + Number(s) / 60;
  }
  return undefined;
}

/** Collapses the 1.2 and 2004 status models into one learner-facing status. */
function normaliseStatus(cmi: Record<string, string>): string {
  const legacy = cmi["cmi.core.lesson_status"];
  if (legacy) return legacy;
  const completion = cmi["cmi.completion_status"];
  const success = cmi["cmi.success_status"];
  if (success === "passed" || success === "failed") return success;
  return completion || "unknown";
}

const isComplete = (status: string) =>
  status === "completed" || status === "passed";

export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<{
    packageId?: string;
    cmi?: Record<string, string>;
    reason?: "init" | "commit" | "terminate";
  }>(request);
  if (!body) return badJson();

  const packageId = body.packageId;
  // The CMI model is strings throughout; anything else from the page is dropped.
  const cmi: Record<string, string> = Object.fromEntries(
    Object.entries(body.cmi && typeof body.cmi === "object" ? body.cmi : {}).filter(([, v]) => typeof v === "string"),
  );
  if (!packageId) {
    return NextResponse.json({ error: "Missing packageId." }, { status: 400 });
  }

  const packages = await getScormPackages();
  const pkg = packages.find((p) => p.id === packageId);
  if (!pkg) return NextResponse.json({ error: "No such package." }, { status: 404 });

  const status = normaliseStatus(cmi);
  const scaled = num(cmi["cmi.score.scaled"]);
  const raw = num(cmi["cmi.core.score.raw"]) ?? num(cmi["cmi.score.raw"]);
  const max = num(cmi["cmi.core.score.max"]) ?? num(cmi["cmi.score.max"]);


  const track: ScormTrack = {
    packageId,
    // Placeholder: the real count is computed inside the state mutation below,
    // where the read and the write are atomic.
    attempts: 0,
    lessonStatus: status,
    scoreRaw: raw ?? (scaled !== undefined ? Math.round(scaled * 100) : undefined),
    scoreMax: max ?? (scaled !== undefined ? 100 : undefined),
    totalTime: cmi["cmi.core.total_time"] ?? cmi["cmi.total_time"],
    location: cmi["cmi.core.lesson_location"] ?? cmi["cmi.location"],
    suspendData: cmi["cmi.suspend_data"],
    cmi,
    updatedAt: new Date().toISOString(),
  };

  /*
   * cmi.core.session_time is the time elapsed in THIS session so far — a
   * running total, not an increment. A SCO commits every few seconds, so
   * adding the reported figure on each write credits the whole session again
   * every time: one real session reported 24 hours of session_time (a tab left
   * open) and inflated a single day to 735,626 minutes.
   *
   * So credit the DELTA against what this session has already been credited,
   * and reset that baseline when a new attempt initialises, because
   * session_time restarts with the attempt.
   */
  const reported = durationToMinutes(cmi["cmi.core.session_time"] ?? cmi["cmi.session_time"]);
  let newlyComplete = false;

  const saved = await mutateState(user.id, (s) => {
    const prior = s.scormTracks[packageId];
    // Decided here, inside the learner's queue: a course fires commit and
    // terminate together, and both must not see "not yet complete". A package
    // earns its points and its completion record once.
    newlyComplete = isComplete(status) && !prior?.completedAt && !isComplete(prior?.lessonStatus ?? "");
    const isNewAttempt = body.reason === "init";
    const alreadyCredited = isNewAttempt ? 0 : (prior?.creditedMinutes ?? 0);

    let credited = 0;
    let creditedMinutes = alreadyCredited;

    if (reported !== undefined) {
      // Clamped in both directions: never negative (a course that resets its
      // own clock must not subtract), and never more than one sitting per
      // write, because a single implausible jump is a vendor bug rather than
      // learning that happened.
      credited = Math.min(MAX_CREDIT_PER_WRITE, Math.max(0, Math.round(reported - alreadyCredited)));
      // The watermark is what the course REPORTED, not what we paid out. Moving
      // it by the clamped payment instead leaves it lagging, so a course that
      // repeats the same implausible session_time gets paid the ceiling again
      // on every commit until the watermark catches up.
      creditedMinutes = Math.max(alreadyCredited, Math.round(reported));
    } else if (newlyComplete && alreadyCredited === 0) {
      // Completion with no usable duration is worth crediting once, not on
      // every subsequent commit.
      credited = DEFAULT_CREDIT_MINUTES;
      creditedMinutes = DEFAULT_CREDIT_MINUTES;
    }

    // An attempt is counted when the course initialises the run-time, which is
    // the only point at which we know a learner actually opened it. Reading the
    // previous value here keeps the increment safe against the near-simultaneous
    // initialise / commit / terminate calls a SCO makes.
    s.scormTracks[packageId] = {
      ...track,
      attempts: (prior?.attempts ?? 0) + (isNewAttempt ? 1 : 0),
      creditedMinutes,
      completedAt: prior?.completedAt ?? (newlyComplete ? new Date().toISOString() : undefined),
    };

    const today = new Date().toISOString().slice(0, 10);
    if (credited > 0) {
      s.activity[today] = (s.activity[today] ?? 0) + credited;
    }

    if (!newlyComplete) return;

    s.profile.points += 25;
    s.profile.pointsThisMonth += 25;
    s.completed.unshift({
      resourceId: `scorm-${packageId}`,
      completedAt: today,
      // What this session actually earned, after clamping — not the raw figure
      // the course reported.
      minutes: Math.max(1, Math.round(creditedMinutes || DEFAULT_CREDIT_MINUTES)),
    });

    // Completion reported by the course closes the matching plan activities,
    // so tracked SCORM progress and the personalised plan stay in step.
    for (const plan of s.plans) {
      for (const week of plan.weeks) {
        for (const activity of week.activities) {
          if (activity.scormPackageId === packageId && activity.status !== "complete") {
            activity.status = "complete";
          }
        }
      }
    }

    for (const assigned of s.assigned) {
      if (assigned.resourceId === `scorm-${packageId}`) {
        assigned.status = "complete";
        assigned.progress = 100;
      }
    }
  });

  return NextResponse.json({ ok: true, track: saved.scormTracks[packageId], newlyComplete });
}

/** GET /api/scorm/track?packageId=... — resume data for the player. */
export async function GET(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const url = new URL(request.url);
  const packageId = url.searchParams.get("packageId");
  if (!packageId) return NextResponse.json({ error: "Missing packageId." }, { status: 400 });
  const state = await getState(user.id);
  return NextResponse.json({ track: state.scormTracks[packageId] ?? null });
}
