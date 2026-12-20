/* ==================================================================== *
 * Tempo — screen-free audio learning, inside Ascend.
 *
 * Tempo began as a separate prototype (FastAPI + Vite). This is its domain
 * model and rules, carried across unchanged in substance:
 *
 *   · Only active playback counts. The player reports real listening
 *     seconds; the server credits no more than the wall clock allows.
 *   · A title counts as listened at 90% of its length.
 *   · Audio may make up at most a set share (50%) of the annual learning
 *     target — beyond that, listening still plays but credits nothing.
 *   · After a set stretch (30 minutes) of unbroken playback the player
 *     pauses and asks whether the listener is still there.
 *   · A checkpoint — three questions, a reflection note and a "Try Monday"
 *     action — turns listening into a verified badge.
 *
 * Shared by server and browser: no I/O here.
 * ==================================================================== */

export type TempoLevel = "L1" | "L2" | "L3" | "L4" | "Executive";
export const TEMPO_LEVELS: TempoLevel[] = ["L1", "L2", "L3", "L4", "Executive"];
const LEVEL_RANK: Record<TempoLevel, number> = { L1: 1, L2: 2, L3: 3, L4: 4, Executive: 5 };

export const TEMPO_CATEGORIES = [
  "AI Fluency",
  "Lead the Change",
  "Digital Ecosystem and Customer",
  "Me at My Best",
] as const;

export const TEMPO_FORMATS = ["Tempo Short", "Full Audiobook", "Leader Note"] as const;

export interface TempoLeader {
  name: string;
  role: string;
  avatar?: string | null;
  /** The leader's written recommendation. */
  quote: string;
  /** A short voice note recommending the title. */
  voiceNoteUrl?: string | null;
  rating: number;
  recommendedFor: string[];
}

export interface TempoTrack {
  id: string;
  title: string;
  subtitle: string;
  author: string;
  narrator: string;
  category: string;
  format: string;
  durationSeconds: number;
  audioUrl: string;
  coverUrl?: string | null;
  skillTags: string[];
  levelMin: TempoLevel;
  levelMax: TempoLevel;
  description: string;
  keyTakeaways: string[];
  level: string;
  colleagueRating: number;
  colleagueReviews: number;
  leader: TempoLeader | null;
  /** Hidden titles stay on record but are not offered to learners. */
  hidden: boolean;
  createdAt: string;
  source: "catalogue" | "upload";
  uploadedBy?: string;
}

export interface TempoSettings {
  annualTargetHours: number;
  /** Share of the annual target audio may make up, 0..1. */
  audioCapPct: number;
  autoPauseMinutes: number;
  /** Correct answers out of three needed to pass a checkpoint. */
  passMark: number;
}

export const DEFAULT_TEMPO_SETTINGS: TempoSettings = {
  annualTargetHours: 40,
  audioCapPct: 0.5,
  autoPauseMinutes: 30,
  passMark: 2,
};

export interface TempoQuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface TempoTrackProgress {
  /** Credited listening seconds on this title. */
  seconds: number;
  /** Where playback was left, for resuming. */
  position: number;
  completed: boolean;
  checkpointPassed: boolean;
  checkpointScore?: number;
  note?: string;
  tryMonday?: string;
  updatedAt: string;
  /** The checkpoint as served, so it is graded against what was asked. */
  quiz?: TempoQuizQuestion[];
}

export interface TempoLearnerState {
  /** Seconds credited towards the annual audio cap. */
  creditedSeconds: number;
  /** Credited seconds not yet rolled into whole activity minutes. */
  pendingActivitySeconds: number;
  lastHeartbeatAt?: string;
  progress: Record<string, TempoTrackProgress>;
  favorites: string[];
}

export const emptyTempoState = (): TempoLearnerState => ({
  creditedSeconds: 0,
  pendingActivitySeconds: 0,
  progress: {},
  favorites: [],
});

export const capSeconds = (s: TempoSettings) => Math.round(s.annualTargetHours * s.audioCapPct * 3600);

/** A track ready to show: the catalogue entry with this learner's progress. */
export interface TempoTrackView extends TempoTrack {
  progress: Omit<TempoTrackProgress, "quiz"> | null;
  favorite: boolean;
}

export interface TempoRecommendation {
  trackId: string;
  matchPct: number;
}

export interface TempoBadge {
  id: string;
  name: string;
  description: string;
  unlocked: boolean;
}

export interface TempoView {
  tracks: TempoTrackView[];
  recommendations: TempoRecommendation[];
  level: TempoLevel;
  settings: TempoSettings;
  stats: {
    creditedSeconds: number;
    capSeconds: number;
    capReached: boolean;
    completed: number;
    verified: number;
    secondsByCategory: Record<string, number>;
  };
  badges: TempoBadge[];
  notes: { trackId: string; title: string; category: string; note?: string; tryMonday?: string; date: string }[];
}

/* ------------------------------ levels ------------------------------ */

/**
 * The learner's Tempo level, which decides which titles suit them. Read from
 * the job title the directory holds — the organisation's own signal of
 * seniority — since Ascend's competency levels measure something else.
 */
