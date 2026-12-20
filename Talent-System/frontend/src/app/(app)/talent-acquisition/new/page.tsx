"use client";

/**
 * Raise a requisition by talking to Alex. Alex understands intent, pulls an
 * employee's details from the directory (and shows them), slot-fills the rest by
 * asking, drafts the JD in-chat, lets the user tweak it, and on "approve" records
 * + routes the requisition exactly like the classic flow.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Send, Loader2, Sparkles, CheckCircle2, FileText, KanbanSquare, ArrowLeft,
  IdCard, Building2, Layers, MapPin, User, Clock, Target, Crown, Mail,
} from "lucide-react";
import { taApi } from "@/lib/api";
import {
  onRequisitionChat, onResetRequisitionChat, announceRequisition, onShowRequisitionReview,
  announceChatReply, setRequisitionChatPhase, APPROVE_RE,
} from "@/components/alex/alex-form-bus";
import { AlexMascot } from "@/components/alex/alex-mascot";
import { cn } from "@/lib/utils";

type Msg = {
  role: "alex" | "user";
  text?: string;
  jd?: any;
  jdLabel?: string;
  pulled?: any;       // employee details Alex pulled from records
  options?: string[]; // clickable quick-pick choices for a fixed-option field
  error?: boolean;
};

const GREETING =
  "Hi, I'm Alex 👋 Tell me what you'd like to do. For example: \"raise a replacement for Zaid\", or \"open a new Senior Data Scientist role in Islamabad\". You can also ask me to pull the job description someone was originally hired on.";

export default function NewRequisitionPage() {
  const router = useRouter();
  const [msgs, setMsgs] = React.useState<Msg[]>([{ role: "alex", text: GREETING }]);
  const [slots, setSlots] = React.useState<Record<string, any>>({});
  const [phase, setPhase] = React.useState<"chat" | "review" | "done">("chat");
  const [req, setReq] = React.useState<any>(null);
  const [input, setInput] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const endRef = React.useRef<HTMLDivElement | null>(null);
  const sendRef = React.useRef<(t: string) => void>(() => {});
  const inFlight = React.useRef(false);         // a send is in progress (sync guard)
  const chatQueue = React.useRef<string[]>([]); // scripted messages waiting their turn

  React.useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs, busy]);
  // Tell voice Alex where this conversation is (it decides what "approve" means).
  React.useEffect(() => { setRequisitionChatPhase(phase); }, [phase]);
  React.useEffect(() => () => setRequisitionChatPhase(null), []);

  const asApi = (list: Msg[]) =>
    list.filter((m) => m.text).map((m) => ({ role: m.role === "alex" ? "assistant" : "user", content: m.text! }));

  const send = React.useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || inFlight.current) return;
    inFlight.current = true;
    const history = [...msgs, { role: "user" as const, text }];
    setMsgs(history);
    setInput("");
    setBusy(true);
    try {
      if (phase === "review" && req) {
        if (APPROVE_RE.test(text)) {
          await taApi.approveRequisition(req.requisition_id);
          setMsgs((m) => [...m, {
            role: "alex",
            text: "Approved ✅ I've recorded the requisition and the Posting Agent is publishing the role now. Applicants will flow straight into your pipeline.",
          }]);
          setPhase("done");
          announceChatReply({ phase: "done", final: true,
            text: "Approved. I've recorded the requisition and the Posting Agent is publishing the role now." });
        } else {
          const updated: any = await taApi.editJd(req.requisition_id, text);
          setReq(updated);
          setMsgs((m) => [...m,
            { role: "alex", text: "Done, I've updated the job description:", jd: updated.jd },
            { role: "alex", text: "Any other tweaks? Or say \"approve\" and I'll route it for sign-off." },
          ]);
          announceChatReply({ phase: "review", final: true,
            text: "Done, I've updated the job description. Any other changes, or shall I approve it?" });
        }
      } else {
        const r: any = await taApi.requisitionChat(asApi(history), slots);
        if (r.slots) setSlots(r.slots);
        const out: Msg[] = [{ role: "alex", text: r.say, options: r.ask?.options }];
        if (r.pulled) out.push({ role: "alex", pulled: r.pulled });
        if (r.past_jd) out.push({ role: "alex", jd: r.past_jd, jdLabel: "The job description this person was originally hired on" });
        setMsgs((m) => [...m, ...out]);
        // Spoken, the choices the page shows as buttons have to be said out loud.
        const choices: string[] = r.ask?.options || [];
        announceChatReply({
          phase: "chat", final: !r.ready,
          text: choices.length && !r.ready
            ? `${r.say} You can say ${choices.slice(0, -1).join(", ")}, or ${choices[choices.length - 1]}.`
            : r.say,
        });
        if (r.ready) {
          setBusy(true);
          const approvers = Array.isArray(r.slots?.approvers)
            ? r.slots.approvers
            : String(r.slots?.approvers || "").split(",").map((s: string) => s.trim()).filter(Boolean);
          const created: any = await taApi.createRequisition({ ...r.slots, approvers });
          setReq(created);
          announceRequisition(created);
          setPhase("review");
          setMsgs((m) => [...m,
            { role: "alex", text: "Here's the job description I drafted. Take a look:", jd: created.jd },
            { role: "alex", text: "Want any changes? Just tell me what to tweak (for example \"make it more senior\"), or say \"approve\" to route it for sign-off." },
          ]);
          announceChatReply({ phase: "review", final: true,
            text: `I've drafted the job description for ${created.jd?.title || created.job_title || "the role"}. Want any changes, or shall I approve it?` });
        }
      }
    } catch {
      setMsgs((m) => [...m, { role: "alex", error: true, text: "Sorry, something went wrong there. Could you try again?" }]);
      announceChatReply({ phase, final: true, error: true, text: "Sorry, something went wrong there. Could you try again?" });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [msgs, phase, req, slots]);

  sendRef.current = send;
  // Incoming chat (tour / voice Alex): queue messages and play them out one at a
  // time, so a scripted multi-turn conversation never overlaps a reply in flight.
  React.useEffect(() => onRequisitionChat((t) => {
    chatQueue.current.push(t);
    if (!inFlight.current) { const n = chatQueue.current.shift(); if (n != null) sendRef.current(n); }
  }), []);
  React.useEffect(() => {
    if (!busy && chatQueue.current.length) {
      const n = chatQueue.current.shift(); if (n != null) sendRef.current(n);
    }
  }, [busy]);
  // Reset to a fresh conversation (the tour uses this between demos).
  React.useEffect(() => onResetRequisitionChat(() => {
    chatQueue.current = []; inFlight.current = false;
    setMsgs([{ role: "alex", text: GREETING }]);
    setSlots({}); setPhase("chat"); setReq(null); setInput("");
  }), []);
  // Drop in a pre-warmed replacement conversation instantly (tour), so the drafted
  // JD shows immediately instead of waiting for a live draft.
  React.useEffect(() => onShowRequisitionReview(({ userText, sayText, pulled, req }) => {
    chatQueue.current = []; inFlight.current = false;
    setReq(req);
    setMsgs([
      { role: "alex", text: GREETING },
      { role: "user", text: userText },
      { role: "alex", text: sayText },
      ...(pulled ? [{ role: "alex" as const, pulled }] : []),
      { role: "alex", text: "Here's the job description I drafted. Take a look:", jd: req?.jd },
      { role: "alex", text: "Want any changes? Just tell me what to tweak, or say \"approve\" to route it for sign-off." },
    ]);
    setPhase("review");
  }), []);

  const approveNow = async () => {
    if (!req || busy) return;
    setBusy(true);
    try {
      await taApi.approveRequisition(req.requisition_id);
      setMsgs((m) => [...m, { role: "alex", text: "Approved ✅ I've recorded the requisition and it's being published now." }]);
      setPhase("done");
    } catch { /* */ } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto flex h-[calc(100vh-7.5rem)] min-h-[560px] max-w-3xl flex-col">
      {/* top bar: back + Alex identity */}
      <div className="mb-3 flex items-center gap-3">
        <Link href="/talent-acquisition"
          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <div className="flex items-center gap-2.5">
          <span className="relative inline-block h-9 w-9"><AlexMascot size={36} /></span>
          <div>
            <p className="text-sm font-bold leading-tight text-foreground">Alex</p>
            <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> online
            </p>
          </div>
        </div>
      </div>

      {/* conversation */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto rounded-3xl border border-border bg-gradient-to-b from-[#faf7fb] to-card p-4 dark:from-[#1a1420] sm:p-6">
        <div className="space-y-4">
          {msgs.map((m, i) => (
            <Row key={i} m={m} onApprove={approveNow} approving={busy} phase={phase}
              isLast={i === msgs.length - 1} busy={busy} onPick={send} />
          ))}
          {busy && <TypingRow />}
          <div ref={endRef} />
        </div>
      </div>

      {/* input */}
      <form onSubmit={(e) => { e.preventDefault(); send(input); }}
        className="mt-3 flex items-center gap-2 rounded-2xl border border-border bg-card p-1.5 pl-2 shadow-sm focus-within:ring-2 focus-within:ring-primary/30">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={phase === "done"}
          placeholder={phase === "review" ? "Ask for a tweak, or type 'approve'…" : phase === "done" ? "All done 🎉" : "Message Alex…"}
          className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
        {phase === "done" ? (
          <Link href={req?.job_id ? `/pipeline?job=${req.job_id}` : "/talent-acquisition"}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90">
            <KanbanSquare className="h-4 w-4" /> View pipeline
          </Link>
        ) : (
          <button type="submit" disabled={busy || !input.trim()}
            className={cn("inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition-opacity",
              busy || !input.trim() ? "opacity-50" : "hover:opacity-90")}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        )}
      </form>
    </div>
  );
}

