import { NextResponse } from "next/server";
import { mutateState } from "@/lib/store";
import { apiUser } from "@/lib/session";
import { badJson, readJson } from "@/lib/server/request";

const MAX_MINUTES_PER_REPORT = 240;

/**
 * Learner library actions: saving a resource for later, and recording progress
 * or notes from the learning player.
 */
export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<{
    action?: "toggle-save" | "progress" | "note" | "complete" | "dismiss-notification";
    resourceId?: string;
    /** 0..100 */
    percent?: number;
    minutes?: number;
    note?: string;
    planId?: string;
    activityId?: string;
    notificationId?: string;
  }>(request);
  if (!body) return badJson();

  const today = new Date().toISOString().slice(0, 10);
  // Minutes are self-reported by the page, so one report is capped at a
  // sitting's worth; anything that is not a number counts as nothing.
  const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const minutesIn = Math.min(MAX_MINUTES_PER_REPORT, Math.max(0, Math.round(finite(body.minutes) ?? 0)));
  const percentIn = finite(body.percent);
  if (body.resourceId !== undefined && typeof body.resourceId !== "string") {
    return NextResponse.json({ error: "resourceId must be a string." }, { status: 400 });
  }

  if (body.action === "toggle-save" && body.resourceId) {
    const state = await mutateState(user.id, (s) => {
      const id = body.resourceId!;
      s.saved = s.saved.includes(id) ? s.saved.filter((x) => x !== id) : [id, ...s.saved];
    });
    return NextResponse.json({ saved: state.saved });
  }

  if (body.action === "dismiss-notification" && body.notificationId) {
    const state = await mutateState(user.id, (s) => {
      if (!s.dismissedNotifications.includes(body.notificationId!)) {
        s.dismissedNotifications.push(body.notificationId!);
      }
    });
    return NextResponse.json({ dismissed: state.dismissedNotifications });
  }

  if (body.action === "note" && body.resourceId) {
    const state = await mutateState(user.id, (s) => {
      const existing = s.resourceProgress[body.resourceId!] ?? {
        percent: 0,
        minutes: 0,
        lastAt: today,
      };
      s.resourceProgress[body.resourceId!] = {
        ...existing,
        notes: typeof body.note === "string" ? body.note.slice(0, 5000) : "",
        lastAt: today,
      };
    });
    return NextResponse.json({ progress: state.resourceProgress[body.resourceId] });
  }

  if (body.action === "progress" && body.resourceId) {
    const state = await mutateState(user.id, (s) => {
      const existing = s.resourceProgress[body.resourceId!] ?? {
        percent: 0,
        minutes: 0,
        lastAt: today,
      };
      const minutes = minutesIn;
      s.resourceProgress[body.resourceId!] = {
        ...existing,
        percent: Math.max(existing.percent || 0, Math.min(100, percentIn ?? existing.percent ?? 0)),
        minutes: existing.minutes + minutes,
        lastAt: today,
      };
      if (minutes > 0) s.activity[today] = (s.activity[today] ?? 0) + minutes;

      const assigned = s.assigned.find((a) => a.resourceId === body.resourceId);
      if (assigned && assigned.status !== "complete") {
        assigned.status = "in-progress";
        assigned.progress = s.resourceProgress[body.resourceId!].percent;
      }
    });
    return NextResponse.json({ progress: state.resourceProgress[body.resourceId] });
  }

  if (body.action === "complete" && body.resourceId) {
    const state = await mutateState(user.id, (s) => {
      const id = body.resourceId!;
      const existing = s.resourceProgress[id] ?? { percent: 0, minutes: 0, lastAt: today };
      const credited = minutesIn;
      // Points are for finishing something, once — not for each repeat call.
      const firstTime = (existing.percent ?? 0) < 100 && !s.completed.some((c) => c.resourceId === id);
      s.resourceProgress[id] = {
        ...existing,
        percent: 100,
        minutes: existing.minutes + credited,
        lastAt: today,
      };

      if (!s.completed.some((c) => c.resourceId === id && c.completedAt === today)) {
        s.completed.unshift({
          resourceId: id,
          completedAt: today,
          minutes: existing.minutes + credited,
        });
      }
      if (credited > 0) s.activity[today] = (s.activity[today] ?? 0) + credited;
      if (firstTime) {
        s.profile.points += 10;
        s.profile.pointsThisMonth += 10;
      }

      const assigned = s.assigned.find((a) => a.resourceId === id);
      if (assigned) {
        assigned.status = "complete";
        assigned.progress = 100;
      }

      // Close the matching plan activity, or every activity pointing at this
      // resource when no specific activity was named.
      for (const plan of s.plans) {
        for (const week of plan.weeks) {
          for (const activity of week.activities) {
            const matches = body.activityId
              ? activity.id === body.activityId
              : activity.resourceId === id;
            if (matches) activity.status = "complete";
          }
        }
      }
    });
    return NextResponse.json({
      progress: state.resourceProgress[body.resourceId],
      completed: true,
    });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
