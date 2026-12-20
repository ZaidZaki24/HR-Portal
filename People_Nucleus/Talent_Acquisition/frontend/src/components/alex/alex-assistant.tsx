"use client";

/**
 * Alex — the portal's voice assistant. Tap the orb (or the hub's mic button) to
 * talk. There is no wake word: the microphone is closed until you tap, and it
 * is closed again when the conversation ends (N-6, docs/decisions.md).
 *
 * ONE SpeechRecognition instance serves a conversation and just switches modes
 * (command → confirm). We never create a new recognizer per command — that
 * instance churn is what made Chrome go deaf after a couple of uses. While Alex
 * is speaking (ElevenLabs or browser voice) the mic is closed so it never hears
 * itself, and it reopens only when Alex is waiting for your answer.
 *
 * Spoken replies are the person's choice (spoken-replies.ts): off by default,
 * so Alex answers in writing, even to a spoken question. The switch is in the
 * panel's header and is remembered per user; the written answer always shows.
 *
 * Voice is optional. Chrome's speech recognition streams audio to Google, which
 * some networks (and every non-Chrome browser) can't reach; when it fails Alex
 * says why and the panel's text box does the same job — type a command, answer a
 * follow-up, or type "yes" to confirm.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { X, Sparkles, Loader2, Check, ArrowUp, MicOff, Volume2, VolumeX } from "lucide-react";
import { alexApi, alexLimitMessage, getRole, getSession, taApi } from "@/lib/api";
import { toast } from "sonner";
import { readSpokenReplies, writeSpokenReplies, shouldSpeak, readingMs, SPOKEN_REPLIES_EVENT } from "./spoken-replies";
import { executeAlex, quickParse, ruleParse, confirmText, isMutating, canonicalize, type AlexAction } from "./execute";
import { onChatReply, requisitionChatPhase, type ChatReply } from "./alex-form-bus";
import { AlexMascot } from "./alex-mascot";
import { cn } from "@/lib/utils";

type Phase = "idle" | "listening" | "thinking" | "confirm" | "executing" | "done" | "error";
type Mode = "off" | "idle" | "command" | "confirm" | "busy";

const YES = /\b(yes|yeah|yep|yup|sure|ok|okay|okey|do it|go ahead|confirm|confirmed|please|correct|right|affirmative|proceed|absolutely)\b/;
const NO = /\b(no|nope|nah|cancel|stop|don'?t|do not|never ?mind|wrong|negative|abort|forget it)\b/;
// A yes/no only counts said on its own: in an open-plan office a nearby
// "okay, no problem" must not answer "shall I move them?".
const SHORT_REPLY = 5;
const clean = (s: string) => (s || "").replace(/\s*[—–]\s*/g, ", ");
// Emoji read aloud come out as "check mark button"; the panel keeps them.
const spoken = (s: string) => clean(s).replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/\s{2,}/g, " ").trim();
// Mid-conversation, these end it instead of being sent to the requisition chat.
const STOP_TALKING = /^\s*(cancel|stop|never ?mind|that'?s all|that is all|exit|bye|goodbye|thanks,? that'?s it)\b/i;
const onNewReqPage = () => typeof location !== "undefined" && location.pathname.replace(/\/$/, "") === "/talent-acquisition/new";

function AlexBubble({ children, error }: { children: React.ReactNode; error?: boolean }) {
  return (
    <div className={cn(
      "max-w-[88%] self-start rounded-2xl rounded-bl-md px-4 py-3 text-[15px] leading-relaxed",
      error ? "bg-danger/10 text-danger" : "bg-jazz-50 text-foreground dark:bg-jazz-500/10",
    )}>{children}</div>
  );
}
function UserBubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm leading-relaxed text-primary-foreground">
      {children}
    </div>
  );
}
function TypingBubble() {
  return (
    <div className="self-start rounded-2xl rounded-bl-md bg-jazz-50 px-4 py-3.5 dark:bg-jazz-500/10">
      <div className="flex items-center gap-1.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-2 w-2 rounded-full bg-muted-foreground/60" style={{ animation: `alexTyping 1s ${i * 0.15}s infinite` }} />
        ))}
      </div>
    </div>
  );
}

