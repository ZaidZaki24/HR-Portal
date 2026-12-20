import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getAllStates, getState, mutateState, readCollection, writeCollection } from "../store";
import { structured } from "./bedrock";
import { aiConfigured } from "./config";
import {
  DEFAULT_TEMPO_SETTINGS,
  capSeconds,
  emptyTempoState,
  recommend,
  tempoBadges,
  tempoLevelFor,
  type TempoLearnerState,
  type TempoQuizQuestion,
  type TempoSettings,
  type TempoTrack,
  type TempoView,
} from "../tempo";
import type { LearnerState, User } from "../types";

/* ==================================================================== *
 * Tempo on the server: catalogue, crediting, checkpoints, insights.
 * ==================================================================== */

const TRACKS = "tempo/tracks.json";
const SETTINGS = "tempo/settings.json";
const MEDIA_DIR = path.join(process.cwd(), "data", "tempo", "media");

export const getTempoTracks = () => readCollection<TempoTrack[]>(TRACKS, () => []);
export const saveTempoTracks = (tracks: TempoTrack[]) => writeCollection(TRACKS, tracks);

export async function getTempoSettings(): Promise<TempoSettings> {
  const stored = await readCollection<TempoSettings>(SETTINGS, () => DEFAULT_TEMPO_SETTINGS);
  return { ...DEFAULT_TEMPO_SETTINGS, ...stored };
}
export const saveTempoSettings = (s: TempoSettings) => writeCollection(SETTINGS, s);

const tempoOf = (state: LearnerState): TempoLearnerState => ({ ...emptyTempoState(), ...(state.tempo ?? {}) });

/* ------------------------------ the view ------------------------------ */

/** Everything the Tempo screen needs for one learner, in one read. */
export async function tempoView(user: User, state: LearnerState): Promise<TempoView> {
  const [tracks, settings] = await Promise.all([getTempoTracks(), getTempoSettings()]);
  const tempo = tempoOf(state);
  const level = tempoLevelFor(user.jobTitle);
  const visible = tracks.filter((t) => !t.hidden);
  const finished = new Set(
    Object.entries(tempo.progress)
      .filter(([, p]) => p.completed || p.checkpointPassed)
      .map(([id]) => id),
  );

  const views = visible.map((t) => {
    const p = tempo.progress[t.id];
    const { quiz: _quiz, ...progress } = p ?? ({} as never);
    void _quiz;
    return { ...t, progress: p ? progress : null, favorite: tempo.favorites.includes(t.id) };
  });

  const byId = new Map(tracks.map((t) => [t.id, t]));
  const verified = Object.entries(tempo.progress).filter(([, p]) => p.checkpointPassed);
  const secondsByCategory: Record<string, number> = {};
  for (const [id, p] of Object.entries(tempo.progress)) {
    const cat = byId.get(id)?.category ?? "Other";
    secondsByCategory[cat] = (secondsByCategory[cat] ?? 0) + p.seconds;
  }
  const cap = capSeconds(settings);

  return {
    tracks: views,
    recommendations: recommend({
      tracks,
      level,
      finishedIds: finished,
      profileText: `${user.department} ${user.jobTitle ?? ""} ${level}`,
    }),
    level,
    settings,
    stats: {
      creditedSeconds: tempo.creditedSeconds,
      capSeconds: cap,
      capReached: tempo.creditedSeconds >= cap,
      completed: Object.values(tempo.progress).filter((p) => p.completed).length,
      verified: verified.length,
      secondsByCategory,
    },
    badges: tempoBadges({
      creditedSeconds: tempo.creditedSeconds,
      capSeconds: cap,
      verified: verified.length,
      leaderVerified: verified.filter(([id]) => byId.get(id)?.leader).length,
      aiVerified: verified.filter(([id]) => byId.get(id)?.category === "AI Fluency").length,
    }),
    notes: Object.entries(tempo.progress)
      .filter(([, p]) => p.note || p.tryMonday)
      .map(([id, p]) => ({
        trackId: id,
        title: byId.get(id)?.title ?? "Audio title",
        category: byId.get(id)?.category ?? "",
        note: p.note,
        tryMonday: p.tryMonday,
        date: p.updatedAt,
      }))
      .sort((a, b) => b.date.localeCompare(a.date)),
  };
}

/* ------------------------------ crediting ------------------------------ */

/** Longest stretch one heartbeat may claim — the player sends one every 15 s. */
const MAX_CHUNK_SECONDS = 60;

