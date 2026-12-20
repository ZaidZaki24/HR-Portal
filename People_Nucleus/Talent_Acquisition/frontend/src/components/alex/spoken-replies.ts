/**
 * Spoken replies: whether Alex reads its answers aloud.
 *
 * Off by default: Alex answers in writing. Speaking a question never switches it
 * on; only the person's own choice does, and it is remembered per signed-in user
 * on this browser. The written answer is always shown, whatever the setting.
 * The Alex panel and the guided tour share this one setting.
 *
 * No `@/` imports, so `node spoken-replies.test.mjs` can run it as is.
 */

export const SPOKEN_REPLIES_EVENT = "alex:spoken-replies";
const PREFIX = "alex:spoken-replies:";

type Store = Pick<Storage, "getItem" | "setItem">;

function storage(): Store | null {
  try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; }
}

/** One setting per person: two people on a shared laptop keep their own choice. */
export function prefKey(user?: string | null): string {
  return PREFIX + ((user || "").trim().toLowerCase() || "anonymous");
}

export function readSpokenReplies(user?: string | null, store: Store | null = storage()): boolean {
  try { return store?.getItem(prefKey(user)) === "on"; } catch { return false; }
}

export function writeSpokenReplies(on: boolean, user?: string | null, store: Store | null = storage()): void {
  try { store?.setItem(prefKey(user), on ? "on" : "off"); } catch { /* private mode: this visit only */ }
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SPOKEN_REPLIES_EVENT, { detail: { on } }));
  } catch { /* */ }
}

/**
 * Whether this reply is read aloud. Only the setting decides, never how the
 * question arrived (spoken or typed), so a spoken question gets a written reply
 * while spoken replies are off. The tour's narration follows the same rule.
 */
export function shouldSpeak(spokenRepliesOn: boolean, askedBy?: "voice" | "typed"): boolean {
  void askedBy; // deliberately unused: how the question arrived doesn't matter
  return spokenRepliesOn === true;
}

/** How long a written answer stays up when it isn't read aloud: long enough
 *  to read (about 200 words a minute), never under 4s or over 30s. */
export function readingMs(text: string): number {
  const words = (text || "").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(4000, Math.min(30000, 2500 + words * 300));
}