function Row({ m, onApprove, approving, phase, isLast, busy, onPick }: {
  m: Msg; onApprove: () => void; approving: boolean; phase: string;
  isLast: boolean; busy: boolean; onPick: (v: string) => void;
}) {
  if (m.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-gradient-to-br from-[#880939] to-[#5A024E] px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm">
          {m.text}
        </div>
      </div>
    );
  }
  const showChips = !!m.options?.length && isLast && phase === "chat";
  return (
    <div className="flex items-start gap-2.5">
      <span className="relative mt-0.5 inline-block h-8 w-8 shrink-0"><AlexMascot size={32} /></span>
      <div className="min-w-0 max-w-[90%] space-y-2.5">
        {m.text && (
          <div className={cn("inline-block rounded-2xl rounded-bl-md px-4 py-2.5 text-[14px] leading-relaxed",
            m.error ? "bg-danger/10 text-danger" : "bg-card text-foreground shadow-sm ring-1 ring-border")}>
            {m.text}
          </div>
        )}
        {showChips && (
          <div className="flex flex-wrap gap-2">
            {m.options!.map((v) => (
              <button
                key={v}
                type="button"
                data-chip={v}
                disabled={busy}
                onClick={() => onPick(v)}
                className="rounded-full border border-primary/30 bg-primary/[0.06] px-4 py-2 text-[13px] font-semibold text-primary shadow-sm transition-all hover:border-transparent hover:bg-gradient-to-br hover:from-[#880939] hover:to-[#5A024E] hover:text-white hover:shadow-md active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {v}
              </button>
            ))}
          </div>
        )}
        {m.pulled && <PulledCard p={m.pulled} />}
        {m.jd && <JdCard jd={m.jd} label={m.jdLabel} showApprove={phase === "review"} onApprove={onApprove} approving={approving} />}
      </div>
    </div>
  );
}