/**
 * Credits listening reported by the player.
 *
 * The player measures real playback, but the server is the authority: a
 * heartbeat can never claim more seconds than have passed since the last
 * one (so two tabs, or a script, cannot double up), credit stops at the
 * annual audio cap, and a title is marked listened at 90% of its length.
 * Credited minutes also count as learning time in the rest of Ascend.
 */
export async function creditListening(
  userId: string,
  input: { trackId: string; activeSeconds: number; position: number },
) {
  const [tracks, settings] = await Promise.all([getTempoTracks(), getTempoSettings()]);
  const track = tracks.find((t) => t.id === input.trackId && !t.hidden);
  if (!track) throw new Error("No such title.");
  const cap = capSeconds(settings);

  let result = { creditedSeconds: 0, capSeconds: cap, capReached: false, completed: false, trackSeconds: 0 };

  await mutateState(userId, (s) => {
    const tempo = tempoOf(s);
    // lastHeartbeatAt is a watermark: listening is credited up to now and
    // never past it. Time not claimed carries over (up to one chunk), so
    // network jitter between heartbeats loses nothing — and however many
    // requests arrive, together they cannot claim more than the clock allows.
    const now = Date.now();
    const floor = now - MAX_CHUNK_SECONDS * 1000;
    const from = Math.max(tempo.lastHeartbeatAt ? Date.parse(tempo.lastHeartbeatAt) || floor : floor, floor);
    const elapsed = Math.max(0, (now - from) / 1000);
    // Two different things are measured. How much of the title was covered
    // (audio seconds — up to 2× wall time, the fastest playback speed) decides
    // whether it is finished; how long the person actually spent (wall time)
    // is what counts towards their hours. A 10-minute title heard at 2× is
    // finished, and earns 5 minutes.
    const covered = Math.max(0, Math.min(Number(input.activeSeconds) || 0, MAX_CHUNK_SECONDS * 2, elapsed * 2));
    const spent = Math.min(covered, MAX_CHUNK_SECONDS, elapsed);

    const remaining = Math.max(0, cap - tempo.creditedSeconds);
    const credited = Math.min(spent, remaining);
    tempo.creditedSeconds += credited;
    tempo.lastHeartbeatAt = new Date(from + spent * 1000).toISOString();

    // Learning time elsewhere in Ascend is kept in whole minutes per day.
    tempo.pendingActivitySeconds += credited;
    const minutes = Math.floor(tempo.pendingActivitySeconds / 60);
    if (minutes > 0) {
      const today = new Date().toISOString().slice(0, 10);
      s.activity[today] = (s.activity[today] ?? 0) + minutes;
      tempo.pendingActivitySeconds -= minutes * 60;
    }

    const p = tempo.progress[track.id] ?? {
      seconds: 0,
      position: 0,
      completed: false,
      checkpointPassed: false,
      updatedAt: new Date().toISOString(),
    };
    p.seconds += covered;
    p.position = Math.max(0, Math.min(Number(input.position) || 0, track.durationSeconds));
    p.updatedAt = new Date().toISOString();
    if (p.seconds >= track.durationSeconds * 0.9) p.completed = true;
    tempo.progress[track.id] = p;
    s.tempo = tempo;

    result = {
      creditedSeconds: tempo.creditedSeconds,
      capSeconds: cap,
      capReached: tempo.creditedSeconds >= cap,
      completed: p.completed,
      trackSeconds: p.seconds,
    };
  });
  return result;
}

/** Remembers where playback was left without crediting anything. */
export async function savePosition(userId: string, trackId: string, position: number) {
  const track = (await getTempoTracks()).find((t) => t.id === trackId);
  if (!track) throw new Error("No such title.");
  await mutateState(userId, (s) => {
    const tempo = tempoOf(s);
    const p = tempo.progress[trackId];
    if (!p) return;
    p.position = Math.max(0, Math.min(position, track.durationSeconds));
    s.tempo = tempo;
  });
}

export async function toggleFavorite(userId: string, trackId: string) {
  let favorite = false;
  await mutateState(userId, (s) => {
    const tempo = tempoOf(s);
    favorite = !tempo.favorites.includes(trackId);
    tempo.favorites = favorite ? [...tempo.favorites, trackId] : tempo.favorites.filter((id) => id !== trackId);
    s.tempo = tempo;
  });
  return favorite;
}

/* ------------------------------ checkpoints ------------------------------ */

const CURATED_FILE = path.join(process.cwd(), "data", "tempo", "curated-checkpoints.json");

interface CuratedQuestion {
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
}

