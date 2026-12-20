/**
 * The walkthrough's two voices (A-117), both the browser's own speech: the
 * narrator, who explains each step, and the person, who asks Alex a
 * question. Alex answers in its own voice (ElevenLabs), so all three
 * sound apart. Nothing here is sent anywhere.
 */

export type Speaker = "narrator" | "person";

type VoiceLike = { name: string; lang: string; localService?: boolean };

const FEMALE =
  /female|samantha|libby|sonia|aria|jenny|zira|karen|moira|serena|hazel|susan|fiona|tessa|natasha|emma|ava|allison|kate/i;
const MALE =
  /\bmale\b|daniel|david|george|guy|ryan|arthur|thomas|oliver|fred|mark|james|alex\b|tom\b/i;

/**
 * The narrator: an English voice, a clear female one first (British, then
 * any), natural voices before older ones. The person: a male English voice,
 * never the narrator's. Either may be missing.
 */
export function pickVoices<V extends VoiceLike>(
  voices: V[],
): { narrator?: V; person?: V } {
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const natural = (v: V) =>
    /natural|neural|online|google/i.test(v.name) ? 0 : 1;
  const british = (v: V) => (v.lang.toLowerCase() === "en-gb" ? 0 : 1);
  const ranked = (list: V[]) =>
    [...list].sort(
      (a, b) => natural(a) - natural(b) || british(a) - british(b),
    );
  const narrator =
    ranked(
      english.filter((v) => FEMALE.test(v.name) && !MALE.test(v.name)),
    )[0] ?? ranked(english)[0];
  const person =
    ranked(english.filter((v) => MALE.test(v.name) && v !== narrator))[0] ??
    ranked(english.filter((v) => v !== narrator))[0];
  return { narrator, person };
}

function synth(): SpeechSynthesis | undefined {
  return typeof window !== "undefined" ? window.speechSynthesis : undefined;
}

/** Ask for the voices early: some browsers load them late. */
export function warmVoices() {
  synth()?.getVoices();
}

/** About how long the words take to read, for when there is no sound. */
export function readingTime(text: string): number {
  return 1200 + text.split(/\s+/).length * 330;
}

/**
 * Say the words in that speaker's voice. Resolves when they have been said,
 * when they are stopped, or after their reading time if speech fails.
 */
export function say(speaker: Speaker, text: string): Promise<void> {
  const speech = synth();
  if (!speech)
    return new Promise((done) => setTimeout(done, readingTime(text)));
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = pickVoices(speech.getVoices());
    const voice = voices[speaker] ?? voices.narrator ?? null;
    if (!voice) {
      // No English voice here: the captions carry on at reading pace.
      setTimeout(resolve, readingTime(text));
      return;
    }
    utterance.voice = voice;
    utterance.lang = voice.lang;
    // One voice for both (a browser with a single English voice): the
    // person speaks lower, so the two still sound apart.
    const shared = !voices.person || voices.person === voices.narrator;
    utterance.pitch = speaker === "person" && shared ? 0.7 : 1;
    utterance.rate = speaker === "narrator" ? 0.98 : 1.02;
    let finished = false;
    let started = false;
    // Gave up on speech: its "ended" no longer ends the line.
    let quiet = false;
    const began = performance.now();
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(silent);
      resolve();
    };
    // A browser that never says "ended" does not hold the walkthrough up.
    const timer = setTimeout(done, readingTime(text) * 2 + 4000);
    // Nothing heard after two seconds (no voices, or speech blocked): the
    // captions carry on at reading pace instead.
    const unheard = () => {
      if (started || finished || quiet) return;
      quiet = true;
      speech.cancel();
      clearTimeout(timer);
      const left = readingTime(text) - (performance.now() - began);
      setTimeout(done, Math.max(left, 0));
    };
    const silent = setTimeout(unheard, 2000);
    utterance.onstart = () => {
      started = true;
    };
    utterance.onend = () => {
      if (!quiet) done();
    };
    // Failing before a word was said is the same as never being heard.
    utterance.onerror = () => {
      if (!started) unheard();
      else if (!quiet) done();
    };
    speech.speak(utterance);
  });
}

/** Stops whatever is being said now. */
export function hush() {
  synth()?.cancel();
}