function TypingRow() {
  return (
    <div className="flex items-start gap-2.5">
      <span className="relative mt-0.5 inline-block h-8 w-8 shrink-0"><AlexMascot size={32} /></span>
      <div className="inline-flex items-center gap-1 rounded-2xl rounded-bl-md bg-card px-4 py-3 shadow-sm ring-1 ring-border">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-2 w-2 rounded-full bg-muted-foreground/50" style={{ animation: `alexTyping 1s ${i * 0.15}s infinite` }} />
        ))}
      </div>
    </div>
  );
}

/* Details Alex pulled from HR records. */
function PulledCard({ p }: { p: any }) {
  // Directory people carry title, level, manager and HOD; demo records carry
  // division, grade and work type. Show whichever this one has.
  const rows: [any, string, string][] = [
    [IdCard, "Title", p.current_title],
    [Layers, "Level", p.level],
    [Building2, "Department", p.department || p.division],
    [MapPin, "Location", p.location],
    [User, "Reports to", p.manager],
    [Crown, "HOD", p.hod],
    [Mail, "Email", p.email],
    [Layers, "Grade", p.grade],
    [Clock, "Work type", p.worktype],
  ];
  return (
    <div data-tour="chat-pulled" className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-r from-emerald-500/[0.08] to-transparent px-4 py-2.5">
        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
        <span className="text-xs font-semibold text-foreground">{p.name}, from {p.source ? "the company directory" : "HR records"}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 p-4">
        {rows.filter(([, , v]) => v).map(([Icon, label, value]) => (
          <div key={label} className="flex items-start gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Icon className="h-3.5 w-3.5" /></span>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
              <p className="break-words text-[13px] font-medium text-foreground">{value}</p>
            </div>
          </div>
        ))}
      </div>
      {p.jobs_to_be_done && (
        <div className="border-t border-border/70 px-4 py-3">
          <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted-foreground"><Target className="h-3 w-3" /> Jobs to be done</p>
          <p className="mt-1 text-[13px] leading-relaxed text-foreground/85">{p.jobs_to_be_done}</p>
        </div>
      )}
    </div>
  );
}