async function curatedFor(category: string): Promise<TempoQuizQuestion[]> {
  const bank = JSON.parse(await fs.readFile(CURATED_FILE, "utf8").catch(() => "{}")) as Record<string, CuratedQuestion[]>;
  const list = bank[category] ?? bank["AI Fluency"] ?? [];
  return list.slice(0, 3).map((q) => ({
    question: q.question,
    options: q.options,
    correctIndex: q.correct_index,
    explanation: q.explanation,
  }));
}

const QUIZ_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["question", "options", "correctIndex", "explanation"],
        properties: {
          question: { type: "string" },
          options: { type: "array", minItems: 4, maxItems: 4, items: { type: "string" } },
          correctIndex: { type: "integer" },
          explanation: { type: "string" },
        },
      },
    },
  },
} as const;

function shuffleQuestion(q: TempoQuizQuestion): TempoQuizQuestion {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { ...q, options: order.map((i) => q.options[i]), correctIndex: order.indexOf(q.correctIndex) };
}

/**
 * The three checkpoint questions for a title, written by Claude from the
 * title's own summary and takeaways, or Tempo's curated questions for its
 * category when the AI is unavailable. Stored with the learner's progress so
 * the answers are graded against exactly what was asked.
 */
export async function checkpointFor(userId: string, track: TempoTrack): Promise<TempoQuizQuestion[]> {
  const state = await getState(userId);
  const existing = state.tempo?.progress[track.id]?.quiz;
  if (existing?.length) return existing;

  let quiz: TempoQuizQuestion[] | null = null;
  if (aiConfigured()) {
    try {
      const raw = await structured<{ questions: TempoQuizQuestion[] }>(
        {
          system:
            "You write a three-question listening checkpoint for a short corporate audio title at a Pakistani telecom group. Questions check that the listener understood the ideas and can apply them at work — not trivia about names or numbers. Each has four plausible options, exactly one right; distractors are believable misreadings. Questions under 25 words, options under 15. The explanation (one sentence) says why the right answer is right.",
          prompt: [
            `TITLE: ${track.title} — ${track.subtitle}`,
            `BY: ${track.author}`,
            `CATEGORY: ${track.category}`,
            `SUMMARY: ${track.description}`,
            `KEY TAKEAWAYS:\n${track.keyTakeaways.map((k) => `- ${k}`).join("\n")}`,
            `SKILLS: ${track.skillTags.join(", ")}`,
          ].join("\n"),
          schema: QUIZ_SCHEMA as unknown as Record<string, unknown>,
          maxTokens: 3000,
          effort: "low",
        },
        { tenantId: process.env.ASCEND_TENANT_ID ?? "11111111-1111-1111-1111-111111111111", userId, purpose: "tempo.checkpoint" },
      );
      const valid = raw.questions.filter(
        (q) => q.options?.length === 4 && q.correctIndex >= 0 && q.correctIndex < 4 && q.question?.trim(),
      );
      if (valid.length === 3) quiz = valid;
    } catch (error) {
      console.warn("[tempo] checkpoint generation failed, using curated:", error instanceof Error ? error.message : error);
    }
  }
  quiz ??= await curatedFor(track.category);
  // Models (and the curated bank) favour putting the right answer first; a
  // listener who notices that can pass without listening. Shuffle each one.
  quiz = quiz.map(shuffleQuestion);

  await mutateState(userId, (s) => {
    const tempo = tempoOf(s);
    const p = tempo.progress[track.id] ?? {
      seconds: 0,
      position: 0,
      completed: false,
      checkpointPassed: false,
      updatedAt: new Date().toISOString(),
    };
    p.quiz = quiz!;
    tempo.progress[track.id] = p;
    s.tempo = tempo;
  });
  return quiz;
}

export type CheckpointGrade =
  | { ok: false; error: string }
  | {
      ok: true;
      score: number;
      total: number;
      passed: boolean;
      review: { correctIndex: number; explanation: string; chose: number | undefined }[];
    };

/**
 * Grades a checkpoint against the questions this learner was served. It runs
 * inside the learner's queue and a failed attempt throws its questions away,
 * so each set of questions gets exactly one answer — firing every answer
 * combination at once cannot find the right one.
 */
