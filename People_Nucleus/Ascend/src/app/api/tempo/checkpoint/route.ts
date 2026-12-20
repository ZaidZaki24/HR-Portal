import { NextResponse } from "next/server";
import { apiUser } from "@/lib/session";
import { checkpointFor, getTempoTracks, gradeCheckpoint } from "@/lib/server/tempo";
import { getState } from "@/lib/store";
import { badJson, readJson } from "@/lib/server/request";

// Writing the questions is one AI call.
export const maxDuration = 60;

async function trackFor(id: string | null) {
  const tracks = await getTempoTracks();
  return tracks.find((t) => t.id === id && !t.hidden);
}

/** GET /api/tempo/checkpoint?trackId= — the questions, without the answers. */
export async function GET(request: Request) {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const track = await trackFor(new URL(request.url).searchParams.get("trackId"));
  if (!track) return NextResponse.json({ error: "No such title." }, { status: 404 });
  // The checkpoint verifies listening, so it opens once the title is finished.
  const progress = (await getState(user.id)).tempo?.progress[track.id];
  if (!progress?.completed) {
    return NextResponse.json({ error: "Finish listening to this title before its checkpoint." }, { status: 409 });
  }
  const quiz = await checkpointFor(user.id, track);
  return NextResponse.json({ questions: quiz.map(({ question, options }) => ({ question, options })) });
}

/** POST /api/tempo/checkpoint { trackId, answers, note, tryMonday } — grade it. */
export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const body = await readJson<{ trackId?: string; answers?: number[]; note?: string; tryMonday?: string }>(request);
  if (!body) return badJson();
  const track = await trackFor(body.trackId ?? null);
  if (!track) return NextResponse.json({ error: "No such title." }, { status: 404 });
  if (!Array.isArray(body.answers)) return NextResponse.json({ error: "Answer the questions first." }, { status: 400 });
  const graded = await gradeCheckpoint(user.id, track, { answers: body.answers, note: body.note, tryMonday: body.tryMonday });
  if (!graded.ok) return NextResponse.json({ error: graded.error }, { status: 409 });
  const { ok: _ok, ...result } = graded;
  return NextResponse.json(result);
}
