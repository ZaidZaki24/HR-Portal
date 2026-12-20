import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, Mic, Square, Volume2, VolumeX, X } from "lucide-react";
import { api } from "../../api.js";
import { ASSISTANT_AUDIO_ID, ASSISTANT_VIDEO_ID, useAssistantVoice, useRecorder } from "./assistantVoice.js";
import NucleusOrb from "./NucleusOrb.jsx";

/* Jazzmin in the HR console. The same Jazzmin who interviews employees: here she
   presents the exit data, explains it, opens the right screen and guides HR through
   the console, and proposes actions that only happen when they press Confirm
   (answers come from src/assistant/ on the server, within the user's own scope).

   The look: a living "nucleus" orb in the JazzWorld logo colours (NucleusOrb.jsx) that
   moves with the voice, as the launcher, a frosted-glass panel, and a soft glow
   around the edge of the screen while she listens, thinks or speaks. Her voice is
   Anam's; her face is never shown. Ctrl/Cmd + K opens and closes her. */

const STARTERS = ["What needs my attention this week?", "Summarise last quarter's exits", "Show me exits in P&O this year", "How do I upload HR data?"];
const DONE = {
  alert_status: () => "Done. The alert's status is updated.",
  send_record: out => `Sent to ${(out.sent || []).join(", ")}.`,
  share_consented_line: out => `Sent the consented line to ${out.sentTo}.`,
  recode: () => "Done. The analysis is running again; the record updates in about a minute.",
  grant_access: out => `Done. ${(out.user && out.user.email) || "They"} can now sign in.`
};
const BARS = 28;

function runAction(token, a) {
  const g = a.args || {};
  switch (a.kind) {
    case "alert_status":
      return api.alertStatus(token, g.alertId, g.status);
    case "send_record":
      return api.exitSend(token, g.interviewId, {});
    case "share_consented_line":
      return api.exitShareConsent(token, g.interviewId);
    case "recode":
      return api.exitRecode(token, g.interviewId);
    case "grant_access":
      return api.adminGrantAccess(token, { email: g.email, role: g.role, entityCodes: g.entityCodes || [] });
    default:
      return Promise.reject(new Error("I can't do that one yet."));
  }
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || "");

/** A live waveform while recording, driven by the microphone level. */
function Wave({ level }) {
  const bars = Array.from({ length: BARS }, (_, i) => {
    const shape = Math.sin((i / (BARS - 1)) * Math.PI); // taller in the middle
    return Math.max(0.2, Math.min(1, shape * (0.25 + level * 1.6) * (0.7 + 0.3 * Math.sin(i * 1.7 + Date.now() / 140))));
  });
  return (
    <span className="jm-wave" aria-hidden="true">
      {bars.map((h, i) => (
        <i key={i} style={{ transform: `scaleY(${h})` }} />
      ))}
    </span>
  );
}