export async function gradeCheckpoint(
  userId: string,
  track: TempoTrack,
  input: { answers: unknown[]; note?: unknown; tryMonday?: unknown },
): Promise<CheckpointGrade> {
  const settings = await getTempoSettings();
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  let outcome: CheckpointGrade = { ok: false, error: "Not graded." };

  await mutateState(userId, (s) => {
    const tempo = tempoOf(s);
    const p = tempo.progress[track.id];
    if (!p?.completed) {
      outcome = { ok: false, error: "Finish listening to this title before its checkpoint." };
      return;
    }
    const quiz = p.quiz;
    if (!quiz?.length) {
      outcome = { ok: false, error: "Open the checkpoint to get its questions first." };
      return;
    }
    const score = quiz.reduce((n, q, i) => n + (input.answers[i] === q.correctIndex ? 1 : 0), 0);
    const passed = score >= settings.passMark;
    p.checkpointScore = score;
    p.checkpointPassed = p.checkpointPassed || passed;
    const note = text(input.note, 600);
    const tryMonday = text(input.tryMonday, 300);
    if (note) p.note = note;
    if (tryMonday) p.tryMonday = tryMonday;
    p.updatedAt = new Date().toISOString();
    // A fresh set of questions for a retake, so it is not a memory test.
    if (!passed) delete p.quiz;
    tempo.progress[track.id] = p;
    s.tempo = tempo;
    outcome = {
      ok: true,
      score,
      total: quiz.length,
      passed,
      review: quiz.map((q, i) => ({
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        chose: typeof input.answers[i] === "number" ? (input.answers[i] as number) : undefined,
      })),
    };
  });
  return outcome;
}

/* ------------------------------ uploads ------------------------------ */

const SAFE = /[^a-z0-9._-]+/gi;
const AUDIO_TYPES = /\.(mp3|m4a|aac|wav|ogg)$/i;
const IMAGE_TYPES = /\.(jpe?g|png|webp|gif)$/i;

/** Stores an uploaded file and returns the URL it is served from. */
export async function storeMedia(file: File, kind: "audio" | "image"): Promise<string> {
  const name = file.name.replace(SAFE, "_").slice(-80);
  if (kind === "audio" && !AUDIO_TYPES.test(name)) throw new Error("Upload an MP3, M4A, AAC, WAV or OGG file.");
  if (kind === "image" && !IMAGE_TYPES.test(name)) throw new Error("Upload a JPG, PNG, WEBP or GIF cover.");
  const limit = kind === "audio" ? 300 : 10;
  if (file.size > limit * 1024 * 1024) throw new Error(`That file is over ${limit} MB.`);
  await fs.mkdir(MEDIA_DIR, { recursive: true });
  const stored = `${randomUUID().slice(0, 8)}_${name}`;
  await fs.writeFile(path.join(MEDIA_DIR, stored), Buffer.from(await file.arrayBuffer()));
  return `/api/tempo/media/${stored}`;
}

export async function deleteMedia(url: string | null | undefined) {
  if (!url?.startsWith("/api/tempo/media/")) return;
  const name = path.basename(url);
  await fs.rm(path.join(MEDIA_DIR, name), { force: true });
}

export const mediaPath = (name: string) => {
  const clean = path.basename(name);
  return clean === name ? path.join(MEDIA_DIR, clean) : null;
};

/* ------------------------------ insights ------------------------------ */

export interface TempoTrackInsight {
  trackId: string;
  listeners: number;
  seconds: number;
  completions: number;
  checkpointsTaken: number;
  checkpointsPassed: number;
  listenerRows: { userId: string; seconds: number; completed: boolean; passed: boolean; score?: number }[];
}

/** Who listened to what, across everyone with a learning record. */
export async function tempoInsights(): Promise<{ perTrack: TempoTrackInsight[]; activeListeners: number; totalSeconds: number }> {
  const states = await getAllStates();
  const perTrack = new Map<string, TempoTrackInsight>();
  let activeListeners = 0;
  let totalSeconds = 0;
  for (const { userId, state } of states) {
    const progress = state.tempo?.progress ?? {};
    const entries = Object.entries(progress).filter(([, p]) => p.seconds > 0 || p.checkpointScore !== undefined);
    if (entries.length) activeListeners++;
    for (const [trackId, p] of entries) {
      const row = perTrack.get(trackId) ?? {
        trackId,
        listeners: 0,
        seconds: 0,
        completions: 0,
        checkpointsTaken: 0,
        checkpointsPassed: 0,
        listenerRows: [],
      };
      row.listeners++;
      row.seconds += p.seconds;
      totalSeconds += p.seconds;
      if (p.completed) row.completions++;
      if (p.checkpointScore !== undefined) row.checkpointsTaken++;
      if (p.checkpointPassed) row.checkpointsPassed++;
      row.listenerRows.push({ userId, seconds: p.seconds, completed: p.completed, passed: p.checkpointPassed, score: p.checkpointScore });
      perTrack.set(trackId, row);
    }
  }
  return { perTrack: [...perTrack.values()], activeListeners, totalSeconds };
}
