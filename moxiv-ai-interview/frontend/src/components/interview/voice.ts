/**
 * The interviewer's voice. The server's audio clip is played first (see
 * fetchServerVoice); when the server sends none, the browser's own speech
 * synthesis speaks instead.
 *
 * Why the voice used to go silent "sometimes" — measured in Chrome, not guessed:
 *
 *   - Cancelling an utterance that has been queued but not yet STARTED can jam
 *     Chrome's speech engine: it then reports "speaking" for ever and silently
 *     drops every later utterance, for the rest of the page. The old code
 *     cancelled before every question, and the room scan's quick successive
 *     instructions (and leaving that page) cancelled half-queued ones.
 *     → Speech is only ever cancelled once Chrome has started it (or after a
 *       generous wait for it to start). Cancelling a started utterance was
 *       safe in every trial.
 *   - pause() + resume() (the usual "keep-alive" trick) also broke speech in
 *     testing → never used.
 *   - Google's network voices need Google's servers (often blocked on corporate
 *     networks) and cut out after ~15 s → on-device voices are preferred, and
 *     text is spoken sentence by sentence.
 *   - getVoices() is empty until "voiceschanged" → an empty list is never cached.
 *   - An utterance that gets garbage-collected never fires its events → every
 *     live utterance stays referenced until it finishes.
 *
 * While it talks, the avatar's mouth is animated with a plausible viseme cycle —
 * there are no real speech marks to follow here.
 */

import { API_BASE } from "@/lib/api";

let voicesCache: SpeechSynthesisVoice[] = [];

export function ttsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!ttsSupported()) return Promise.resolve([]);
  if (voicesCache.length) return Promise.resolve(voicesCache);
  return new Promise((resolve) => {
    const done = () => {
      const v = window.speechSynthesis.getVoices();
      if (v.length) voicesCache = v;          // only a real list is kept
      resolve(v);
    };
    if (window.speechSynthesis.getVoices().length) return done();
    const timer = setTimeout(done, 1500);
    window.speechSynthesis.addEventListener("voiceschanged", () => { clearTimeout(timer); done(); }, { once: true });
  });
}

// Natural-sounding female voices first — the avatar's face is female.
const PREFERRED = [
  "Samantha", "Microsoft Aria", "Microsoft Jenny", "Microsoft Zira", "Ava", "Allison", "Karen",
  "Google US English", "Google UK English Female", "Moira", "Tessa",
];

function choose(voices: SpeechSynthesisVoice[], lang: string, localOnly = false) {
  const pool = localOnly ? voices.filter((v) => v.localService) : voices;
  const base = lang.split("-")[0].toLowerCase();
  const sameLang = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith(base);
  const english = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith("en");
  // On-device voices first: they don't need the internet and don't cut out.
  const ranked = [...pool.filter((v) => v.localService), ...pool.filter((v) => !v.localService)];
  if (base !== "en") {
    const v = ranked.find(sameLang);
    if (v) return v;
  }
  for (const local of [true, false]) {
    for (const name of PREFERRED) {
      const v = ranked.find((x) => x.localService === local && x.name.startsWith(name) && english(x));
      if (v) return v;
    }
  }
  return ranked.find(sameLang) || ranked.find(english) || null;
}

const MOUTH = ["AA", "E", "O", "sil", "I", "U", "AA", "sil"];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The utterance handed to Chrome most recently, and whether Chrome started it. */
type InFlight = { u: SpeechSynthesisUtterance; started: boolean; finished: boolean; onStart: Promise<void> };
let inFlight: InFlight | null = null;
// Live utterances, kept referenced so they can't be garbage-collected mid-sentence.
const live = new Set<SpeechSynthesisUtterance>();
// The speech currently playing, so a new one can take over from it.
let current: Speech | null = null;

/**
 * Stop whatever is being spoken — safely. If Chrome has been handed an
 * utterance it hasn't started yet, wait for it to start (up to 1.5 s) before
 * cancelling: cancelling a queued-but-unstarted utterance is what jams the engine.
 */
async function quiet(): Promise<void> {
  if (!ttsSupported()) return;
  const synth = window.speechSynthesis;
  const f = inFlight;
  if (f && !f.finished && !f.started) await Promise.race([f.onStart, sleep(1500)]);
  if (synth.speaking || synth.pending) synth.cancel();
}

/** Stop the interviewer talking (leaving a page, ending the interview). Safe to call any time. */
export function stopSpeech(): void {
  current?.cancel();
  void quiet();
}

/**
 * Call inside the first click. Loads the voice list early so the first
 * instruction isn't spoken by a fallback voice. (It does not speak: an
 * utterance cancelled before it starts is exactly what jams Chrome.)
 */
export function primeSpeech() {
  if (!ttsSupported()) return;
  try { window.speechSynthesis.getVoices(); void loadVoices(); } catch { /* nothing to warm */ }
}