function JdCard({ jd, label, showApprove, onApprove, approving }: {
  jd: any; label?: string; showApprove?: boolean; onApprove?: () => void; approving?: boolean;
}) {
  if (!jd) return null;
  return (
    <div data-tour="chat-jd" className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-center gap-2 border-b border-border/70 bg-gradient-to-r from-primary/[0.06] to-transparent px-4 py-2.5">
        <FileText className="h-4 w-4 text-primary" />
        <span className="text-xs font-semibold text-foreground">{label || "Job description"}</span>
        <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
          <Sparkles className="h-3 w-3" /> AI drafted
        </span>
      </div>
      <div className="max-h-[42vh] space-y-4 overflow-y-auto p-4 text-[13px] leading-relaxed text-foreground/85">
        <div>
          <h3 className="text-lg font-bold tracking-tight text-foreground">{jd.title}{jd.grade ? ` · ${jd.grade}` : ""}</h3>
          <p className="text-xs text-muted-foreground">{[jd.location, jd.company].filter(Boolean).join(" · ")}</p>
          {jd.tagline && <p className="mt-2 text-sm font-semibold text-primary">{String(jd.tagline).replace(/\*\*/g, "")}</p>}
        </div>
        {(jd.intro || []).map((p: string, i: number) => <p key={i}>{p}</p>)}
        <JdList title="What you'll own" items={jd.what_you_own} />
        <JdList title="What success looks like" items={jd.success_looks_like} />
        <JdList title="You may be a strong fit if you" items={jd.strong_fit_if} />
        {jd.why_jazz && <p className="text-muted-foreground"><span className="font-semibold text-foreground">Why JazzWorld: </span>{jd.why_jazz}</p>}
      </div>
      {showApprove && (
        <div className="flex items-center justify-end gap-2 border-t border-border bg-muted/30 px-4 py-2.5">
          <span className="mr-auto text-xs text-muted-foreground">Tell me any tweaks, or</span>
          <button onClick={onApprove} disabled={approving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60">
            {approving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Approve &amp; publish
          </button>
        </div>
      )}
    </div>
  );
}

function JdList({ title, items }: { title: string; items?: string[] }) {
  if (!items || !items.length) return null;
  return (
    <section>
      <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary">{title}</h4>
      <ul className="space-y-1.5">
        {items.map((x, i) => (
          <li key={i} className="flex gap-2"><span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary" /><span>{x}</span></li>
        ))}
      </ul>
    </section>
  );
}