export function tempoLevelFor(jobTitle?: string, grade?: string): TempoLevel {
  const t = ` ${(jobTitle ?? "").toLowerCase()} `;
  if (/\b(chief|ceo|cfo|cto|coo|cxo|president|vice president|vp|director|head of|executive)\b/.test(t)) return "Executive";
  if (/\b(general manager|gm|senior manager|principal)\b/.test(t)) return "L4";
  if (/\b(manager|lead|team lead|supervisor)\b/.test(t)) return "L3";
  if (/\b(senior|sr\.?|specialist|consultant|analyst|engineer)\b/.test(t)) return "L2";
  const g = Number(String(grade ?? "").replace(/\D/g, ""));
  if (g >= 6) return "Executive";
  if (g >= 4) return "L3";
  if (g >= 2) return "L2";
  return "L1";
}

export const suitsLevel = (track: Pick<TempoTrack, "levelMin" | "levelMax">, level: TempoLevel) =>
  LEVEL_RANK[track.levelMin] <= LEVEL_RANK[level] && LEVEL_RANK[level] <= LEVEL_RANK[track.levelMax];

/* -------------------------- recommendations -------------------------- */

const STOP = new Set(
  "a an and are as at be by for from has have how in into is it its of on or that the their this to was were will with your you our we what when why".split(" "),
);

const tokens = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

/**
 * What to listen to next — the same engine Tempo used: TF-IDF over each
 * title's skill tags and description, cosine similarity against the skills
 * of what this learner has already finished (or their role, before they
 * have finished anything), titles outside their level filtered out, leader
 * picks boosted by 15%, and a small nudge towards titles not yet finished.
 */
export function recommend(input: {
  tracks: TempoTrack[];
  level: TempoLevel;
  finishedIds: Set<string>;
  profileText: string;
  limit?: number;
}): TempoRecommendation[] {
  const { level, finishedIds, profileText, limit = 4 } = input;
  const eligible = input.tracks.filter((t) => !t.hidden && suitsLevel(t, level));
  const pool = eligible.length ? eligible : input.tracks.filter((t) => !t.hidden);
  if (!pool.length) return [];

  const finishedSkills = input.tracks.filter((t) => finishedIds.has(t.id)).flatMap((t) => t.skillTags);
  const query =
    (finishedSkills.length
      ? finishedSkills.join(" ")
      : "AI Fluency LLM Collaboration Prompt Engineering Leadership Customer") + ` ${profileText}`;
  const docs = [query, ...pool.map((t) => `${t.skillTags.join(" ")} ${t.title} ${t.subtitle} ${t.category} ${t.description}`)].map(tokens);

  const df = new Map<string, number>();
  for (const doc of docs) for (const w of new Set(doc)) df.set(w, (df.get(w) ?? 0) + 1);
  const n = docs.length;
  const vector = (doc: string[]) => {
    const tf = new Map<string, number>();
    for (const w of doc) tf.set(w, (tf.get(w) ?? 0) + 1);
    const v = new Map<string, number>();
    let norm = 0;
    for (const [w, c] of tf) {
      const x = c * (Math.log((1 + n) / (1 + (df.get(w) ?? 0))) + 1);
      v.set(w, x);
      norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    return v;
  };
  const [q, ...vs] = docs.map(vector);
  const cosine = (a: Map<string, number>, b: Map<string, number>) => {
    let s = 0;
    for (const [w, x] of a) s += x * (b.get(w) ?? 0);
    return s;
  };

  return pool
    .map((t, i) => {
      let score = cosine(q, vs[i]) * (t.leader ? 1.15 : 1);
      if (!finishedIds.has(t.id)) score += 0.05;
      return { trackId: t.id, score, matchPct: Math.min(99, Math.max(68, Math.round(score * 100) || 75)) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ trackId, matchPct }) => ({ trackId, matchPct }));
}

/* ------------------------------ badges ------------------------------ */

export function tempoBadges(input: { creditedSeconds: number; capSeconds: number; verified: number; leaderVerified: number; aiVerified: number }): TempoBadge[] {
  const hours = input.creditedSeconds / 3600;
  return [
    {
      id: "ai_foundations",
      name: "AI Fluency Level 1",
      description: "Passed the checkpoint on an AI Fluency title.",
      unlocked: input.aiVerified >= 1,
    },
    {
      id: "commute_learner",
      name: "Commute Learner",
      description: "Logged 10+ hours of screen-free listening.",
      unlocked: hours >= 10,
    },
    {
      id: "leader_circle",
      name: "Leadership Library Pioneer",
      description: "Verified a title recommended by a Jazz leader.",
      unlocked: input.leaderVerified >= 1,
    },
    {
      id: "cap_master",
      name: "Audio Cap Master",
      description: "Used three quarters of this year's audio allowance.",
      unlocked: input.creditedSeconds >= input.capSeconds * 0.75,
    },
  ];
}

/* ------------------------------ display ------------------------------ */

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ""}`;
  return `${s}s`;
}

export const formatClock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Hours to one decimal; under an hour, whole minutes so early listening shows. */
export const hoursLabel = (seconds: number) =>
  seconds < 3600 ? `${Math.round(seconds / 60)}m` : `${(seconds / 3600).toFixed(1)}h`;
