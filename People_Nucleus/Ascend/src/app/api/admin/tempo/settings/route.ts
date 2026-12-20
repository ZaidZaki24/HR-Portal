import { NextResponse } from "next/server";
import { apiAdmin } from "@/lib/session";
import { getTempoSettings, saveTempoSettings } from "@/lib/server/tempo";
import { badJson, readJson } from "@/lib/server/request";

/** PUT — the annual target, the audio cap, the auto-pause limit and the pass mark. */
export async function PUT(request: Request) {
  const admin = await apiAdmin();
  if (!admin) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const body = await readJson<Record<string, unknown>>(request);
  if (!body) return badJson();
  const current = await getTempoSettings();
  const num = (v: unknown, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const next = {
    annualTargetHours: num(body.annualTargetHours, 1, 500, current.annualTargetHours),
    audioCapPct: num(body.audioCapPct, 0.05, 1, current.audioCapPct),
    autoPauseMinutes: num(body.autoPauseMinutes, 5, 180, current.autoPauseMinutes),
    passMark: Math.round(num(body.passMark, 1, 3, current.passMark)),
  };
  await saveTempoSettings(next);
  return NextResponse.json({ settings: next });
}