export function AlexAssistant({ hideLauncher = false }: { hideLauncher?: boolean } = {}) {
  const router = useRouter();
  const qc = useQueryClient();

  const [supported, setSupported] = React.useState(true);
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [heard, setHeard] = React.useState("");
  const [command, setCommand] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [typed, setTyped] = React.useState("");
  // Why voice is unavailable, in words for the panel ("" while voice works).
  const [voiceIssue, setVoiceIssue] = React.useState("");
  const voiceIssueRef = React.useRef("");
  const typeRef = React.useRef<HTMLInputElement>(null);
  const typedRef = React.useRef(""); // mirror of `typed` for the recognizer callback

  const recRef = React.useRef<any>(null);
  const modeRef = React.useRef<Mode>("off");
  const runningRef = React.useRef(false);
  const startingRef = React.useRef(false);
  const lastActivityRef = React.useRef(0);
  const speakingRef = React.useRef(false);      // true while Alex talks → ignore mic
  const voiceOnRef = React.useRef(true);   // false: mic blocked or missing, or the tour is on
  const phaseRef = React.useRef<Phase>("idle");
  const segFinalRef = React.useRef("");          // finalized text for the current read
  const capturedRef = React.useRef("");
  const decidedRef = React.useRef<"" | "yes" | "no">("");
  const pendingRef = React.useRef<AlexAction | null>(null);
  const followupRef = React.useRef<((ans: string) => void) | null>(null);
  const ctxRef = React.useRef<{ currentJobId?: string; currentJobTitle?: string } | null>(null);
  const historyRef = React.useRef<{ u: string; a: string }[]>([]);
  const silenceRef = React.useRef<any>(null);
  const closeRef = React.useRef<any>(null);
  const voiceRef = React.useRef<SpeechSynthesisVoice | null>(null);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const voiceFailsRef = React.useRef(0);
  const hintRef = React.useRef<any>(null);
  // Talking to the requisition chat: Alex forwarded the user's words and is
  // waiting for its reply (chatWait), and keeps the conversation going hands-free
  // until it ends (convo).
  const chatWaitRef = React.useRef(false);
  const convoRef = React.useRef(false);
  // Alex just asked a question ("Which Ali?", "Shall I create a requisition for
  // it?"): keep listening for the answer without another tap.
  const askedRef = React.useRef(false);
  const chatTimerRef = React.useRef<any>(null);
  const chatSpeechRef = React.useRef<Promise<void>>(Promise.resolve());
  // Each utterance gets an id: when a newer one replaces it, the old one's
  // "finished" (and its fallback timer) must not run the old turn's next step.
  const speechIdRef = React.useRef(0);
  // Bumped whenever the user starts something new, so a reply that finishes
  // speaking later doesn't reopen listening over it.
  const turnRef = React.useRef(0);
  // Did the mic pick up any sound since Alex started listening? Silence from a
  // live mic and a dead mic look the same otherwise.
  const soundSeenRef = React.useRef(false);
  // When the first words of the current command arrived, and the hard stop for
  // it: with people talking nearby the "silence" that ends a command may never come.
  const cmdStartRef = React.useRef(0);
  const capRef = React.useRef<any>(null);
  // Spoken replies: off unless this person turned them on (remembered per user).
  const [spokenOn, setSpokenOn] = React.useState(false);
  const spokenRef = React.useRef(false);
  const lastTextRef = React.useRef("");          // the answer on screen, for reading time
  const hoverRef = React.useRef(false);          // pointer over the panel: keep it open
  const prefUser = () => { const s = getSession(); return s?.email || s?.sub || null; };

  const setP = (p: Phase) => { phaseRef.current = p; setPhase(p); };
  // The guided tour narrates aloud; the mic stays closed for its whole run.
  const tourOn = () => typeof window !== "undefined" && (window as any).__alexTourOn === true;
  const SR = React.useMemo(
    () => (typeof window !== "undefined" ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null),
    [],
  );

  function beep(freq = 880) {
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      const ctx = new AC(); const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.2);
      o.start(); o.stop(ctx.currentTime + 0.22); o.onended = () => ctx.close();
    } catch { /* */ }
  }
  function pickVoice() {
    try {
      const voices = window.speechSynthesis.getVoices() || [];
      if (!voices.length) return;
      const prefer = [/google us english/i, /samantha/i, /ava/i, /allison/i, /jenny/i, /aria/i, /natural/i, /premium/i];
      let v: SpeechSynthesisVoice | undefined;
      for (const re of prefer) { v = voices.find((x) => re.test(x.name) && /en/i.test(x.lang)); if (v) break; }
      voiceRef.current = v || voices.find((x) => /en[-_]us/i.test(x.lang)) || voices.find((x) => /^en/i.test(x.lang)) || voices[0] || null;
    } catch { /* */ }
  }
  function stopAudio() {
    try { audioRef.current?.pause(); } catch { /* */ }
    audioRef.current = null;
    try { window.speechSynthesis.cancel(); } catch { /* */ }
  }
  // Speak text; mic input is muted (speakingRef) until the voice finishes, so
  // Alex never hears itself. onDone fires once playback ends.
  async function say(text: string, onDone?: () => void) {
    const t = spoken(text);
    lastTextRef.current = t;
    if (!shouldSpeak(spokenRef.current)) {
      // Written reply only: the text is already on screen. Nothing is fetched
      // or played; the conversation carries on exactly as after speaking.
      stopAudio();
      speakingRef.current = false;
      // Same as after speaking: the mic is closed, and reopened only by a step
      // that waits for an answer (a yes/no, "which role?").
      try { recRef.current?.abort?.(); } catch { /* */ }
      runningRef.current = false; startingRef.current = false;
      const id = ++speechIdRef.current;
      setTimeout(() => { if (id === speechIdRef.current) onDone?.(); }, 0);
      return;
    }
    stopAudio();
    speakingRef.current = true;
    // Close the microphone while Alex talks. On macOS an open mic with echo
    // cancellation turns all other sound right down, so Alex's own voice came
    // out near-silent on some machines. Reopened as soon as Alex finishes.
    try { recRef.current?.abort?.(); } catch { /* */ }
    runningRef.current = false; startingRef.current = false;
    const id = ++speechIdRef.current;
    let done = false;
    const finishSpeak = () => {
      if (done) return; done = true;
      if (id !== speechIdRef.current) return; // replaced by a newer utterance
      speakingRef.current = false;
      onDone?.(); // the callbacks that wait for an answer reopen the mic themselves

    };
    let blob: Blob | null = null;
    try { blob = await alexApi.tts(t); } catch { blob = null; }
    if (id !== speechIdRef.current) return; // something newer started while fetching the voice
    if (blob) {
      try {
        const url = URL.createObjectURL(blob);
        const a = new Audio(url); audioRef.current = a;
        a.onended = () => { try { URL.revokeObjectURL(url); } catch { /* */ } finishSpeak(); };
        a.onerror = () => { try { URL.revokeObjectURL(url); } catch { /* */ } finishSpeak(); };
        await a.play();
        setTimeout(finishSpeak, Math.min(20000, 1800 + t.length * 90));
        return;
      } catch { audioRef.current = null; /* fall through to browser voice */ }
    }
    try {
      const u = new SpeechSynthesisUtterance(t);
      if (voiceRef.current) u.voice = voiceRef.current;
      u.rate = 1.0; u.pitch = 1.0;
      u.onend = finishSpeak; u.onerror = finishSpeak;
      window.speechSynthesis.speak(u);
      setTimeout(finishSpeak, Math.min(8000, 900 + t.length * 60));
    } catch { finishSpeak(); }
  }
  function speak(text: string) { void say(text); }

  async function computeCtx() {
    try {
      // The live roles, fetched if no page has loaded them yet: on the dashboard
      // the list used to be empty, and Alex then thought "AI Engineer" didn't exist.
      let postings = (qc.getQueryData(["ta-postings"]) as any[]) || [];
      if (!Array.isArray(postings) || !postings.length) {
        try {
          postings = await qc.fetchQuery({
            queryKey: ["ta-postings"], staleTime: 30_000,
            queryFn: async () => ((await taApi.listPostings()) as any)?.postings as any[] || [],
          });
        } catch { postings = []; }
      }
      const jid = new URLSearchParams(location.search).get("job") || undefined;
      const currentJobTitle = jid && Array.isArray(postings) ? postings.find((p) => p.job_id === jid)?.job_title : undefined;
      const jobs = Array.isArray(postings) ? postings.map((p) => p.job_title).filter(Boolean) : [];
      let currentBoard: any;
      let names: string[] = [];
      if (jid) {
        const board = qc.getQueryData(["ta-pipeline", jid]) as any;
        if (board?.columns) {
          const stages: Record<string, number> = {};
          for (const c of board.columns) stages[c.label || c.key] = c.candidates?.length ?? c.count ?? 0;
          currentBoard = { role: currentJobTitle, total: board.total, stages };
          names = board.columns.flatMap((c: any) => (c.candidates || []).map((x: any) => x.name)).filter(Boolean);
        }
      }
      return { ctx: { currentJobId: jid, currentJobTitle }, jobs, currentBoard, names, role: getRole() };
    } catch { return { ctx: {}, jobs: [] as string[], currentBoard: undefined, names: [] as string[], role: null as string | null }; }
  }

  // ── The single recognizer: open only while Alex waits for the person ─────────
  const waitingForPerson = () => modeRef.current === "command" || modeRef.current === "confirm";
  function abortRec() {
    const rec = recRef.current;
    recRef.current = null; runningRef.current = false; startingRef.current = false;
    try { rec?.abort?.(); } catch { /* */ }
  }
  function ensureRec(force = false) {
    if (!SR || !voiceOnRef.current || speakingRef.current || tourOn() || !waitingForPerson()) return;
    if (!force && (runningRef.current || startingRef.current)) return;
    try { recRef.current?.abort?.(); } catch { /* */ }
    runningRef.current = false; startingRef.current = true;
    const rec = new SR();
    soundSeenRef.current = false; // a new session: Chrome reports first sound once per session
    rec.continuous = true; rec.interimResults = true; rec.lang = "en-US"; rec.maxAlternatives = 3;
    rec.onstart = () => { runningRef.current = true; startingRef.current = false; lastActivityRef.current = Date.now(); };
    rec.onaudiostart = () => { lastActivityRef.current = Date.now(); };
    rec.onsoundstart = () => { lastActivityRef.current = Date.now(); soundSeenRef.current = true; };
    rec.onspeechstart = () => { lastActivityRef.current = Date.now(); soundSeenRef.current = true; };
    rec.onresult = (e: any) => onRec(e);
    rec.onerror = (ev: any) => {
      runningRef.current = false; startingRef.current = false;
      const err = ev?.error;
      if (err === "no-speech" || err === "aborted") return; // normal: silence, or we restarted it
      const why =
        err === "not-allowed" || err === "service-not-allowed"
          ? "The microphone is blocked for this site. Allow it in the address bar, or type below."
          : err === "audio-capture"
            ? "No microphone was found. Plug one in, or type below."
            : err === "network"
              ? "Voice needs Google's speech service, which this network is blocking. Type below instead."
              : `Voice isn't working right now (${err}). Type below instead.`;
      noteVoiceIssue(why);
      // Blocked mic / no mic / unreachable service won't fix themselves: stop
      // retrying every few seconds and let typing take over.
      if (err !== "network" || voiceFailsRef.current++ >= 2) voiceOnRef.current = false;
    };
    rec.onend = () => {
      runningRef.current = false;
      // Chrome auto-ends (silence / ~60s); while Alex is still waiting for the
      // person, restart the same instance, and if that fails spin up a fresh one
      // (command mode + the captured text both persist, so a long prompt keeps going).
      if (recRef.current === rec && voiceOnRef.current && !speakingRef.current && !tourOn() && waitingForPerson()) {
        try { rec.start(); startingRef.current = true; }
        catch { startingRef.current = false; ensureRec(true); }
      }
    };
    recRef.current = rec; lastActivityRef.current = Date.now();
    try { rec.start(); } catch { startingRef.current = false; }
  }

  function noteVoiceIssue(why: string) {
    voiceIssueRef.current = why; setVoiceIssue(why);
    // If the panel is waiting on the mic, don't leave it on "Listening…".
    if (phaseRef.current === "listening") requestAnimationFrame(() => typeRef.current?.focus());
  }

  function onRec(e: any) {
    lastActivityRef.current = Date.now(); soundSeenRef.current = true;
    if (voiceIssueRef.current) { voiceIssueRef.current = ""; setVoiceIssue(""); voiceFailsRef.current = 0; }
    if (speakingRef.current) return; // ignore Alex's own voice
    if (!waitingForPerson()) { abortRec(); return; } // nobody asked: close the mic
    let interim = "";
    let gotFinal = false;
    const finished: string[] = []; // phrases the recogniser has closed in this event
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) { segFinalRef.current += r[0].transcript + " "; gotFinal = true; }
      else interim += r[0].transcript + " ";
      if (r.isFinal) finished.push(r[0].transcript);
    }
    const raw = segFinalRef.current + interim;

    if (modeRef.current === "command") {
      if (typedRef.current) return; // the user is typing; don't let the mic overwrite it
      captureCommand(raw, gotFinal);
    } else if (modeRef.current === "confirm") {
      if (decidedRef.current) return;
      // Only finished phrases: live speech arrives word by word, so a nearby
      // "no no, that's wrong…" starts out as a bare "no".
      for (const phrase of finished) {
        const said = phrase.toLowerCase().trim();
        if (!said || said.split(/\s+/).length > SHORT_REPLY) continue; // a sentence, not an answer
        // "No" wins: "no, don't, okay" must not go ahead because it contains "okay".
        if (NO.test(said)) { decidedRef.current = "no"; cancel(); return; }
        if (YES.test(said)) { decidedRef.current = "yes"; confirmYes(); return; }
      }
    }
  }

  /** The command heard so far. */
  function captureCommand(raw: string, gotFinal = false) {
    const cmd = raw.replace(/^[\s,.!?]+/, "").replace(/\s+/g, " ").trim();
    capturedRef.current = cmd; setHeard(cmd);
    if (!cmd) return; // nothing said yet: keep waiting for the command
    clearTimeout(silenceRef.current); clearTimeout(hintRef.current);
    if (!cmdStartRef.current) {
      // A hard stop from the first word: people talking nearby keep the
      // recogniser busy, and the pause that ends a command may never come.
      // Answers to Alex's questions (what the role will own…) run longer.
      cmdStartRef.current = Date.now();
      clearTimeout(capRef.current);
      capRef.current = setTimeout(finalizeCommand, convoRef.current || askedRef.current ? 20000 : 10000);
    }
    // Google marks the end of a sentence (a final result): act shortly after,
    // so a thinking pause ("move Sara Khan… to the panel") isn't cut in two.
    silenceRef.current = setTimeout(finalizeCommand, gotFinal ? 2000 : 2500);
  }

  function beginCommand() {
    turnRef.current++;
    clearTimeout(closeRef.current); clearTimeout(silenceRef.current); clearTimeout(capRef.current); cmdStartRef.current = 0;
    modeRef.current = "command";
    segFinalRef.current = ""; capturedRef.current = "";
    decidedRef.current = ""; pendingRef.current = null; followupRef.current = null; ctxRef.current = null;
    setMessage(""); setCommand(""); setHeard(""); setTyped(""); typedRef.current = "";
    setP("listening");
    beep(880);
    // With no working voice there is nothing to wait for — the text box is the input.
    if (SR && voiceOnRef.current && !voiceIssueRef.current) {
      silenceRef.current = setTimeout(finalizeCommand, 12000); // patient: up to 12s to start speaking
      // Some setups fail silently (the mic gives nothing, no error). If the mic
      // hasn't picked up a single sound after a few seconds, say so and keep the
      // panel open for typing. A live mic that just heard silence ends normally.
      clearTimeout(hintRef.current);
      hintRef.current = setTimeout(() => {
        if (phaseRef.current === "listening" && !capturedRef.current && !typedRef.current && !voiceIssueRef.current
            && !soundSeenRef.current) {
          clearTimeout(silenceRef.current);
          noteVoiceIssue("I can't hear anything. Check your microphone, or type below.");
        }
      }, 6000);
    }
    requestAnimationFrame(() => typeRef.current?.focus());
  }

  /** The typed equivalent of speaking: a command, a follow-up answer, or yes/no. */
  function submitTyped() {
    const text = typed.trim();
    if (!text) return;
    setTyped(""); typedRef.current = "";
    clearTimeout(silenceRef.current);
    if (phaseRef.current === "confirm") {
      if (NO.test(text.toLowerCase())) { decidedRef.current = "no"; cancel(); }
      else if (YES.test(text.toLowerCase())) { decidedRef.current = "yes"; confirmYes(); }
      else { setMessage(`${message} Please answer yes or cancel.`); }
      return;
    }
    modeRef.current = "busy"; segFinalRef.current = "";
    const fu = followupRef.current; followupRef.current = null;
    if (fu) { setCommand(text); fu(text); return; }
    void onCommand(text);
  }

  // Let other parts of the page drive Alex — the hub's "Ask Alex" box (typed)
  // and its mic button — through the exact same pipeline as speaking or typing.
  // Reassigned every render so the window listeners never call a stale closure.
  const askRef = React.useRef<(t: string) => void>(() => {});
  const listenRef = React.useRef<() => void>(() => {});
  askRef.current = (raw: string) => {
    const text = (raw || "").trim();
    if (!text) return;
    clearTimeout(silenceRef.current);
    modeRef.current = "busy"; segFinalRef.current = "";
    const fu = followupRef.current; followupRef.current = null;
    if (fu) { setCommand(text); fu(text); return; }
    void onCommand(text);
  };
  listenRef.current = () => { pushToTalk(); };

  function finalizeCommand() {
    clearTimeout(silenceRef.current); clearTimeout(capRef.current); cmdStartRef.current = 0;
    if (modeRef.current !== "command") return;
    modeRef.current = "busy"; segFinalRef.current = "";
    abortRec(); // the command is in; the mic stays closed until Alex asks again
    const text = capturedRef.current.trim();
    const fu = followupRef.current; followupRef.current = null;
    if (fu) { if (text) { fu(text); } else { fail("I didn't catch that. Please try again."); } return; }
    if (!text && (convoRef.current || askedRef.current)) {
      convoRef.current = false; askedRef.current = false;
      setMessage("I'll be right here. Tap me when you want to carry on."); setP("done");
      scheduleReset(3200);
      return;
    }
    if (!text) { fail("I didn't catch that. Please try again.", false); return; }
    void onCommand(text);
  }

  async function onCommand(text: string) {
    turnRef.current++;
    askedRef.current = false;
    setCommand(text); setHeard(""); setMessage(""); setP("thinking");
    const { ctx, jobs, currentBoard, names, role } = await computeCtx();
    ctxRef.current = ctx;
    try {
      // On the New Requisition page the chat is the conversation: what you say
      // goes straight to it (no interpreter round-trip to misread a bare "L2",
      // "Karachi" or "approve it"), unless it's a plain "go to …" or "stop".
      const inConvo = onNewReqPage() && requisitionChatPhase() !== null && requisitionChatPhase() !== "done";
      if (inConvo && STOP_TALKING.test(text)) {
        convoRef.current = false;
        setMessage("Okay. Your requisition is saved on this page, pick it up any time."); setP("done");
        say("Okay. Your requisition is saved on this page, pick it up any time.", () => scheduleReset(1600));
        return;
      }
      let action = quickParse(text);
      if (!action && inConvo) action = { tool: "requisition_chat", args: {} };
      // Plain board commands matched against the roles and names on screen;
      // anything the rules aren't sure of still goes to the interpreter.
      if (!action) action = ruleParse(text, { jobs, names, currentJob: ctx.currentJobTitle });
      if (!action) {
        action = await alexApi.interpret(text, {
          path: typeof location !== "undefined" ? location.pathname + location.search : "",
          jobs, currentJob: ctx.currentJobTitle, currentBoard, role,
          history: historyRef.current.slice(-6),
        });
      }
      action = await canonicalize({ ...action!, transcript: text }, qc, ctx);
      // remember the turn so follow-ups ("add grade L2") keep context
      historyRef.current.push({ u: text, a: `[${action!.tool}] ${(action!.say || "").trim()}`.trim() });
      if (historyRef.current.length > 8) historyRef.current.splice(0, historyRef.current.length - 8);
      if (isMutating(action!)) {
        pendingRef.current = action!;
        const q = confirmText(action!) || "Shall I go ahead?";
        setMessage(q); setP("confirm");
        say(q, beginConfirm); // speak the question, THEN listen for yes/no
      } else {
        await runAction(action!);
      }
    } catch (e) { fail(alexLimitMessage(e) || "Sorry, I hit a snag understanding that."); }
  }

  function beginConfirm() {
    if (phaseRef.current !== "confirm") return;
    segFinalRef.current = ""; decidedRef.current = ""; modeRef.current = "confirm";
    clearTimeout(silenceRef.current);
    silenceRef.current = setTimeout(() => { if (modeRef.current === "confirm" && !decidedRef.current) cancel(); }, 16000);
    ensureRec(true); // listen for the yes or no
  }

  function confirmYes() {
    if (phaseRef.current !== "confirm") return;
    clearTimeout(silenceRef.current);
    decidedRef.current = "yes"; modeRef.current = "busy";
    const a = pendingRef.current;
    if (a) void runAction(a); else cancel();
  }
  function cancel() {
    clearTimeout(silenceRef.current);
    modeRef.current = "busy";
    setMessage("Okay, cancelled."); setP("done");
    say("Okay, cancelled.", () => scheduleReset(1600));
  }

  async function runAction(action: AlexAction, retry = 0) {
    modeRef.current = "busy"; setP("executing");
    // Say what's happening right away ("Opening the AI Engineer pipeline…") so the
    // user never faces a silent wait.
    setMessage(action.say ? clean(action.say) : "Working on that…");
    // Never leave an indefinite spinner: if the action stalls, stop and offer a way out.
    const slow = setTimeout(() => {
      if (phaseRef.current === "executing")
        fail("That's taking longer than expected. Please try again, or open it from the menu on the left.");
    }, 15000);
    try {
      const res = await executeAlex(action, qc, ctxRef.current || undefined);
      clearTimeout(slow);
      if (phaseRef.current !== "executing") return; // already timed out — don't override
      // Remember what Alex really said ("which Ali?"), so the next answer has its question.
      const last = historyRef.current[historyRef.current.length - 1];
      if (last && (res.summary || res.ask)) last.a = `[${action.tool}] ${res.summary || res.ask}`;
      if (res.awaitChat) {
        // The requisition chat answers; onChatReply speaks it.
        if (res.navigate) router.push(res.navigate);
        awaitChatReply();
        return;
      }
      if (res.needs === "job") {
        if (retry >= 2) { fail("I still couldn't tell which role. Open that role's pipeline and try again."); return; }
        pendingRef.current = action;
        const ask = res.ask || "Which role?";
        setMessage(ask); setP("listening"); setHeard("");
        // Speak the question, then capture the answer as a follow-up command.
        say(ask, () => {
          followupRef.current = (ans) => void runAction({ ...action, args: { ...(action.args || {}), job: ans } }, retry + 1);
          segFinalRef.current = ""; capturedRef.current = "";
          modeRef.current = "command";
          clearTimeout(silenceRef.current);
          silenceRef.current = setTimeout(finalizeCommand, 8000);
          ensureRec(true); // listen for the answer
        });
        return;
      }
      setMessage(clean(res.summary)); setP("done");
      if (res.navigate) router.push(res.navigate);
      const asks = /\?\s*$|say the full name|which (one|role|candidate)/i.test(res.summary.trim());
      const turn = turnRef.current;
      say(res.summary, () => {
        if (turn !== turnRef.current) return; // the user already moved on
        if (asks) { askedRef.current = true; listenFollowup(); }
        else scheduleReset(2400); // keep the card up until Alex finishes speaking
      });
    } catch (e) { clearTimeout(slow); fail(alexLimitMessage(e) || "Sorry, I hit a snag doing that."); }
  }

  function awaitChatReply(ms = 45000) {
    chatWaitRef.current = true; convoRef.current = true;
    modeRef.current = "busy"; setP("thinking");
    clearTimeout(chatTimerRef.current);
    chatTimerRef.current = setTimeout(() => {
      if (!chatWaitRef.current) return;
      chatWaitRef.current = false; convoRef.current = false;
      fail("The requisition page is taking longer than usual. It will show its reply there when it's done.");
    }, ms);
  }

  /** Speak one chat reply. Replies are queued so a quick "drafting now" and the
   *  drafted JD that follows never talk over each other. */
  function speakChatReply(r: ChatReply) {
    chatSpeechRef.current = chatSpeechRef.current.then(() => new Promise<void>((resolve) => {
      setMessage(clean(r.text));
      // If this line gets cut off by something newer, don't hold up the queue.
      const release = setTimeout(resolve, Math.min(20000, 2500 + r.text.length * 90));
      if (!r.final) {
        // More is coming in this turn (the JD is being drafted).
        setP("executing");
        awaitChatReply(90000);
        say(r.text, () => { clearTimeout(release); resolve(); });
        return;
      }
      chatWaitRef.current = false; clearTimeout(chatTimerRef.current);
      const over = r.phase === "done";
      if (over) convoRef.current = false;
      setP(r.error ? "error" : "done");
      const turn = turnRef.current;
      say(r.text, () => {
        clearTimeout(release); resolve();
        if (turn !== turnRef.current) return; // the user already moved on
        if (over || !convoRef.current) scheduleReset(2400);
        else listenFollowup();
      });
    }));
  }

  /** Follow-up: listen for the answer to what Alex just asked, without
   *  another tap, keeping the question on screen. */
  function listenFollowup() {
    clearTimeout(closeRef.current); clearTimeout(silenceRef.current); clearTimeout(hintRef.current);
    clearTimeout(capRef.current); cmdStartRef.current = 0;
    segFinalRef.current = ""; capturedRef.current = ""; decidedRef.current = "";
    pendingRef.current = null; followupRef.current = null;
    setHeard(""); setCommand(""); setTyped(""); typedRef.current = "";
    modeRef.current = "command"; setP("listening");
    beep(660);
    if (SR && voiceOnRef.current && !voiceIssueRef.current) silenceRef.current = setTimeout(finalizeCommand, 15000);
    ensureRec(true);
    requestAnimationFrame(() => typeRef.current?.focus());
  }

  function fail(msg: string, speakIt = true) {
    setMessage(clean(msg)); setP("error"); lastTextRef.current = clean(msg);
    if (speakIt) say(msg, () => scheduleReset(2200)); else scheduleReset(3200);
  }

  // Return to idle after a conversation: the mic is closed until the next tap.
  function scheduleReset(delay = 4200) {
    clearTimeout(closeRef.current);
    // Not read aloud: leave the written answer up long enough to read it.
    const hold = spokenRef.current ? delay : Math.max(delay, readingMs(lastTextRef.current));
    const run = () => {
      if (hoverRef.current) { closeRef.current = setTimeout(run, 1500); return; } // still reading it
      if (convoRef.current && !chatWaitRef.current && phaseRef.current === "listening") return; // still talking
      setMessage(""); setCommand(""); setHeard("");
      pendingRef.current = null; followupRef.current = null;
      segFinalRef.current = ""; capturedRef.current = ""; decidedRef.current = "";
      modeRef.current = "idle"; setP("idle");
      abortRec();
    };
    closeRef.current = setTimeout(run, hold);
  }

  function toggleSpoken() {
    const on = !spokenRef.current;
    spokenRef.current = on; setSpokenOn(on);
    writeSpokenReplies(on, prefUser());
    if (!on) stopAudio(); // stop talking now; the written answer stays
  }

  function closeOrb() {
    clearTimeout(closeRef.current); clearTimeout(silenceRef.current); clearTimeout(chatTimerRef.current);
    chatWaitRef.current = false; convoRef.current = false; askedRef.current = false;
    stopAudio(); speakingRef.current = false;
    setMessage(""); setCommand(""); setHeard("");
    pendingRef.current = null; followupRef.current = null; decidedRef.current = "";
    segFinalRef.current = ""; capturedRef.current = "";
    modeRef.current = "idle"; setP("idle");
    abortRec();
  }

  function pushToTalk() {
    const p = phaseRef.current;
    if (p === "listening" || p === "confirm") { typeRef.current?.focus(); return; }
    if (p === "thinking" || p === "executing") return;
    if (SR) {
      // Tapping Alex means "I want to talk": a fresh chance for the mic
      // (e.g. after allowing it, or after anything switched listening off).
      if (!voiceOnRef.current) { voiceOnRef.current = true; voiceFailsRef.current = 0; }
      if (modeRef.current === "off") modeRef.current = "idle";
    }
    beginCommand();
    ensureRec(true); // the mic opens only now, on the tap
  }

  // Today's spoken replies used up: say so once, then keep using the free
  // browser voice (the written answer is always on screen).
  React.useEffect(() => {
    let told = false;
    const onLimit = () => {
      if (told) return; told = true;
      toast.message("Today's spoken replies from Alex are used up", {
        description: "Alex keeps answering in writing and with the basic browser voice. They reset at midnight.",
      });
    };
    window.addEventListener("alex:voice-limit", onLimit);
    return () => window.removeEventListener("alex:voice-limit", onLimit);
  }, []);

  // ── Mount: nothing listens until the person taps ──────────────────────────────
  React.useEffect(() => {
    if (!SR) {
      // No speech recognition in this browser: Alex still works by typing.
      noteVoiceIssue("This browser can't do voice. Type below, or use Chrome to talk to Alex.");
      return;
    }
    pickVoice();
    try { window.speechSynthesis.addEventListener("voiceschanged", pickVoice); } catch { /* */ }
    // Switch voice ON here, explicitly. The cleanup below switches it off, and
    // React (strict mode, dev) mounts → cleans up → mounts again — without this
    // the second mount inherited "off" and a tap could never open the mic.
    voiceOnRef.current = true;
    modeRef.current = "idle";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeOrb(); };
    window.addEventListener("keydown", onKey);
    // The guided tour narrates aloud, so the mic stays closed while it runs.
    // Pause/resume pair up: a second pause before the resume (the tour restarted)
    // must not record "off" as the state to come back to.
    let prevVoiceOn = voiceOnRef.current;
    let paused = false;
    const onPauseMic = () => {
      if (!paused) { prevVoiceOn = voiceOnRef.current; paused = true; }
      voiceOnRef.current = false; modeRef.current = "off"; abortRec();
    };
    const onResumeMic = () => {
      paused = false; voiceOnRef.current = prevVoiceOn; modeRef.current = "idle";
    };
    window.addEventListener("alex:pause-mic", onPauseMic);
    window.addEventListener("alex:resume-mic", onResumeMic);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("alex:pause-mic", onPauseMic);
      window.removeEventListener("alex:resume-mic", onResumeMic);
      try { window.speechSynthesis.removeEventListener("voiceschanged", pickVoice); } catch { /* */ }
      voiceOnRef.current = false; modeRef.current = "off";
      abortRec();
      clearTimeout(silenceRef.current); clearTimeout(closeRef.current);
      stopAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The remembered choice, and changes made elsewhere (the guided tour's
  // switch, or another tab).
  React.useEffect(() => {
    const sync = () => { const on = readSpokenReplies(prefUser()); spokenRef.current = on; setSpokenOn(on); };
    sync();
    const onPref = () => { sync(); if (!spokenRef.current) stopAudio(); };
    window.addEventListener(SPOKEN_REPLIES_EVENT, onPref);
    window.addEventListener("storage", onPref);
    return () => {
      window.removeEventListener(SPOKEN_REPLIES_EVENT, onPref);
      window.removeEventListener("storage", onPref);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hub-driven commands — registered independently of voice support so the
  // typed "Ask Alex" box works even where SpeechRecognition is unavailable.
  React.useEffect(() => {
    const onAsk = (e: Event) => askRef.current(String((e as CustomEvent)?.detail?.text || ""));
    const onListen = () => listenRef.current();
    window.addEventListener("alex:ask", onAsk as EventListener);
    window.addEventListener("alex:listen", onListen);
    return () => {
      window.removeEventListener("alex:ask", onAsk as EventListener);
      window.removeEventListener("alex:listen", onListen);
    };
  }, []);

  // Replies from the requisition chat, spoken only when Alex sent the words
  // (typing on the page itself stays silent).
  // ── Where Alex sits: draggable, remembered, kept on screen ────────────────────
  // Stored as the gap to the bottom-right corner, so a resized window keeps it put.
  const ORB = 80, EDGE = 8;
  const [pos, setPos] = React.useState({ right: 24, bottom: 24 });
  const [dragging, setDragging] = React.useState(false);
  const [, setViewport] = React.useState(0); // re-render (re-place the panel) on resize
  const dragRef = React.useRef<{ x: number; y: number; right: number; bottom: number; moved: boolean } | null>(null);
  const draggedRef = React.useRef(false); // swallow the click that ends a drag
  const clampPos = (p: { right: number; bottom: number }) => ({
    right: Math.round(Math.min(Math.max(p.right, EDGE), window.innerWidth - ORB - EDGE)),
    bottom: Math.round(Math.min(Math.max(p.bottom, EDGE), window.innerHeight - ORB - EDGE)),
  });
  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("alex:position") || "null");
      if (saved && Number.isFinite(saved.right) && Number.isFinite(saved.bottom)) setPos(clampPos(saved));
    } catch { /* */ }
    const onResize = () => { setPos((p) => clampPos(p)); setViewport(window.innerWidth * 10000 + window.innerHeight); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function onOrbPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY, right: pos.right, bottom: pos.bottom, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onOrbPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return; // a click, not a drag (yet)
    if (!d.moved) { d.moved = true; setDragging(true); }
    setPos(clampPos({ right: d.right - dx, bottom: d.bottom - dy }));
  }
  function onOrbPointerUp(e: React.PointerEvent<HTMLButtonElement>) {
    const d = dragRef.current;
    dragRef.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* */ }
    if (!d?.moved) return;
    draggedRef.current = true; // the click event that follows must not open Alex
    setDragging(false);
    setPos((p) => { try { localStorage.setItem("alex:position", JSON.stringify(p)); } catch { /* */ } return p; });
  }
  function onOrbClick() {
    if (draggedRef.current) { draggedRef.current = false; return; }
    pushToTalk();
  }
  // Open the panel toward the middle of the screen so it never runs off an edge.
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  const orbLeft = vw - pos.right - ORB, orbTop = vh - pos.bottom - ORB;
  const onLeft = orbLeft + ORB / 2 < vw / 2, onTop = orbTop + ORB / 2 < vh / 2;
  const anchor: React.CSSProperties = {
    ...(onLeft ? { left: orbLeft } : { right: pos.right }),
    ...(onTop ? { top: orbTop } : { bottom: pos.bottom }),
  };

  React.useEffect(() => onChatReply((r) => {
    if (!chatWaitRef.current) return;
    speakChatReply(r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  void supported;

  const active = phase !== "idle";
  const spin = phase === "thinking" || phase === "executing" ? 1.1
    : phase === "listening" ? 1.8
    : phase === "confirm" ? 3 : 7;

  return (
    <>
      <style>{`
        @keyframes alexSpin { to { transform: rotate(360deg) } }
        @keyframes alexSpinR { to { transform: rotate(-360deg) } }
        @keyframes alexBreathe { 0%,100%{transform:scale(1)} 50%{transform:scale(1.06)} }
        @keyframes alexBar { 0%,100%{transform:scaleY(.3)} 50%{transform:scaleY(1)} }
        @keyframes alexTyping { 0%,60%,100%{opacity:.3;transform:translateY(0)} 30%{opacity:1;transform:translateY(-3px)} }
      `}</style>

      <div
        className={cn("fixed z-50 flex gap-3 print:hidden", onTop ? "flex-col-reverse" : "flex-col", onLeft ? "items-start" : "items-end")}
        style={anchor}
      >
        {active && (
          <div className="w-[360px] max-w-[calc(100vw-3rem)] rounded-2xl border border-border bg-card/95 p-4 shadow-xl backdrop-blur"
            onPointerEnter={() => { hoverRef.current = true; }}
            onPointerLeave={() => { hoverRef.current = false; }}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
                <Sparkles className="h-3.5 w-3.5" /> Alex
              </div>
              <button onClick={toggleSpoken} role="switch" aria-checked={spokenOn} data-testid="alex-spoken-replies"
                title={spokenOn
                  ? "Alex reads replies aloud and shows them in writing. Click to switch to written replies only."
                  : "Alex replies in writing. Click to also hear replies read aloud."}
                className={cn(
                  "ml-auto inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  spokenOn ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground",
                )}>
                {spokenOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                Spoken replies {spokenOn ? "on" : "off"}
              </button>
              <button onClick={closeOrb} aria-label="Dismiss"
                className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              {phase === "listening" && !!message && <AlexBubble>{message}</AlexBubble>}
              {phase === "listening" && (
                heard ? <UserBubble>{heard}</UserBubble>
                  : <p className="px-1 text-sm text-muted-foreground">
                      {voiceIssue ? "What can I do for you?" : "Listening… or type below."}
                    </p>
              )}
              {command && phase !== "listening" && <UserBubble>{command}</UserBubble>}

              {(phase === "thinking" || phase === "executing") && (
                <>
                  {!!message && <AlexBubble>{message}</AlexBubble>}
                  <TypingBubble />
                </>
              )}
              {phase === "confirm" && (
                <>
                  <AlexBubble>{message}</AlexBubble>
                  <div className="flex gap-2 pt-0.5">
                    <button onClick={confirmYes}
                      className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-sm font-semibold text-primary-foreground hover:opacity-90">
                      <Check className="h-4 w-4" /> Yes
                    </button>
                    <button onClick={cancel}
                      className="rounded-full border border-border px-4 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
                      Cancel
                    </button>
                  </div>
                  <p className="pl-1 text-xs text-muted-foreground">Say “yes” or “cancel”.</p>
                </>
              )}
              {(phase === "done" || phase === "error") && <AlexBubble error={phase === "error"}>{message}</AlexBubble>}
            </div>

            {voiceIssue && (phase === "listening" || phase === "confirm") && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
                <MicOff className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {voiceIssue}
              </p>
            )}
            {(phase === "listening" || phase === "confirm") && (
              <form className="mt-3 flex items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5 focus-within:ring-2 focus-within:ring-ring"
                onSubmit={(e) => { e.preventDefault(); submitTyped(); }}>
                <label htmlFor="alex-type" className="sr-only">Type to Alex</label>
                <input
                  id="alex-type" ref={typeRef} value={typed} autoComplete="off"
                  onChange={(e) => { setTyped(e.target.value); typedRef.current = e.target.value; clearTimeout(silenceRef.current); }}
                  placeholder={phase === "confirm" ? "Type yes or cancel" : "Type to Alex, e.g. open the pipeline"}
                  className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
                />
                <button type="submit" disabled={!typed.trim()} aria-label="Send to Alex"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40">
                  <ArrowUp className="h-4 w-4" />
                </button>
              </form>
            )}
          </div>
        )}

        {!hideLauncher && (
        <button
          onClick={onOrbClick}
          onPointerDown={onOrbPointerDown}
          onPointerMove={onOrbPointerMove}
          onPointerUp={onOrbPointerUp}
          onPointerCancel={onOrbPointerUp}
          data-tour="alex-orb"
          title="Tap to talk or type to Alex. Drag to move."
          aria-label="Tap to talk to Alex (drag to move)"
          className={cn(
            "group relative h-20 w-20 shrink-0 touch-none select-none",
            dragging ? "cursor-grabbing scale-110" : "cursor-pointer transition-transform hover:scale-105 active:scale-95",
          )}
        >
          {/* warm glow behind the star — intensifies while Alex is listening/working */}
          <span className="absolute inset-0 rounded-full blur-xl"
            style={{
              background: "radial-gradient(closest-side, rgba(216,70,120,0.82), rgba(124,28,95,0.2) 65%, transparent 75%)",
              opacity: phase === "listening" || phase === "thinking" || phase === "executing" ? 0.95 : 0.5,
              animation: `alexBreathe ${phase === "listening" ? spin * 0.7 : spin}s ease-in-out infinite`,
            }} />
          {/* the Alex star mascot */}
          <span className="absolute inset-0 flex items-center justify-center">
            <AlexMascot size={76} />
          </span>
          {/* status chip, bottom-right */}
          {(phase === "thinking" || phase === "executing" || phase === "listening" || phase === "done" || phase === "error") && (
            <span className={cn(
              "absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full text-white shadow-md ring-2 ring-background",
              phase === "error" ? "bg-danger" : phase === "done" ? "bg-emerald-500" : "bg-primary",
            )}>
              {phase === "thinking" || phase === "executing" ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : phase === "listening" ? (
                  <span className="flex h-3 items-end gap-[2px]">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="w-[2px] rounded-full bg-white" style={{ height: "100%", transformOrigin: "bottom", animation: `alexBar .9s ${i * 0.12}s ease-in-out infinite` }} />
                    ))}
                  </span>
                ) : phase === "done" ? <Check className="h-3.5 w-3.5" />
                : phase === "error" ? <X className="h-3.5 w-3.5" /> : null}
            </span>
          )}
        </button>
        )}
      </div>
    </>
  );
}
