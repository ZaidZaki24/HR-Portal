import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { apiAdmin } from "@/lib/session";
import { deleteMedia, getTempoTracks, saveTempoTracks, storeMedia } from "@/lib/server/tempo";
import { TEMPO_LEVELS, type TempoLeader, type TempoLevel, type TempoTrack } from "@/lib/tempo";
import { badJson, readJson } from "@/lib/server/request";

// Audio uploads can be large.
export const maxDuration = 300;

const list = (v: FormDataEntryValue | null | unknown) =>
  String(v ?? "")
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
/** One entry per line — for sentences, which contain commas. */
const lines = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
const level = (v: unknown, fallback: TempoLevel): TempoLevel =>
  TEMPO_LEVELS.includes(v as TempoLevel) ? (v as TempoLevel) : fallback;

function leaderFrom(get: (k: string) => unknown, voiceNoteUrl?: string | null, avatar?: string | null): TempoLeader | null {
  const name = String(get("leaderName") ?? "").trim();
  if (!name) return null;
  return {
    name,
    role: String(get("leaderRole") ?? "").trim(),
    quote: String(get("leaderQuote") ?? "").trim(),
    avatar: avatar ?? null,
    voiceNoteUrl: voiceNoteUrl ?? null,
    rating: 4.9,
    recommendedFor: list(get("leaderRecommendedFor")),
  };
}

/** POST — a new title from an upload (multipart: audio, cover, fields). */
export async function POST(request: Request) {
  const admin = await apiAdmin();
  if (!admin) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "The upload could not be read." }, { status: 400 });
  }
  const get = (k: string) => form.get(k);
  const title = String(get("title") ?? "").trim();
  const audio = get("audio");
  if (!title) return NextResponse.json({ error: "Give the title a name." }, { status: 400 });
  if (!(audio instanceof File) || !audio.size) return NextResponse.json({ error: "Attach the audio file." }, { status: 400 });

  try {
    const audioUrl = await storeMedia(audio, "audio");
    const cover = get("cover");
    const coverUrl = cover instanceof File && cover.size ? await storeMedia(cover, "image") : null;
    const voice = get("leaderVoice");
    const voiceUrl = voice instanceof File && voice.size ? await storeMedia(voice, "audio") : null;

    const track: TempoTrack = {
      id: `u${randomUUID().slice(0, 8)}`,
      title,
      subtitle: String(get("subtitle") ?? "").trim(),
      author: String(get("author") ?? "").trim() || "Jazz Learning",
      narrator: String(get("narrator") ?? "").trim(),
      category: String(get("category") ?? "AI Fluency"),
      format: String(get("format") ?? "Tempo Short"),
      durationSeconds: Math.max(1, Math.round(Number(get("durationSeconds")) || 600)),
      audioUrl,
      coverUrl,
      skillTags: list(get("skillTags")),
      levelMin: level(get("levelMin"), "L1"),
      levelMax: level(get("levelMax"), "Executive"),
      description: String(get("description") ?? "").trim(),
      keyTakeaways: lines(get("keyTakeaways")),
      level: String(get("level") ?? "Foundations"),
      colleagueRating: 0,
      colleagueReviews: 0,
      leader: leaderFrom(get, voiceUrl),
      hidden: false,
      createdAt: new Date().toISOString(),
      source: "upload",
      uploadedBy: admin.id,
    };
    const tracks = await getTempoTracks();
    await saveTempoTracks([track, ...tracks]);
    return NextResponse.json({ track });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Upload failed." }, { status: 400 });
  }
}

/** PATCH — edit a title's details, or hide/show it. */
export async function PATCH(request: Request) {
  const admin = await apiAdmin();
  if (!admin) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const body = await readJson<Partial<TempoTrack> & { id?: string; leaderName?: string; leaderRole?: string; leaderQuote?: string }>(request);
  if (!body) return badJson();
  const tracks = await getTempoTracks();
  const track = tracks.find((t) => t.id === body.id);
  if (!track) return NextResponse.json({ error: "No such title." }, { status: 404 });

  if (typeof body.hidden === "boolean") track.hidden = body.hidden;
  for (const k of ["title", "subtitle", "author", "narrator", "category", "format", "description", "level"] as const) {
    if (typeof body[k] === "string" && body[k]!.trim()) (track[k] as string) = body[k]!.trim();
  }
  if (Array.isArray(body.skillTags)) track.skillTags = body.skillTags.map(String).filter(Boolean);
  if (Array.isArray(body.keyTakeaways)) track.keyTakeaways = body.keyTakeaways.map(String).filter(Boolean);
  if (body.levelMin) track.levelMin = level(body.levelMin, track.levelMin);
  if (body.levelMax) track.levelMax = level(body.levelMax, track.levelMax);
  if (body.leaderName !== undefined) {
    track.leader = body.leaderName.trim()
      ? {
          ...(track.leader ?? { avatar: null, voiceNoteUrl: null, rating: 4.9, recommendedFor: [] }),
          name: body.leaderName.trim(),
          role: (body.leaderRole ?? track.leader?.role ?? "").trim(),
          quote: (body.leaderQuote ?? track.leader?.quote ?? "").trim(),
        }
      : null;
  }
  await saveTempoTracks(tracks);
  return NextResponse.json({ track });
}

/** DELETE { id } — remove a title and its uploaded files. Learners' history stays. */
export async function DELETE(request: Request) {
  const admin = await apiAdmin();
  if (!admin) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const body = await readJson<{ id?: string }>(request);
  if (!body) return badJson();
  const { id } = body;
  const tracks = await getTempoTracks();
  const track = tracks.find((t) => t.id === id);
  if (!track) return NextResponse.json({ error: "No such title." }, { status: 404 });
  await saveTempoTracks(tracks.filter((t) => t.id !== id));
  await Promise.all([deleteMedia(track.audioUrl), deleteMedia(track.coverUrl), deleteMedia(track.leader?.voiceNoteUrl)]);
  return NextResponse.json({ ok: true });
}