/** Speak one sentence. Resolves when it ends; reports whether it ever started. */
function sayOnce(synth: SpeechSynthesis, sentence: string, voice: SpeechSynthesisVoice | null,
                 lang: string, isCancelled: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(sentence);
    u.lang = voice?.lang || lang;
    if (voice) u.voice = voice;
    u.rate = 1;
    u.pitch = 1;
    let markStarted: () => void = () => {};
    const f: InFlight = { u, started: false, finished: false,
                          onStart: new Promise<void>((r) => { markStarted = r; }) };
    inFlight = f;
    live.add(u);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      f.finished = true;
      markStarted();
      clearTimeout(cap);
      clearInterval(stopWatch);
      live.delete(u);
      resolve(f.started);
    };
    // Never trust onend alone: a voice that errors or stalls must not leave
    // the candidate stuck on "Interviewer speaking…".
    const cap = setTimeout(finish, 4000 + sentence.split(/\s+/).length * 600);
    // A cancel request for this speech: stop as soon as it is safe to.
    const stopWatch = setInterval(() => {
      if (isCancelled() && f.started && !settled) { synth.cancel(); finish(); }
    }, 50);
    u.onstart = () => { f.started = true; markStarted(); };
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);
  });
}

/** `done` resolves true if any of the text was actually heard. */
export type Speech = { done: Promise<boolean>; cancel: () => void };

/**
 * Server-made voice (TTS_PROVIDER=groq on the API): an ordinary audio file, so
 * it plays on computers whose browser speech is silent — managed Windows
 * builds often have no usable voices, or block them by policy. "off" once the
 * server says it isn't enabled, so the page stops asking.
 */
let serverVoice: "unknown" | "off" = "unknown";

async function fetchServerVoice(text: string): Promise<Blob | null> {
  if (serverVoice === "off") return null;
  try {
    const r = await fetch(`${API_BASE}/api/interview/voice`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-Moxiv-Client": "web" },
      body: JSON.stringify({ text }),
    });
    if (r.status === 404) { serverVoice = "off"; return null; }
    if (!r.ok) return null;
    const blob = await r.blob();
    return blob.size > 44 ? blob : null;
  } catch {
    return null;
  }
}


export function speakText(text: string, lang: string, avatar?: Window | null): Speech {
  if (!text.trim()) return { done: Promise.resolve(false), cancel: () => {} };
  const synth = ttsSupported() ? window.speechSynthesis : null;
  let cancelled = false;
  let mouthTimer = 0;
  let audio: HTMLAudioElement | null = null;
  const post = (name: string) => avatar?.postMessage({ type: "viseme", name }, window.location.origin);
  const stopMouth = () => { window.clearInterval(mouthTimer); post("sil"); };

  // Cancelling stops the server clip at once; browser speech is only flagged,
  // and actually stopped once it is safe (inside sayOnce, or quiet() before
  // the next speech starts).
  const cancel = () => {
    cancelled = true;
    audio?.pause();
    stopMouth();
    if (current === me) current = null;
  };

  // A new speech always takes over from the one before it.
  current?.cancel();
  const me: Speech = { done: Promise.resolve(false), cancel };
  current = me;

  /** Play the server's clip; true if it played (to the end, or until cancelled). */
  async function playServer(): Promise<boolean> {
    const blob = await fetchServerVoice(text);
    if (!blob || cancelled) return false;
    const url = URL.createObjectURL(blob);
    try {
      audio = new Audio(url);
      audio.volume = 1;
      await audio.play();
      let i = 0;
      mouthTimer = window.setInterval(() => {
        if (audio && !audio.paused) post(MOUTH[i++ % MOUTH.length]);
      }, 110);
      await new Promise<void>((resolve) => {
        const a = audio!;
        const finish = () => { clearTimeout(cap); resolve(); };
        a.onended = a.onerror = a.onpause = finish;
        const cap = setTimeout(finish,
          (Number.isFinite(a.duration) && a.duration > 0 ? a.duration * 1000 : 90_000) + 4000);
      });
      return true;
    } catch {
      return false;       // play() refused (no user gesture yet) — use the browser voice
    } finally {
      stopMouth();
      URL.revokeObjectURL(url);
    }
  }

  me.done = (async () => {
    await quiet();                       // finish off any browser speech safely
    if (cancelled) return false;
    if (await playServer()) { if (current === me) current = null; return true; }
    if (cancelled || !synth) return false;
    const voices = await loadVoices();
    let voice = choose(voices, lang);
    if (cancelled) return false;
    const sentences = text.match(/[^.!?؟]+[.!?؟]*/g)?.map((s) => s.trim()).filter(Boolean) || [text];
    let i = 0;
    let spokeAny = false;
    mouthTimer = window.setInterval(() => {
      if (synth.speaking && !synth.paused) post(MOUTH[i++ % MOUTH.length]);
    }, 110);

    for (const sentence of sentences) {
      if (cancelled) break;
      let started = await sayOnce(synth, sentence, voice, lang, () => cancelled);
      if (!started && !cancelled) {
        // It never started: try once more on an on-device voice (or the
        // browser default), after letting the engine settle.
        const local = choose(voices, lang, true);
        voice = local && local !== voice ? local : voice && !voice.localService ? null : voice;
        await quiet();
        await sleep(300);
        if (cancelled) break;
        started = await sayOnce(synth, sentence, voice, lang, () => cancelled);
        // Still nothing: the browser's voice isn't working right now. Don't
        // keep the candidate waiting through every remaining sentence — the
        // text is on screen.
        if (!started) break;
      }
      spokeAny = true;
    }
    stopMouth();
    if (current === me) current = null;
    return spokeAny;
  })();

  return me;
}
