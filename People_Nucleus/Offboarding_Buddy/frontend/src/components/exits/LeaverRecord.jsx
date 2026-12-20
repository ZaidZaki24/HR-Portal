import React, { useEffect, useMemo, useState } from "react";
import { api } from "../../api.js";

/* The exit record, Tazeen's "Exit — one leaver" page: what happened and why for one
   person, in HR's words and theirs. Built by the server (src/insights/record.js),
   already redacted for whoever is reading. */

const pronounTitle = name => (name ? `${name} would have stayed for` : "They would have stayed for");

function Kpi({ t }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="num" style={{ fontSize: 48, color: t.hot && !t.missing ? "#B45309" : t.missing ? "#9CA3AF" : undefined }}>
        {t.value}
        {t.unit && !t.missing && (
          <span className="muted" style={{ fontSize: 20, fontWeight: 600 }}>
            {" "}
            {t.unit}
          </span>
        )}
      </div>
      <div style={{ fontWeight: 500 }}>{t.label}</div>
      {t.sub && <div className="muted">{t.sub}</div>}
    </div>
  );
}

function Timeline({ timeline }) {
  const pts = timeline.points || [];
  // one lone point (usually just the company pay review) isn't a story yet
  if (pts.length < 2) return <div className="muted">No dated events for this person yet. Uploading their HR data (promotion, manager change, resignation) fills this in.</div>;
  const n = pts.length;
  const w = timeline.window;
  return (
    <div className="tl" role="list" aria-label="How it happened">
      <div className="tl-line" style={{ left: `${50 / n}%`, right: `${50 / n}%` }} />
      {w && <div className="tl-window" style={{ left: `${((w.from + 0.5) / n) * 100}%`, width: `${((w.to - w.from) / n) * 100}%` }} aria-hidden="true" />}
      <div className="tl-grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {pts.map((p, i) => (
          <div className="tl-m" key={i} role="listitem" title={p.source === "interview" ? "From the interview" : p.source === "both" ? "HR data and the interview" : "From HR data"}>
            <span className={`pt ${p.hot ? "hot" : ""} ${p.source === "interview" ? "interview" : ""}`} aria-hidden="true" />
            <b className={p.hot ? "amber" : ""}>{p.when}</b>
            <span>{p.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Quote({ q, onOpen }) {
  return (
    <span>
      <q>{q.quote}</q>{" "}
      {q.m != null && (
        <button type="button" className="link" style={{ fontSize: 13 }} onClick={() => onOpen(q.m)}>
          {q.minute != null ? `minute ${q.minute}` : "in the transcript"}
        </button>
      )}
    </span>
  );
}

function TranscriptDrawer({ transcript, focus, onClose }) {
  useEffect(() => {
    const el = focus != null && document.getElementById(`m${focus}`);
    if (el) el.scrollIntoView({ block: "center" });
    const onKey = e => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, onClose]);
  return (
    <div className="pos pos-drawer" role="dialog" aria-label="Transcript">
      <div style={{ display: "flex", alignItems: "center", padding: "16px 18px", borderBottom: "1px solid #E5E7EB" }}>
        <div className="eyebrow">Transcript · HR record</div>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn small" onClick={onClose}>
          Close
        </button>
      </div>
      <div style={{ overflowY: "auto", padding: "10px 8px 24px" }}>
        {transcript.map(m => (
          <div key={m.seq} id={`m${m.seq}`} className={`line ${m.seq === focus ? "hl" : ""}`}>
            <div className="muted" style={{ fontSize: 12 }}>
              {m.role === "ai" ? "Jazzmin" : "Leaver"} · minute {m.minute}
            </div>
            <div style={{ fontWeight: m.role === "ai" ? 400 : 500 }}>{m.textEn || m.text}</div>
            {m.textEn && m.textEn !== m.text && (
              <div className="muted" style={{ fontSize: 14, marginTop: 4 }} dir="auto">
                {m.text}
              </div>
            )}
          </div>
        ))}
        <div className="muted" style={{ fontSize: 13, padding: "12px 14px" }}>
          Anything routed to Employee Relations is not part of this transcript.
        </div>
      </div>
    </div>
  );
}

function CodingEditor({ record, drivers: allDrivers, levers, onSave, onCancel }) {
  const [rows, setRows] = useState(record.drivers.map(d => ({ code: d.code, pushPull: d.pushPull, controllable: d.controllable })));
  const [lever, setLever] = useState(record.stayed ? record.stayed.lever : "UNCLEAR");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const move = (i, d) => setRows(r => {
    const next = [...r];
    const j = i + d;
    if (j < 0 || j >= next.length) return r;
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });
  const unused = allDrivers.filter(d => !rows.some(r => r.code === d.code));
  return (
    <div className="answer" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="eyebrow">Confirm or adjust the coding</div>
      <div className="muted" style={{ fontSize: 14 }}>Your version is kept as the HR-reviewed reading; the AI never overwrites it.</div>
      {rows.map((r, i) => (
        <div key={r.code} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <b style={{ width: 22 }}>{i + 1}</b>
          <span style={{ width: 170, fontWeight: 600 }}>{(allDrivers.find(d => d.code === r.code) || {}).label}</span>
          <select value={r.pushPull} onChange={e => setRows(x => x.map((y, k) => (k === i ? { ...y, pushPull: e.target.value } : y)))} aria-label="Push or pull">
            <option value="push">push</option>
            <option value="pull">pull</option>
          </select>
          <select value={r.controllable} onChange={e => setRows(x => x.map((y, k) => (k === i ? { ...y, controllable: e.target.value } : y)))} aria-label="Controllable">
            <option value="yes">controllable</option>
            <option value="partly">partly controllable</option>
            <option value="no">not controllable</option>
          </select>
          <button type="button" className="btn small" onClick={() => move(i, -1)} aria-label="Move up" disabled={i === 0}>
            ↑
          </button>
          <button type="button" className="btn small" onClick={() => move(i, 1)} aria-label="Move down" disabled={i === rows.length - 1}>
            ↓
          </button>
          <button type="button" className="btn small" onClick={() => setRows(x => x.filter((_, k) => k !== i))} disabled={rows.length === 1}>
            Remove
          </button>
        </div>
      ))}
      {rows.length < 4 && unused.length > 0 && (
        <select value="" onChange={e => e.target.value && setRows(x => [...x, { code: e.target.value, pushPull: "push", controllable: "partly" }])} aria-label="Add a driver" style={{ width: 240 }}>
          <option value="">Add a reason…</option>
          {unused.map(d => (
            <option key={d.code} value={d.code}>
              {d.label}
            </option>
          ))}
        </select>
      )}
      <label style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ width: 170 }}>Would have stayed for</span>
        <select value={lever} onChange={e => setLever(e.target.value)}>
          {levers.map(l => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
      <textarea className="field" rows={2} placeholder="Note (optional): why you changed it" value={note} onChange={e => setNote(e.target.value)} />
      <div style={{ display: "flex", gap: 10 }}>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onSave({ drivers: rows, lever, note });
            } finally {
              setBusy(false);
            }
          }}
        >
          Save as reviewed
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default function LeaverRecord({ token, id, onBack, onOpenAlert, toolbar }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState(null);
  const [signal, setSignal] = useState(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(false);

  const load = () =>
    api
      .exitRecord(token, id)
      .then(d => {
        setData(d);
        setError("");
      })
      .catch(e => setError(e.message));
  useEffect(() => {
    load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // while the AI is still reading the interview, look again every few seconds
  const coding = data && data.record.status.coding;
  useEffect(() => {
    if (!data || !["pending", "running"].includes(coding)) return undefined;
    const t = setTimeout(load, 5000);
    return () => clearTimeout(t);
  }, [data, coding]); // eslint-disable-line react-hooks/exhaustive-deps

  const r = data && data.record;
  const transcriptOpen = focus !== null;
  const first = r && r.person.firstName;

  const act = async (fn, ok) => {
    setNotice("");
    try {
      const out = await fn();
      setNotice(ok(out));
    } catch (e) {
      setNotice(e.message);
    }
  };

  if (error)
    return (
      <div className="pos" style={{ padding: 32 }}>
        <p>{error}</p>
        <button type="button" className="btn" onClick={onBack}>
          Back to exits
        </button>
      </div>
    );
  if (!r)
    return (
      <div className="pos muted" style={{ padding: 32 }}>
        Loading the exit record…
      </div>
    );

  const coded = Boolean(r.headline);
  return (
    <div className="pos" style={{ maxWidth: 1160, margin: "0 auto", display: "flex", flexDirection: "column", minHeight: "70vh" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 24, padding: "8px 0" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontWeight: 600 }}>
          <button type="button" className="link muted" style={{ fontWeight: 500 }} onClick={onBack}>
            Exits
          </button>
          <span className="muted" style={{ fontWeight: 400 }}>
            /
          </span>
          <span className="muted" style={{ fontWeight: 500 }}>
            {r.breadcrumb}
          </span>
        </div>
        {toolbar}
        <div style={{ flex: "1 1 10px" }} />
        <span className="tag">{r.visibility}</span>
      </div>

      <div style={{ padding: "36px 0 28px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          <span className="eyebrow">{[r.person.shortName, r.person.jobTitle, r.person.grade, r.person.tenure].filter(Boolean).join(" · ")}</span>
          {r.regrettable === true && <span className="tag reg">Regrettable</span>}
          {r.regrettable === false && <span className="tag">Not regrettable</span>}
          {r.criticalRole && <span className="tag">Critical role</span>}
          {r.coding && r.coding.source === "human" && <span className="tag ok">Reviewed by HR</span>}
        </div>
        {coded ? (
          <h1 style={{ maxWidth: 860 }}>{r.headline}</h1>
        ) : (
          <h1 style={{ maxWidth: 860, color: "#9CA3AF" }}>
            {r.status.coding === "failed" ? "The analysis didn't finish." : "Jazzmin is still reading this interview…"}
          </h1>
        )}
        <div className="muted">{r.interviewLine}</div>
        {r.status.coding === "failed" && (
          <div>
            <span className="muted">{r.status.error} </span>
            <button type="button" className="btn small" onClick={() => act(() => api.exitRecode(token, id).then(load), () => "Queued again.")}>
              Try again
            </button>
          </div>
        )}
      </div>

      {coded && (
        <>
          {r.kpis.some(t => !t.missing) ? (
            <div className="hair" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 32, padding: "28px 0" }}>
              {r.kpis.map((t, i) => (
                <Kpi key={i} t={t} />
              ))}
            </div>
          ) : (
            <div className="hair muted" style={{ padding: "20px 0" }}>
              No HR record is linked to this interview yet, so months since promotion, internal moves, the trigger and the offer can&apos;t be shown. They appear once this person&apos;s HR data is uploaded.
            </div>
          )}

          <div className="hair" style={{ padding: "32px 0 24px", display: "flex", flexDirection: "column", gap: 28 }}>
            <div className="eyebrow">How it happened</div>
            <Timeline timeline={r.timeline} />
            {(r.timeline.note || (r.timeline.window && r.timeline.window.weeks != null)) && (
              <div className="amber" style={{ fontWeight: 500 }}>
                {r.timeline.note || `The amber stretch is the ${r.timeline.window.weeks} weeks we could have acted in.`}
              </div>
            )}
            {(r.timeline.points || []).length >= 2 && (
              <div className="muted" style={{ fontSize: 13 }}>
                Solid points come from HR data, dashed ones from the interview.
              </div>
            )}
          </div>

          <div className="hair" style={{ padding: "32px 0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 56 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <div className="eyebrow">Why, in {first ? `${first}'s` : "their"} words and ours</div>
              {r.drivers.map(d => (
                <div key={d.code} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
                    <div className="bar" title={`Confidence ${Math.round(d.confidence * 100)}%`} aria-label={`Confidence ${Math.round(d.confidence * 100)}%`}>
                      <i style={{ width: `${Math.round(d.confidence * 100)}%` }} />
                    </div>
                    <div style={{ fontWeight: 600, minWidth: 110 }}>{d.label}</div>
                    <span className={`tag ${d.pushPull}`}>{d.pushPull}</span>
                  </div>
                  {d.summary && (
                    <div className="muted" style={{ paddingLeft: 174 }}>
                      {d.summary}
                    </div>
                  )}
                  <div style={{ paddingLeft: 174, fontSize: 13 }} className="muted">
                    {d.controllable === "yes" ? "Controllable" : d.controllable === "partly" ? "Partly controllable" : "Not controllable"}
                    {d.evidence.length > 0 && " · "}
                    {d.evidence.map((e, k) => (
                      <button key={k} type="button" className="link" style={{ fontSize: 14, marginRight: 8 }} onClick={() => setFocus(e.m)} title={e.quote}>
                        evidence{d.evidence.length > 1 ? ` ${k + 1}` : ""}
                        {e.minute != null ? ` (min ${e.minute})` : ""}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {r.statedNote && (
                <div className="muted" style={{ marginTop: 4 }}>
                  {r.statedNote}
                </div>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="eyebrow">{pronounTitle(first)}</div>
              <div className="num" style={{ fontSize: 30, fontWeight: 700, lineHeight: 1.2 }}>
                {r.stayed && r.stayed.title}
              </div>
              {r.stayed && r.stayed.note && (
                <div className="muted" style={{ fontSize: 16 }}>
                  {r.stayed.note}
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 8, fontSize: 17, lineHeight: 1.45 }}>
                {r.quotes.map((q, i) => (
                  <Quote key={i} q={q} onOpen={setFocus} />
                ))}
              </div>
            </div>
          </div>

          <div className="hair" style={{ padding: "28px 0", display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 40 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="eyebrow">Pattern</div>
              {r.pattern ? (
                <>
                  <div style={{ fontSize: 17, fontWeight: 500 }}>{r.pattern.text}</div>
                  {r.pattern.alertId && (
                    <button type="button" className="link" style={{ textAlign: "left" }} onClick={() => onOpenAlert(r.pattern.alertId)}>
                      The alert is {r.pattern.status === "open" ? "open" : r.pattern.status}
                    </button>
                  )}
                </>
              ) : (
                <div className="muted">No pattern yet: no alert counts this exit.</div>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="eyebrow">For the manager</div>
              {r.forManager.line ? (
                <div style={{ fontSize: 17, fontWeight: 500 }}>
                  <q>{r.forManager.line}</q>
                </div>
              ) : null}
              <div className="muted">{r.forManager.note}</div>
              {r.forManager.delivered && <div className="muted">{r.forManager.delivered}</div>}
              {r.forLeadership.line && (
                <div style={{ marginTop: 8 }}>
                  <div className="eyebrow">For leadership</div>
                  <div style={{ fontWeight: 500, marginTop: 4 }}>
                    <q>{r.forLeadership.line}</q>
                  </div>
                </div>
              )}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="eyebrow">Folded away</div>
              <details
                onToggle={e => {
                  if (e.currentTarget.open && !signal && r.folded.managerSignal)
                    api.exitReveal(token, id).then(d => setSignal(d.managerSignal)).catch(err => setSignal({ error: err.message }));
                }}
              >
                <summary>Manager signal · restricted</summary>
                <div className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>
                  {!r.folded.managerSignal
                    ? "They didn't talk about their manager in a way that gives a signal."
                    : !signal
                      ? "Loading… (opening this is logged)"
                      : signal.error
                        ? signal.error
                        : `${["support", "feedback", "development", "fairness", "availability"].filter(k => signal[k] && signal[k] !== "unknown").map(k => `${k} ${signal[k]}`).join(" · ")}. ${signal.read || ""} Not shown to the manager or their line. Your opening of it is logged.`}
                </div>
              </details>
              <details>
                <summary>All quotes and the destination</summary>
                <div className="muted" style={{ fontSize: 14, lineHeight: 1.5, display: "flex", flexDirection: "column", gap: 6 }}>
                  {r.folded.allQuotes.map((q, i) => (
                    <span key={i}>
                      <b style={{ color: "#374151" }}>{q.code}</b> <Quote q={q} onOpen={setFocus} />
                    </span>
                  ))}
                  <span>
                    {[r.folded.destination.role, r.folded.destination.employer, r.folded.destination.type, r.folded.destination.country, r.folded.destination.upliftPct != null ? `+${r.folded.destination.upliftPct}%` : null].filter(Boolean).join(" · ") || "Destination not disclosed."}
                    {r.folded.alumni && r.folded.alumni.wouldReturn != null ? ` Would return: ${r.folded.alumni.wouldReturn}/10${r.folded.alumni.condition ? `, ${r.folded.alumni.condition}` : ""}.` : ""}
                    {r.folded.alumni && r.folded.alumni.recommend != null ? ` Would recommend JazzWorld: ${r.folded.alumni.recommend}/10.` : ""}
                  </span>
                  {r.folded.counterOffer && (
                    <span>
                      Counter-offer{r.folded.counterOffer.pct != null ? ` +${r.folded.counterOffer.pct}%` : ""}
                      {r.folded.counterOffer.outcome ? `, ${r.folded.counterOffer.outcome}` : ""}.
                    </span>
                  )}
                </div>
              </details>
              <details>
                <summary>Candour and red flags</summary>
                <div className="muted" style={{ fontSize: 14, lineHeight: 1.5 }}>
                  {r.folded.candour && r.folded.candour.score != null ? `Candour ${r.folded.candour.score}/10: ${r.folded.candour.note || ""}` : "Candour not scored."}
                  {r.folded.candour && r.folded.candour.deflections && r.folded.candour.deflections.length > 0 && ` Deflected: ${r.folded.candour.deflections.map(d => `${d.topic}${d.minute != null ? ` (min ${d.minute})` : ""}`).join(", ")}.`}
                  {r.folded.topicsDeclined && r.folded.topicsDeclined.length > 0 && ` Declined to discuss: ${r.folded.topicsDeclined.join(", ")}.`} Red flags: {r.folded.redFlags}.
                </div>
              </details>
            </div>
          </div>

          <div className="hair" style={{ padding: "20px 0", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            {!editing && (
              <button type="button" className="btn small" onClick={() => setEditing(true)}>
                Confirm or adjust coding
              </button>
            )}
            <button type="button" className="btn small" onClick={() => setFocus(r.transcript[0] ? r.transcript[0].seq : -1)}>
              Read the transcript
            </button>
            <div style={{ flex: 1 }} />
            {r.coding && (
              <span className="muted" style={{ fontSize: 13 }}>
                Coding v{r.coding.version} · {r.coding.source === "human" ? "reviewed by HR" : "AI"}
              </span>
            )}
          </div>
          {editing && (
            <CodingEditor
              record={r}
              drivers={data.drivers}
              levers={data.levers}
              onCancel={() => setEditing(false)}
              onSave={async change => {
                const out = await api.exitConfirm(token, id, change);
                setData(d => ({ ...d, record: out.record }));
                setEditing(false);
                setNotice("Saved as reviewed. The headline is being rewritten for your reading.");
              }}
            />
          )}
          {r.dataQuality.length > 0 && (
            <div className="muted" style={{ fontSize: 13, display: "flex", flexDirection: "column", gap: 4, paddingBottom: 8 }}>
              {r.dataQuality.map((q, i) => (
                <span key={i}>· {q}</span>
              ))}
            </div>
          )}
        </>
      )}

      <div style={{ flex: "1 1 10px" }} />
      {answer && (
        <div className="answer" style={{ marginTop: 24 }}>
          <div className="eyebrow" style={{ marginBottom: 6 }}>
            Jazzmin
          </div>
          <div>{answer.answer.replace(/\s*\[m\d+\]/g, "")}</div>
          {answer.cites && answer.cites.length > 0 && (
            <div style={{ marginTop: 8, fontSize: 14 }}>
              {answer.cites.map(c => (
                <button key={c} type="button" className="link" style={{ marginRight: 10 }} onClick={() => setFocus(c)}>
                  see minute {(r.transcript.find(m => m.seq === c) || {}).minute}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {notice && (
        <div className="muted" role="status" style={{ marginTop: 12 }}>
          {notice}
        </div>
      )}
      {/* questions about this exit go to Jazzmin, the orb in the corner; the two actions stay here */}
      <div className="hair" style={{ marginTop: 24, padding: "16px 0", display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "flex-end" }}>
        <button type="button" className="btn primary" onClick={() => act(() => api.exitSend(token, id, {}), out => `Sent to ${out.sent.join(", ")}.`)}>
          Send to HRBP
        </button>
        <button
          type="button"
          className="btn"
          disabled={r.forManager.status !== "shared" || Boolean(r.forManager.delivered)}
          title={r.forManager.status !== "shared" ? "There's no line they chose to share" : !r.managerEmailKnown ? "The HR data has no manager email" : ""}
          onClick={() => act(() => api.exitShareConsent(token, id).then(o => (load(), o)), out => `Sent the consented line to ${out.sentTo}.`)}
        >
          Share the consented line
        </button>
      </div>

      {transcriptOpen && <TranscriptDrawer transcript={r.transcript} focus={focus} onClose={() => setFocus(null)} />}
    </div>
  );
}
