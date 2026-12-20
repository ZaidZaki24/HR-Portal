"use client";

import { ConversationProvider, useConversation } from "@elevenlabs/react";
import {
  Check,
  Eye,
  Loader2,
  Maximize2,
  Mic,
  PhoneOff,
  RotateCcw,
  SendHorizontal,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import {
  endVoiceSession,
  startVoiceSession,
  voiceTurn,
  type VoiceMessage,
  type VoiceSession,
} from "@/app/(app)/voice-actions";
import { JwDisc } from "@/components/brand/brand";
import {
  ALEX_ANSWER,
  ALEX_ASK,
  ALEX_STATE,
  takeQuestion,
  tell,
} from "@/lib/tour";
import { sourceList, uiTarget, type UiAction } from "@/lib/voice/client-tools";
import {
  sending,
  type ListenEvent,
  type ListenState,
} from "@/lib/voice/listening";
import {
  endedByItself,
  sessionGuard,
  voiceStartProblem,
} from "@/lib/voice/session-guard";
import { cn } from "@/lib/utils";

import { ConfirmCard } from "./confirm-card";
import { CHARACTERS, type AvatarState, type Character } from "./voice-buddy";
import type { VoiceMode } from "./voice-launcher";

type Line =
  | { role: "user" | "agent"; text: string; sources?: string[] }
  | { role: "card"; proposal: string; cancelled?: boolean };

/** One thing the agent did for this question, named for what it touched. */
type Step = {
  id: number;
  label: string;
  status: "run" | "done";
  chips?: string[];
};

/** ElevenLabs' holding phrase ("One moment... ") is for the ear, not the captions. */
const clean = (text: string) =>
  text.replace(/^\s*One moment\.{3}\s*/i, "").trim();

const SUGGESTIONS = [
  "How is my team doing?",
  "Show me the organisation",
  "Open my scorecards",
  "What are my goals?",
];

const PAGE_NAMES: [RegExp, string][] = [
  [/^\/team/, "Team"],
  [/^\/organisation/, "Organisation"],
  [/^\/scorecards/, "Scorecards"],
  [/^\/feedback/, "Feedback"],
  [/^\/notifications/, "Notifications"],
  [/^\/kpis\/new/, "Add a KPI"],
  [/^\/kpis\//, "the KPI"],
  [/^\/oversight/, "Oversight"],
  [/^\/check-ins/, "Check-ins"],
  [/^\/$/, "Home"],
];

function pageName(path: string): string {
  const pathname = path.split("?")[0];
  if (/[?&]person=/.test(path)) return "their place in the organisation";
  return PAGE_NAMES.find(([match]) => match.test(pathname))?.[1] ?? "the page";
}

type PanelProps = {
  mode: VoiceMode;
  planYear?: number;
  onClose: () => void;
  /** Start again from scratch (a new session), after it could not start. */
  onRetry: () => void;
  /** Bring the stage back (to talk). */
  onFocus: () => void;
  /** Step aside so the page shows. */
  onSide: () => void;
  /** Open this (already allow-listed) path; resolves once it is open. */
  onNavigate: (path: string) => Promise<void>;
  /** The character's state and the loudness it moves with. */
  onState: (state: AvatarState, level?: () => number) => void;
  character: Character;
  onCharacter: (next: Character) => void;
  /** When Alex listens (A-92), kept by the launcher. */
  listen: ListenState;
  onListen: (event: ListenEvent) => void;
  /** Opened quietly (a reconnect or the walkthrough): no greeting. */
  quiet: boolean;
  /** The person tapped to talk: the launcher opens its ears if need be. */
  onTalk: () => void;
  /**
   * The call ended by itself (ElevenLabs' 19-minute limit, A-110, or a
   * dropped connection) and the person wants to talk again: a fresh
   * session and call, with no greeting and no page reload.
   */
  onReconnect: () => void;
};

/**
 * The conversation with the voice assistant (A-86, A-87). It acts only as the
 * signed-in person: the backend mints the session for them. With ElevenLabs
 * set up it speaks (WebRTC, captions both ways). Audio reaches the speech
 * service only while it listens: from Tap to talk until Stop or
 * 3 seconds without speech, and while it answers, so the person can talk
 * over it (A-92). Otherwise, and whenever the person types, the same brain
 * answers in text. Whatever the assistant
 * suggests for the screen goes through the browser's own allow-list first;
 * it can open pages and forms, never press their buttons, and a change is
 * only ever made through a card the person taps.
 *
 * Drawn twice over one session: the stage (captions, what it is doing,
 * suggestions, the mic) while it has your attention, and a small card by the
 * dock while it works on the page. Only one is live at a time; the other is
 * hidden and inert, so each crossfades instead of popping.
 */
export function VoicePanel(props: PanelProps) {
  return (
    <ConversationProvider>
      <Panel {...props} />
    </ConversationProvider>
  );
}

function Panel({
  mode,
  planYear,
  onClose,
  onRetry,
  onFocus,
  onSide,
  onNavigate,
  onState,
  character,
  onCharacter,
  listen,
  onListen,
  quiet,
  onTalk,
  onReconnect,
}: PanelProps) {
  const [session, setSession] = useState<VoiceSession | null>(null);
  // Closing the panel (or leaving the page) ends the session's live
  // transcript on the server (A-109).
  const sessionToken = session?.voice_token;
  useEffect(() => {
    if (!sessionToken) return;
    return () => {
      void endVoiceSession(sessionToken);
    };
  }, [sessionToken]);
  const [problem, setProblem] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [planSteps, setPlanSteps] = useState<
    { label: string; done: boolean }[]
  >([]);
  const [draft, setDraft] = useState("");
  const [awaiting, setAwaiting] = useState(false);
  const [thinking, startThinking] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  // The call ended without the person closing Alex: the next Tap to talk
  // connects a new one (A-110).
  const [callEnded, setCallEnded] = useState(false);
  // Listening (A-92, A-328): audio goes to the speech service only from a
  // tap until Stop or 3 seconds without speech, so background noise never
  // starts a question.
  const talking = listen.mode === "listening" || listen.mode === "busy";
  // Stop while Alex speaks silences it until the next tap.
  const [hushed, setHushed] = useState(false);
  const started = useRef(false);
  // Voice starts once while open and ends once when closed (session-guard).
  const voice = useRef(sessionGuard());
  // Set while voice is connecting: an error then means it never started.
  const connecting = useRef(false);
  const firstWords = useRef("");
  const stepId = useRef(0);
  const focusInput = useRef<HTMLInputElement>(null);
  const sideInput = useRef<HTMLInputElement>(null);
  const talkRef = useRef<HTMLButtonElement>(null);
  const sideScroll = useRef<HTMLDivElement>(null);
  const prompter = useRef<HTMLOListElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const stage = useRef<HTMLElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  // A turn that takes a while says so, instead of dots that seem stuck.
  const [slow, setSlow] = useState(false);
  const year = planYear ?? session?.plan_year;

  const addStep = useCallback((step: Omit<Step, "id">) => {
    const id = ++stepId.current;
    setSteps((all) => [...all, { ...step, id }]);
    return id;
  }, []);
  const finishStep = useCallback((id: number, label?: string) => {
    setSteps((all) =>
      all.map((step) =>
        step.id === id
          ? { ...step, status: "done", label: label ?? step.label }
          : step,
      ),
    );
  }, []);
  // Screen moves from an answer the person has moved on from are dropped
  // (VH-0 finding F-09): each question starts a new generation.
  const generation = useRef(0);
  /** A new question: a fresh list of steps, starting with the thinking. */
  const asked = useCallback(() => {
    generation.current += 1;
    setSteps([]);
    setPlanSteps([]);
    setAwaiting(true);
    addStep({ label: "Working out what you need", status: "run" });
  }, [addStep]);
  const answered = useCallback(() => {
    setAwaiting(false);
    setSteps((all) =>
      all.map((step) =>
        step.status === "run" && step.label.startsWith("Working")
          ? { ...step, status: "done", label: "Understood the question" }
          : step,
      ),
    );
  }, []);

  const chain = useRef<Promise<void>>(Promise.resolve());

  /** One move of the screen, from the assistant: resolves when it is done. */
  const doMove = useCallback(
    async (ui: UiAction): Promise<void> => {
      if (ui.kind === "show_card" && ui.target) {
        // A change to confirm: the card by the dock, the item beside it.
        const proposal = ui.target;
        setLines((all) => [...all, { role: "card", proposal }]);
        addStep({
          label: "Prepared a change for you to approve",
          status: "done",
        });
      }
      if (ui.kind === "dismiss") {
        setLines((all) =>
          all.map((line) =>
            line.role === "card" ? { ...line, cancelled: true } : line,
          ),
        );
      }
      const path = uiTarget(ui, year);
      if (!path) {
        if (ui.kind === "show_card") onSide();
        return;
      }
      const name = pageName(path);
      const id = addStep({ label: `Opening ${name}`, status: "run" });
      await onNavigate(path);
      finishStep(id, `Opened ${name}`);
    },
    [addStep, finishStep, onNavigate, onSide, year],
  );

  /**
   * Everything the assistant did in one turn, in order: what it read, the plan
   * for a request in several parts (ticked off as each move lands), then each
   * move of the screen. Turns never overlap: the next waits for the last.
   */
  const apply = useCallback(
    (moves: UiAction[], sources: unknown, plan: string[] = []) => {
      const found = sourceList(sources);
      if (found.length) {
        setLines((all) => {
          const last = all.findLastIndex((l) => l.role === "agent");
          if (last < 0) return all;
          const next = [...all];
          const line = next[last];
          if (line.role === "agent") next[last] = { ...line, sources: found };
          return next;
        });
        addStep({
          label: `Read ${found.length} ${found.length === 1 ? "record" : "records"} as you`,
          status: "done",
          chips: found,
        });
      }
      if (plan.length) {
        setPlanSteps(plan.map((label) => ({ label, done: false })));
      }
      const mine = generation.current;
      chain.current = chain.current.then(async () => {
        // Let the answer land on the stage for a moment, then go and do it.
        if (moves.length) await new Promise((done) => setTimeout(done, 650));
        for (const [index, move] of moves.entries()) {
          if (mine !== generation.current) return; // asked something else
          await doMove(move);
          setPlanSteps((all) =>
            all.map((step, at) =>
              at <= index || index === moves.length - 1
                ? { ...step, done: true }
                : step,
            ),
          );
          if (index < moves.length - 1) {
            await new Promise((done) => setTimeout(done, 250));
          }
        }
        setPlanSteps((all) => all.map((step) => ({ ...step, done: true })));
      });
    },
    [addStep, doMove],
  );

  const conversation = useConversation({
    micMuted: !sending(listen),
    clientTools: {
      // The one client tool the agent has (scripts/voice/create_agent.py).
      portal_ui: (params: Record<string, unknown>) => {
        const text = (value: unknown) =>
          typeof value === "string" ? value : "";
        // Every move of the turn arrives as JSON in `queue`; the single
        // kind/target/words is the first move, for an older agent setup.
        let moves: UiAction[] = [];
        try {
          const parsed: unknown = JSON.parse(text(params.queue) || "[]");
          if (Array.isArray(parsed)) {
            moves = parsed.slice(0, 6).flatMap((item) =>
              item && typeof item === "object"
                ? [
                    {
                      kind: text((item as UiAction).kind),
                      target: text((item as UiAction).target),
                      words: text((item as UiAction).words),
                    },
                  ]
                : [],
            );
          }
        } catch {
          moves = [];
        }
        if (
          !moves.length &&
          text(params.kind) &&
          text(params.kind) !== "none"
        ) {
          moves = [
            {
              kind: text(params.kind),
              target: text(params.target),
              words: text(params.words),
            },
          ];
        }
        const plan = text(params.plan)
          .split("|")
          .map((step) => step.trim())
          .filter(Boolean)
          .slice(0, 6);
        apply(moves, params.sources, plan);
        return "done";
      },
    },
    onMessage: ({ message, role }) => {
      const text = clean(message);
      if (!text) return;
      if (role === "user") asked();
      else {
        answered();
        tell(ALEX_ANSWER, { text });
      }
      setLines((all) => {
        const last = all.at(-1);
        // A question typed here is already on screen: don't show it twice.
        if (
          role === "user" &&
          last?.role === "user" &&
          last.text.trim() === text
        ) {
          return all;
        }
        return [...all, { role: role === "user" ? "user" : "agent", text }];
      });
    },
    onDisconnect: (details) => {
      if (endedByItself(details)) setCallEnded(true);
    },
    onGuardrailTriggered: () =>
      setNotice("Alex stopped: that is outside what it may do."),
    onConnect: () => {
      connecting.current = false;
    },
    onError: (message, context) => {
      if (connecting.current) {
        // The start failed (microphone refused, token rejected): say so and
        // put the greeting back, so the panel works by typing.
        connecting.current = false;
        voice.current.failed();
        setNotice(voiceStartProblem(message, context));
        setLines((all) =>
          all.length || !firstWords.current
            ? all
            : [{ role: "agent", text: firstWords.current }],
        );
        return;
      }
      setNotice(
        `Voice stopped (${message}). Tap to talk to connect again, or keep typing.`,
      );
    },
  });

  // Closing the panel (Close, Esc, Ctrl+Shift+Space) ends the call.
  const endVoice = conversation.endSession;
  useEffect(() => {
    const guard = voice.current;
    guard.mount();
    return () => guard.unmount(endVoice);
  }, [endVoice]);

  // Open: a session for the signed-in person; voice if ElevenLabs is set up.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      const opened = await startVoiceSession();
      if (!opened.ok) {
        setProblem(opened.message);
        return;
      }
      setSession(opened.session);
      setLines([{ role: "agent", text: opened.session.first_message }]);
      firstWords.current = opened.session.first_message;
      const conversationToken = opened.session.conversation_token;
      if (opened.session.mode === "voice" && conversationToken) {
        try {
          // Not awaitable: a failed start arrives through onError above.
          connecting.current = true;
          const began = voice.current.start(() =>
            conversation.startSession({
              conversationToken,
              connectionType: "webrtc",
              userId: opened.session.voice_token,
              customLlmExtraBody: {
                voice_token: opened.session.voice_token,
                plan_year: planYear ?? opened.session.plan_year,
              },
              dynamicVariables: { first_name: opened.session.first_name },
              // The screen may sleep: the call can last the whole visit.
              useWakeLock: false,
              // Opened quietly (a reconnect or the walkthrough): no greeting.
              ...(quiet ? { overrides: { agent: { firstMessage: "" } } } : {}),
            }),
          );
          // The agent speaks its own first words; they arrive as a message.
          if (began) setLines([]);
          else connecting.current = false;
        } catch (error) {
          connecting.current = false;
          voice.current.failed();
          setNotice(
            voiceStartProblem(
              error instanceof Error ? error.message : String(error),
              error,
            ),
          );
        }
      }
    })();
  }, [conversation, planYear, quiet]);

  const voiceOn = conversation.status === "connected";
  // Talking stays on offer after a call ended: it reconnects.
  const canTalk = voiceOn || callEnded;
  const listeningNow = listen.mode === "listening";
  useEffect(() => {
    if (callEnded && listeningNow) onReconnect();
  }, [callEnded, listeningNow, onReconnect]);

  // Each mode puts the keyboard where the conversation is. Going to the side
  // (Esc, "Show the page", an action) makes the stage inert, which would drop
  // the focus on the page body: it follows the conversation to the card.
  useEffect(() => {
    if (mode === "side") {
      // Each step waits a moment: the card is still hidden on the frame it
      // is switched on (its visibility fades in with it).
      const move = () => {
        const active = document.activeElement;
        if (
          !active ||
          active === document.body ||
          stage.current?.contains(active)
        ) {
          sideInput.current?.focus({ preventScroll: true });
        }
      };
      const timers = [setTimeout(move, 60), setTimeout(move, 400)];
      return () => timers.forEach(clearTimeout);
    }
    if (problem && mode === "focus") {
      // It could not start: the keyboard lands on the way forward.
      retryRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!session) return;
    const timer = setTimeout(() => {
      if (mode === "focus") {
        (canTalk ? talkRef.current : focusInput.current)?.focus();
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [mode, session, canTalk, problem]);

  const cardCount = lines.filter((line) => line.role === "card").length;
  useEffect(() => {
    if (cardCount) sideScroll.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [cardCount]);

  function toggleTalk() {
    if (talking) {
      onListen({ type: "stop" });
      // Stop while it speaks: silence it too, until the next tap.
      if (conversation.isSpeaking) {
        conversation.setVolume({ volume: 0 });
        setHushed(true);
      }
      return;
    }
    // Talking over the assistant asks it to stop; it also stops on hearing you.
    // After the call ended there is nothing to tell: the tap reconnects.
    if (voiceOn) conversation.sendUserActivity();
    if (hushed && voiceOn) {
      conversation.setVolume({ volume: 1 });
      setHushed(false);
    }
    onTalk();
    onListen({ type: "tap", at: performance.now() });
    if (mode !== "focus") onFocus();
  }

  function end() {
    voice.current.end(conversation.endSession);
    onClose();
  }

  function ask(text: string) {
    if (!text || thinking) return;
    if (voiceOn) {
      setLines((all) => [...all, { role: "user", text }]);
      asked();
      conversation.sendUserMessage(text);
      return;
    }
    const history: VoiceMessage[] = [
      ...lines.flatMap((line) =>
        line.role === "card"
          ? []
          : [
              {
                role:
                  line.role === "user"
                    ? ("user" as const)
                    : ("assistant" as const),
                content: line.text,
              },
            ],
      ),
      { role: "user", content: text },
    ];
    setLines((all) => [...all, { role: "user", text }]);
    asked();
    startThinking(async () => {
      const result = await voiceTurn(history, year, session?.voice_token);
      answered();
      if (!result.ok) {
        setLines((all) => [...all, { role: "agent", text: result.message }]);
        return;
      }
      const turn = result.turn;
      setLines((all) => [...all, { role: "agent", text: clean(turn.reply) }]);
      tell(ALEX_ANSWER, { text: clean(turn.reply) });
      const moves = turn.uis?.length ? turn.uis : turn.ui ? [turn.ui] : [];
      apply(moves, turn.sources, turn.plan ?? []);
    });
  }

  function send(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    setDraft("");
    ask(text);
  }

  // The walkthrough asks a question as the person would (A-117). With speech
  // set up it waits for the call, so Alex answers aloud; if the call does
  // not come it asks in text.
  const [pendingAsk, setPendingAsk] = useState<string | null>(null);
  const askNow = useRef(ask);
  useEffect(() => {
    askNow.current = ask;
  });
  useEffect(() => {
    function onAsk() {
      const text = takeQuestion();
      if (text?.trim()) setPendingAsk(text.trim());
    }
    onAsk(); // asked while the panel was still opening
    window.addEventListener(ALEX_ASK, onAsk);
    return () => window.removeEventListener(ALEX_ASK, onAsk);
  }, []);
  useEffect(() => {
    if (!pendingAsk || !session || thinking) return;
    const waitForCall =
      session.mode === "voice" && !voiceOn && !notice && !problem;
    const timer = setTimeout(
      () => {
        setPendingAsk(null);
        askNow.current(pendingAsk);
      },
      waitForCall ? 9000 : 300,
    );
    return () => clearTimeout(timer);
  }, [pendingAsk, session, thinking, voiceOn, notice, problem]);

  const state: AvatarState = problem
    ? "off"
    : !session || conversation.status === "connecting"
      ? "connecting"
      : thinking || awaiting
        ? "thinking"
        : voiceOn && conversation.isSpeaking
          ? "speaking"
          : voiceOn && listen.mode === "listening"
            ? "listening"
            : "idle";
  useEffect(() => {
    if (state !== "thinking") return;
    const timer = setTimeout(() => setSlow(true), 4500);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [state]);
  const level = voiceOn
    ? conversation.isSpeaking
      ? conversation.getOutputVolume
      : conversation.getInputVolume
    : undefined;
  // The character reads the loudness through one stable getter.
  const levelRef = useRef(level);
  useEffect(() => {
    levelRef.current = level;
  }, [level]);
  const readLevel = useCallback(() => levelRef.current?.() ?? 0, []);
  useEffect(() => {
    onState(state, readLevel);
    tell(ALEX_STATE, { state });
  }, [onState, state, readLevel]);

  // Thinking and speaking pause the 4-second clock; the end of the answer
  // starts a fresh 3 seconds for a follow-up (A-92). The greeting changes
  // nothing: it is not listening until a tap.
  const answering = state === "thinking" || state === "speaking";
  useEffect(() => {
    if (answering) onListen({ type: "busy" });
    else onListen({ type: "answered", at: performance.now() });
  }, [answering, onListen]);

  // The mic's ring swells with your voice while it listens.
  const listening = listen.mode === "listening";
  useEffect(() => {
    if (!listening || !voiceOn) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let smooth = 0;
    const tick = () => {
      smooth +=
        (Math.min(1, conversation.getInputVolume() * 2.4) - smooth) * 0.25;
      if (ring.current) {
        ring.current.style.transform = `scale(${(1 + smooth * 0.55).toFixed(3)})`;
        ring.current.style.opacity = String(0.35 + smooth * 0.65);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [listening, voiceOn, conversation]);

  const status = problem
    ? "Not available"
    : state === "connecting"
      ? "Getting ready"
      : state === "thinking"
        ? slow
          ? "Still working on it"
          : "Thinking"
        : state === "speaking"
          ? "Speaking"
          : state === "listening"
            ? "Listening"
            : canTalk
              ? "Tap to talk, or type"
              : "Type to ask";

  const said: Line[] = lines.filter((line) => line.role !== "card");
  const asks = said.some((line) => line.role === "user");
  // What the newest answer was read from, shown with it (cite or stay silent).
  const newest = said.at(-1);
  const newestSources =
    newest?.role === "agent" && !awaiting ? (newest.sources ?? []) : [];
  // The captions follow the newest line. One taller than the space shows its
  // first words, and the rest scrolls, instead of losing its start.
  const newestText = newest && "text" in newest ? newest.text : "";
  useEffect(() => {
    const list = prompter.current;
    const last = list?.lastElementChild;
    if (!list || !(last instanceof HTMLElement)) return;
    list.scrollTop =
      last.offsetHeight > list.clientHeight - 24
        ? last.offsetTop - 24
        : list.scrollHeight;
  }, [said.length, newestText, state]);
  const cards = lines.flatMap((line, index) =>
    line.role === "card" ? [{ line, index }] : [],
  );
  const cancelCard = (index: number) =>
    setLines((all) =>
      all.map((other, at) =>
        at === index && other.role === "card"
          ? { ...other, cancelled: true }
          : other,
      ),
    );

  const characterPicker = (
    <div
      role="radiogroup"
      aria-label="Assistant character"
      className="flex items-center gap-1 rounded-full bg-white/10 p-1"
    >
      {CHARACTERS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="radio"
          aria-checked={character === item.id}
          aria-label={item.label}
          title={item.label}
          onClick={() => onCharacter(item.id)}
          className={cn(
            "flex size-8 items-center justify-center rounded-full transition-[background-color,opacity,transform] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-white/70 motion-reduce:transition-none",
            character === item.id
              ? "scale-105 bg-white/90 shadow-sm"
              : "opacity-60 hover:opacity-100",
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.src}
            alt=""
            draggable={false}
            className="size-6 object-contain"
          />
        </button>
      ))}
    </div>
  );

  const planList = (tone: "stage" | "card") =>
    planSteps.length ? (
      <ol
        aria-label="Alex's plan"
        className={cn(
          "mx-auto flex w-full max-w-md flex-col gap-1.5 text-left",
          tone === "card" && "mx-0",
        )}
      >
        {planSteps.map((step, index) => (
          <li
            key={`${index}-${step.label}`}
            data-done={step.done}
            className={cn(
              "voice-plan-step flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold transition-[background-color,opacity] duration-300",
              tone === "stage"
                ? "bg-white/8 text-white ring-1 ring-white/10"
                : "bg-surface-2 text-ink",
              step.done ? "opacity-70" : "opacity-100",
            )}
            style={{ animationDelay: `${index * 70}ms` }}
          >
            <span
              aria-hidden
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold transition-colors duration-300",
                step.done
                  ? "bg-emerald-500 text-white"
                  : tone === "stage"
                    ? "bg-white/15 text-white"
                    : "bg-card text-ink-2",
              )}
            >
              {step.done ? <Check className="size-3" /> : index + 1}
            </span>
            <span>{step.label}</span>
            <span className="sr-only">{step.done ? " (done)" : " (next)"}</span>
          </li>
        ))}
      </ol>
    ) : null;

  const stepList = (tone: "stage" | "card") =>
    steps.length ? (
      <ul
        aria-label="What Alex did"
        className={cn(
          "flex flex-wrap gap-1.5",
          tone === "stage" ? "justify-center" : "",
        )}
      >
        {steps.map((step) => (
          <li
            key={step.id}
            className={cn(
              "voice-step flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
              tone === "stage"
                ? "bg-white/10 text-white/85 ring-1 ring-white/10"
                : "bg-surface-2 text-ink-2",
            )}
          >
            {step.status === "run" ? (
              <Loader2 aria-hidden className="size-3.5 animate-spin" />
            ) : (
              <Check aria-hidden className="size-3.5 text-emerald-400" />
            )}
            <span>{step.label}</span>
            {step.chips?.length ? (
              <span className="sr-only">: {step.chips.join(", ")}</span>
            ) : null}
          </li>
        ))}
      </ul>
    ) : null;

  const askForm = (where: "stage" | "card") => (
    <form
      onSubmit={send}
      className={cn("flex min-w-0 flex-1 items-center gap-2")}
    >
      <label htmlFor={`voice-text-${where}`} className="sr-only">
        Ask the assistant
      </label>
      <input
        ref={where === "stage" ? focusInput : sideInput}
        id={`voice-text-${where}`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={
          voiceOn ? "Or type here" : "Ask Alex anything about your work"
        }
        autoComplete="off"
        dir="auto"
        maxLength={2000}
        disabled={!!problem || !session}
        className={cn(
          "h-11 min-w-0 flex-1 rounded-full px-4 text-sm transition-[box-shadow,background-color] duration-200 outline-none disabled:opacity-50",
          where === "stage"
            ? "bg-white/10 text-white ring-1 ring-white/15 placeholder:text-white/45 focus-visible:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/60"
            : "border-input bg-card/80 focus-visible:border-ring focus-visible:ring-ring/50 border focus-visible:ring-3",
        )}
      />
      <button
        type="submit"
        aria-label="Send"
        disabled={!draft.trim() || thinking || !session}
        className="bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 flex size-11 shrink-0 items-center justify-center rounded-full text-white transition-[transform,opacity] duration-150 outline-none focus-visible:ring-3 active:scale-95 disabled:opacity-40"
      >
        <SendHorizontal aria-hidden className="size-4" />
      </button>
    </form>
  );

  const focusOn = mode === "focus";

  return (
    <>
      {/* The stage: only the conversation, while Alex has your attention. */}
      <section
        ref={stage}
        aria-label="Voice assistant"
        aria-hidden={!focusOn}
        inert={!focusOn}
        data-on={focusOn ? "true" : "false"}
        className="voice-focus pointer-events-none fixed inset-0 z-[45] text-white"
      >
        <header className="voice-rise pointer-events-auto flex items-center justify-between gap-3 px-4 pt-4 md:px-8 md:pt-6">
          <div className="flex min-w-0 items-center gap-3">
            <JwDisc size={34} className="voice-logo hidden sm:inline-block" />
            <p
              className="flex min-w-0 items-center gap-2.5 rounded-full bg-white/10 py-1.5 pr-4 pl-3 text-sm font-semibold ring-1 ring-white/10 backdrop-blur"
              aria-live="polite"
            >
              <span
                aria-hidden
                className={cn(
                  "voice-dot size-2.5 shrink-0 rounded-full",
                  state === "listening"
                    ? "bg-emerald-400"
                    : state === "speaking"
                      ? "bg-pink-400"
                      : state === "thinking" || state === "connecting"
                        ? "bg-amber-300"
                        : state === "off"
                          ? "bg-white/40"
                          : "bg-white/70",
                )}
                data-state={state}
              />
              <span className="shrink-0 font-extrabold">Alex</span>
              <span className="truncate text-white/70">· {status}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {characterPicker}
            <button
              type="button"
              onClick={onSide}
              aria-label="Show the page"
              className="flex h-10 items-center gap-2 rounded-full bg-white/10 px-4 text-sm font-semibold ring-1 ring-white/10 transition-colors duration-200 outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <Eye aria-hidden className="size-4" />
              <span aria-hidden className="hidden sm:inline">
                Show the page
              </span>
            </button>
            <button
              type="button"
              onClick={end}
              aria-label={voiceOn ? "End the conversation" : "Close"}
              className="flex size-10 items-center justify-center rounded-full bg-white/10 ring-1 ring-white/10 transition-colors duration-200 outline-none hover:bg-red-500/80 focus-visible:ring-2 focus-visible:ring-white/70"
            >
              {voiceOn ? (
                <PhoneOff aria-hidden className="size-4" />
              ) : (
                <X aria-hidden className="size-4" />
              )}
            </button>
          </div>
        </header>

        <div className="voice-captions">
          {problem ? (
            <div role="alert" className="flex flex-col items-center gap-4">
              <p className="text-xl font-semibold text-white/85">{problem}</p>
              <p className="text-sm text-white/70">
                Everything Alex does is also on the page itself.
              </p>
              <div className="pointer-events-auto flex gap-2">
                <button
                  ref={retryRef}
                  type="button"
                  onClick={onRetry}
                  className="flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-bold text-neutral-900 outline-none hover:bg-white/90 focus-visible:ring-2 focus-visible:ring-white/80"
                >
                  <RotateCcw aria-hidden className="size-4" />
                  Try again
                </button>
                <button
                  type="button"
                  onClick={end}
                  className="flex h-11 items-center rounded-full bg-white/10 px-5 text-sm font-semibold ring-1 ring-white/15 outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/70"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <ol
              aria-label="Conversation"
              aria-live="polite"
              ref={prompter}
              // Long answers scroll, so the keyboard can reach them too.
              tabIndex={0}
              className="voice-teleprompter"
            >
              {said.map((line, index) =>
                line.role === "card" ? null : (
                  <li
                    key={index}
                    data-age={said.length - 1 - index}
                    className={cn(
                      "voice-line",
                      line.role === "user"
                        ? "voice-line-user"
                        : "voice-line-agent",
                    )}
                  >
                    <span className="sr-only">
                      {line.role === "user" ? "You: " : "Alex: "}
                    </span>
                    {line.role === "agent" && index === said.length - 1 ? (
                      <Words text={line.text} />
                    ) : (
                      <span dir="auto">{line.text}</span>
                    )}
                  </li>
                ),
              )}
              {state === "thinking" && session ? (
                <li className="voice-line voice-thinking">
                  <span aria-hidden className="voice-dots">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className={slow ? "voice-slow" : "sr-only"}>
                    {slow ? "Still working on it" : "Thinking"}
                  </span>
                </li>
              ) : null}
            </ol>
          )}
          {newestSources.length && !problem ? (
            <p className="voice-sources pointer-events-auto mt-3 flex shrink-0 flex-wrap items-center justify-center gap-1.5 text-xs">
              <span className="font-semibold text-white/70">Read from</span>
              {newestSources.map((source) => (
                <span
                  key={source}
                  className="rounded-full bg-white/10 px-2.5 py-1 font-medium text-white/85 ring-1 ring-white/10"
                >
                  {source}
                </span>
              ))}
            </p>
          ) : null}
          <div className="pointer-events-auto mt-4 flex shrink-0 flex-col gap-3">
            {planList("stage")}
            {stepList("stage")}
          </div>
          {!asks && session && !problem ? (
            <div className="voice-rise pointer-events-auto mt-6 flex shrink-0 flex-wrap justify-center gap-2 [animation-delay:900ms]">
              {SUGGESTIONS.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => ask(text)}
                  className="flex items-center gap-1.5 rounded-full bg-white/8 px-3.5 py-2 text-sm font-medium text-white/85 ring-1 ring-white/12 transition-[background-color,transform] duration-200 outline-none hover:-translate-y-0.5 hover:bg-white/14 focus-visible:ring-2 focus-visible:ring-white/70 motion-reduce:hover:translate-y-0"
                >
                  <Sparkles aria-hidden className="size-3.5 text-pink-300" />
                  {text}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="voice-rise pointer-events-auto absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] [animation-delay:450ms]">
          {notice ? (
            <p role="status" className="text-sm text-white/70">
              {notice}
            </p>
          ) : null}
          <div
            hidden={!!problem}
            className="flex w-[min(40rem,100%)] items-center gap-3 rounded-full bg-black/30 p-2 ring-1 ring-white/12 backdrop-blur-xl"
          >
            {canTalk ? (
              <button
                ref={talkRef}
                type="button"
                onClick={toggleTalk}
                className={cn(
                  "relative flex h-12 shrink-0 items-center gap-2 rounded-full px-5 text-sm font-bold transition-[background-color,transform] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-95",
                  talking
                    ? "bg-emerald-500 text-white"
                    : "bg-white text-neutral-900 hover:bg-white/90",
                )}
              >
                {talking ? (
                  <span
                    ref={ring}
                    aria-hidden
                    className="absolute inset-0 rounded-full ring-4 ring-emerald-300/70"
                  />
                ) : null}
                {talking ? (
                  <>
                    <Square
                      aria-hidden
                      className="relative size-4 fill-current"
                    />
                    <span className="relative">Stop</span>
                  </>
                ) : (
                  <>
                    <Mic aria-hidden className="size-4" />
                    Tap to talk
                  </>
                )}
              </button>
            ) : null}
            {askForm("stage")}
          </div>
          <p className="hidden text-xs text-white/60 md:block">
            Esc shows the page · Ctrl+Shift+Space closes · nothing is saved
            without your tap
          </p>
        </div>
      </section>

      {/* The card by the dock: what it did, while you watch the page. */}
      <section
        aria-label="Voice assistant"
        aria-hidden={focusOn}
        inert={focusOn}
        data-on={focusOn ? "false" : "true"}
        className="voice-side glass-strong fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom)+8.5rem)] z-[46] flex max-h-[min(36rem,62dvh)] w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-3xl border shadow-2xl md:right-6 md:bottom-40 md:w-[22rem]"
      >
        <header className="flex items-center gap-2 px-4 pt-3.5 pb-2">
          <p className="min-w-0 flex-1 text-sm" aria-live="polite">
            <span className="font-extrabold">Alex</span>
            <span className="text-ink-2"> · {status}</span>
          </p>
          <button
            type="button"
            onClick={onFocus}
            className="text-ink-2 hover:bg-surface-2 focus-visible:ring-ring/50 flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold outline-none focus-visible:ring-3"
          >
            <Maximize2 aria-hidden className="size-3.5" />
            Talk to Alex
          </button>
          <button
            type="button"
            onClick={end}
            aria-label={voiceOn ? "End the conversation" : "Close"}
            className="text-ink-2 hover:bg-surface-2 focus-visible:ring-ring/50 flex size-9 items-center justify-center rounded-full outline-none focus-visible:ring-3"
          >
            {voiceOn ? (
              <PhoneOff aria-hidden className="size-4" />
            ) : (
              <X aria-hidden className="size-4" />
            )}
          </button>
        </header>
        <div
          ref={sideScroll}
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-3"
        >
          {cards.map(({ line, index }) =>
            line.role === "card" ? (
              <ConfirmCard
                key={index}
                proposal={line.proposal}
                cancelled={line.cancelled}
                onCancel={() => cancelCard(index)}
              />
            ) : null,
          )}
          {planList("card")}
          {stepList("card")}
          <ol aria-label="Conversation" className="flex flex-col gap-2">
            {said.slice(-2).map((line, index) =>
              line.role === "card" ? null : (
                <li
                  key={said.length - 2 + index}
                  className={cn(
                    "max-w-[92%] rounded-2xl px-3 py-2 text-sm leading-snug",
                    line.role === "user"
                      ? "bg-primary self-end text-white"
                      : "bg-surface-2 self-start",
                  )}
                >
                  <span className="sr-only">
                    {line.role === "user" ? "You: " : "Alex: "}
                  </span>
                  <span dir="auto">{line.text}</span>
                  {line.role === "agent" && line.sources?.length ? (
                    <span className="text-ink-2 mt-1 block text-xs">
                      Read from {line.sources.join(" · ")}
                    </span>
                  ) : null}
                </li>
              ),
            )}
          </ol>
          {notice ? (
            <p role="status" className="text-ink-2 text-xs">
              {notice}
            </p>
          ) : null}
        </div>
        <div className="border-border flex items-center gap-2 border-t px-3 py-3">
          {canTalk ? (
            <button
              type="button"
              onClick={toggleTalk}
              aria-label={talking ? "Stop" : "Tap to talk"}
              className={cn(
                "focus-visible:ring-ring/50 flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-3",
                talking
                  ? "bg-emerald-500 text-white"
                  : "bg-surface-2 hover:bg-surface-2/70",
              )}
            >
              {talking ? (
                <Square aria-hidden className="size-4 fill-current" />
              ) : (
                <Mic aria-hidden className="size-4" />
              )}
            </button>
          ) : null}
          {askForm("card")}
        </div>
      </section>
    </>
  );
}

/** The newest answer, one word after another, as if spoken. */
function Words({ text }: { text: string }) {
  const words = text.split(/\s+/).filter(Boolean);
  // A short greeting reads at a spoken pace (the intro spec: about 240 ms a
  // word); a long answer arrives quickly, so reading never waits on motion.
  const step = Math.max(40, Math.min(220, 1100 / Math.max(1, words.length)));
  return (
    <span dir="auto">
      {words.map((word, index) => (
        <span
          key={index}
          className="voice-word"
          style={{
            animationDelay: `${Math.round(Math.min(index, 40) * step)}ms`,
          }}
        >
          {word}{" "}
        </span>
      ))}
    </span>
  );
}