export default function AssistantPanel({ token, me, page, onNavigate }) {
  const [open, setOpen] = useState(false);
  const [voiceOn, setVoiceOn] = useState(() => {
    try {
      return localStorage.getItem("jw_assistant_voice") !== "off";
    } catch (e) {
      return true;
    }
  });
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const voice = useAssistantVoice(token);
  const rec = useRecorder(token);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const first = (me && me.name ? me.name.split(" ")[0] : "") || "";

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [msgs, busy]);

  // Escape closes; Ctrl/Cmd + K opens and closes from anywhere in the console
  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) close();
        else openPanel();
      } else if (open && e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  function openPanel() {
    setOpen(true);
    voice.unlock();
    if (voiceOn) voice.start();
    setTimeout(() => inputRef.current && inputRef.current.focus(), 60);
  }
  function close() {
    setOpen(false);
    voice.stop();
    rec.finish();
  }
  function toggleVoice() {
    voice.unlock();
    const next = !voiceOn;
    setVoiceOn(next);
    try {
      localStorage.setItem("jw_assistant_voice", next ? "on" : "off");
    } catch (e) {}
    if (next) voice.start();
    else voice.stop();
  }

  async function ask(question) {
    const q = String(question || "").trim();
    if (!q || busy) return;
    voice.unlock();
    voice.interrupt();
    const history = [...msgs.filter(m => m.role === "user" || m.role === "assistant"), { role: "user", content: q }];
    setMsgs(history);
    setText("");
    setBusy(true);
    try {
      const out = await api.assistant(token, { messages: history.map(m => ({ role: m.role, content: m.content })), page });
      const reply = { role: "assistant", content: out.say, detail: out.detail, table: out.table, action: out.action, suggestions: out.suggestions, navigate: out.navigate };
      setMsgs(m => [...m, reply]);
      if (out.navigate) onNavigate(out.navigate);
      if (voiceOn) voice.say(out.say);
    } catch (e) {
      setMsgs(m => [...m, { role: "assistant", content: e.message || "Sorry, something went wrong." }]);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(i, a) {
    setMsgs(m => m.map((x, k) => (k === i ? { ...x, action: { ...a, state: "running" } } : x)));
    try {
      const out = await runAction(token, a);
      const msg = (DONE[a.kind] || (() => "Done."))(out || {});
      setMsgs(m => [...m.map((x, k) => (k === i ? { ...x, action: { ...a, state: "done" } } : x)), { role: "assistant", content: msg }]);
      if (voiceOn) voice.say(msg);
    } catch (e) {
      setMsgs(m => [...m.map((x, k) => (k === i ? { ...x, action: { ...a, state: "failed", error: e.message } } : x))]);
    }
  }

  function talk() {
    voice.unlock();
    if (rec.state === "recording") return rec.finish();
    if (rec.state !== "idle") return undefined;
    voice.interrupt();
    return rec.begin((said, err) => {
      if (said) ask(said);
      else if (err) setMsgs(m => [...m, { role: "assistant", content: err }]);
    });
  }

  const mood = rec.state === "recording" ? "listening" : busy || rec.state === "transcribing" ? "thinking" : voice.speaking ? "speaking" : "idle";
  const status =
    mood === "listening"
      ? "Listening"
      : rec.state === "transcribing"
        ? "Transcribing"
        : mood === "thinking"
          ? "Thinking"
          : mood === "speaking"
            ? "Speaking"
            : !voiceOn
              ? "Voice off"
              : voice.status === "connecting"
                ? "Connecting voice"
                : voice.status === "failed"
                  ? "Text only"
                  : "Ready";
  const last = msgs.length - 1;
  // the orb follows whoever is talking: the microphone while listening, her voice otherwise
  const orbLevel = () => (rec.state === "recording" ? rec.level : voice.speaking ? voice.outLevel() : 0);

  return (
    <div className="jm-root">
      {/* her voice plays through the audio element; the face (video) is never shown */}
      <video id={ASSISTANT_VIDEO_ID} autoPlay playsInline muted className="jm-video" />
      <audio id={ASSISTANT_AUDIO_ID} autoPlay />

      <div className={`jm-edge ${open && mood !== "idle" ? `on ${mood}` : ""}`} aria-hidden="true" />

      {open && (
        <div className="jm-panel" role="dialog" aria-label="Jazzmin, your HR assistant">
          <div className="jm-head">
            <NucleusOrb size={30} mood={mood} getLevel={orbLevel} />
            <div className="jm-title">
              <div className="jm-name">Jazzmin</div>
              <div className={`jm-status ${mood !== "idle" ? "live" : ""}`} aria-live="polite">
                {status}
              </div>
            </div>
            <button type="button" className="jm-icon" onClick={toggleVoice} aria-pressed={voiceOn} aria-label={voiceOn ? "Turn voice off" : "Turn voice on"} title={voiceOn ? "Voice on" : "Voice off"}>
              {voiceOn ? <Volume2 size={17} /> : <VolumeX size={17} />}
            </button>
            <button type="button" className="jm-icon" onClick={close} aria-label="Close Jazzmin" title="Close (Esc)">
              <X size={17} />
            </button>
          </div>

          {voiceOn && voice.blocked && (
            <button type="button" className="jm-notice" onClick={voice.unlock}>
              <Volume2 size={14} /> Your browser paused the sound. Click to hear Jazzmin.
            </button>
          )}

          <div className="jm-list" ref={listRef}>
            {msgs.length === 0 ? (
              <div className="jm-welcome">
                <NucleusOrb size={64} mood={mood} getLevel={orbLevel} />
                <div className="jm-hello">
                  {greeting()}
                  {first ? `, ${first}` : ""}.
                </div>
                <div className="jm-sub">I can show you the exit data, explain what it means, and guide you around the console.</div>
                <div className="jm-starters">
                  {STARTERS.map(s => (
                    <button key={s} type="button" className="jm-starter" onClick={() => ask(s)}>
                      <span>{s}</span>
                      <ArrowUpRight size={15} />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              msgs.map((m, i) =>
                m.role === "user" ? (
                  <div key={i} className="jm-user">
                    <span>{m.content}</span>
                  </div>
                ) : (
                  <div key={i} className="jm-reply">
                    <div className="jm-text">{m.content}</div>
                    {m.detail && <div className="jm-detail">{m.detail}</div>}
                    {m.table && m.table.rows.length > 0 && (
                      <div className="jm-card jm-table">
                        <table>
                          <thead>
                            <tr>
                              {m.table.columns.map((c, k) => (
                                <th key={k}>{c}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {m.table.rows.map((r, k) => (
                              <tr key={k}>
                                {r.map((v, j) => (
                                  <td key={j}>{String(v ?? "")}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {m.navigate && (
                      <button type="button" className="jm-link" onClick={() => onNavigate(m.navigate)}>
                        Show it again <ArrowUpRight size={13} />
                      </button>
                    )}
                    {m.action && (
                      <div className="jm-card jm-action">
                        <div className="jm-action-label">{m.action.label}</div>
                        {m.action.state === "done" ? (
                          <div className="jm-detail">Done.</div>
                        ) : m.action.state === "failed" ? (
                          <div className="jm-error">{m.action.error}</div>
                        ) : (
                          <div className="jm-action-row">
                            <button type="button" className="jm-pill dark" disabled={m.action.state === "running"} onClick={() => confirm(i, m.action)}>
                              {m.action.state === "running" ? "Working…" : "Confirm"}
                            </button>
                            <button type="button" className="jm-pill" onClick={() => setMsgs(x => x.map((y, k) => (k === i ? { ...y, action: null } : y)))}>
                              Cancel
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {m.suggestions && m.suggestions.length > 0 && i === last && !busy && (
                      <div className="jm-chips">
                        {m.suggestions.map(s => (
                          <button key={s} type="button" className="jm-chip" onClick={() => ask(s)}>
                            {s}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              )
            )}
            {busy && (
              <div className="jm-reply">
                <span className="jm-thinking">Thinking</span>
              </div>
            )}
          </div>

          <form
            className={`jm-composer ${rec.state !== "idle" ? "recording" : ""}`}
            onSubmit={e => {
              e.preventDefault();
              ask(text);
            }}
          >
            {rec.state === "recording" ? (
              <>
                <Wave level={rec.level} />
                <button type="button" className="jm-round dark" onClick={talk} aria-label="Stop and send" title="Stop and send">
                  <Square size={13} fill="currentColor" />
                </button>
              </>
            ) : rec.state === "transcribing" ? (
              <span className="jm-thinking" style={{ flex: 1, paddingLeft: 6 }}>
                Transcribing
              </span>
            ) : (
              <>
                <input ref={inputRef} type="text" value={text} onChange={e => setText(e.target.value)} placeholder="Ask Jazzmin" aria-label="Message Jazzmin" />
                {text.trim() ? (
                  <button type="submit" className="jm-round dark" disabled={busy} aria-label="Send">
                    <ArrowUp size={17} />
                  </button>
                ) : (
                  <button type="button" className="jm-round" onClick={talk} aria-label="Speak to Jazzmin" title="Speak">
                    <Mic size={17} />
                  </button>
                )}
              </>
            )}
          </form>
          <div className="jm-foot">Answers use only the data you're allowed to see. Nothing changes until you confirm.</div>
        </div>
      )}

      <button type="button" className={`jm-launcher ${open ? "is-open" : ""}`} onClick={() => (open ? close() : openPanel())} aria-label={open ? "Close Jazzmin" : "Ask Jazzmin"} aria-expanded={open}>
        {!open && (
          <span className="jm-hint">
            Ask Jazzmin <kbd>{isMac ? "⌘" : "Ctrl"} K</kbd>
          </span>
        )}
        <NucleusOrb size={open ? 44 : 52} mood={mood} getLevel={orbLevel} />
      </button>
    </div>
  );
}
