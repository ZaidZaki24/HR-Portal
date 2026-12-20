/**
 * Drive the 3D avatar's mouth from Amazon Polly's viseme speech marks.
 *
 * The interview room plays the Polly MP3 (see the interviewer voice in
 * live/page.tsx). This reads Polly's timed viseme track and, on the audio's own
 * clock, tells the avatar iframe which mouth shape to hold. Because it's driven
 * by audio.currentTime — not a wall clock — the mouth stays locked to the sound
 * even if the audio buffers or the tab stutters.
 *
 * Polly emits 17 visemes; the RPM avatar speaks the Oculus set. This maps one to
 * the other. Ref: Amazon Polly viseme table + Oculus/RPM viseme blendshapes.
 */

// Polly viseme value -> the avatar's Oculus viseme name (see VIS in avatar.html)
const POLLY_TO_OCULUS: Record<string, string> = {
  p: "PP",   // p b m
  t: "DD",   // t d
  S: "CH",   // sh ch jh
  T: "TH",   // th
  f: "FF",   // f v
  k: "kk",   // k g
  i: "I",    // ee
  r: "RR",   // r
  s: "SS",   // s z
  u: "U",    // oo
  "@": "AA", // schwa / "ago"
  a: "AA",   // ah
  e: "E",    // eh
  E: "E",    // air/bed
  o: "O",    // oh
  O: "O",    // aw
  sil: "sil",
};

export type Viseme = { time: number; name: string };

/** Parse Polly's newline-delimited speech-mark JSON into a viseme timeline. */
export function parsePollyMarks(text: string): Viseme[] {
  const out: Viseme[] = [];
  for (const line of text.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try {
      const m = JSON.parse(s);
      if (m.type === "viseme") {
        out.push({ time: Number(m.time) || 0, name: POLLY_TO_OCULUS[m.value] || "sil" });
      }
    } catch {
      /* ignore a malformed line rather than break the whole track */
    }
  }
  return out;
}

export async function fetchVisemes(url?: string): Promise<Viseme[]> {
  if (!url) return [];
  try {
    const r = await fetch(url);
    if (!r.ok) return [];
    return parsePollyMarks(await r.text());
  } catch {
    return [];
  }
}

/**
 * Run the mouth for one spoken question. Ties the viseme timeline to `audio`
 * and posts each mouth-shape change to `frame` (the avatar iframe's window).
 * Returns a stop() that closes the mouth and cancels the loop.
 */
export function driveMouth(
  audio: HTMLAudioElement,
  frame: Window | null | undefined,
  visemes: Viseme[],
): () => void {
  if (!frame) return () => {};
  const post = (name: string) => frame.postMessage({ type: "viseme", name }, window.location.origin);

  if (visemes.length === 0) {
    // No marks (e.g. Polly marks missing) — a gentle open/close so the mouth
    // isn't frozen while there's clearly audio playing.
    let on = false;
    const id = window.setInterval(() => {
      if (audio.paused || audio.ended) return;
      on = !on;
      post(on ? "AA" : "sil");
    }, 160);
    return () => { window.clearInterval(id); post("sil"); };
  }

  let raf = 0;
  let last = -1;
  const tick = () => {
    const ms = audio.currentTime * 1000;
    // find the last viseme whose time has passed
    let i = last < 0 ? 0 : last;
    while (i + 1 < visemes.length && visemes[i + 1].time <= ms) i++;
    while (i > 0 && visemes[i].time > ms) i--;
    if (i !== last) { last = i; post(visemes[i].name); }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return () => { cancelAnimationFrame(raf); post("sil"); };
}
