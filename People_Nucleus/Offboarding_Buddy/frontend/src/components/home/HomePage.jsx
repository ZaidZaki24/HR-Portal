import React, { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Download, Sparkles } from "lucide-react";
import { api } from "../../api.js";

/* Home: the exit-interview analytics dashboard. Every number comes from real
   finished interviews (backend GET /admin/analytics), scoped to what the reader may
   see, for one quarter and business. Two tabs keep it from being overwhelming:
   "Participation" (how many take part) and "Why they leave" (reasons and outcomes).
   Groups of fewer than 3 people are suppressed on the server, as in the full report. */

const fmtDuration = s => {
  if (s == null) return "—";
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m ? `${m}m ${String(sec).padStart(2, "0")}s` : `${sec}s`;
};
const fmtEnps = n => (n == null ? "—" : n > 0 ? `+${n}` : String(n));
const shareText = s => (s && !s.hidden ? s.text : s && s.hidden ? "<3" : "—");

// ---- small building blocks -------------------------------------------------
function Kpi({ label, value, sub, word, tone, onClick }) {
  const body = (
    <>
      <div className="eyebrow">{label}</div>
      <div className={`kpi-value ${word ? "word" : ""}`} style={{ color: tone, marginTop: 12 }}>
        {value ?? "—"}
      </div>
      {sub && (
        <div className="muted" style={{ marginTop: 8, fontSize: 14 }}>
          {sub}
        </div>
      )}
    </>
  );
  return onClick ? (
    <button type="button" className="card" onClick={onClick} style={{ textAlign: "left" }}>
      {body}
    </button>
  ) : (
    <div className="card">{body}</div>
  );
}

/* A labelled horizontal bar: label, a fill proportional to `max`, and the figure at
   the end. Colours come from the console theme (var(--pos-blue) is maroon in the
   JazzWorld look), so it stays on-theme without any blue. */
function Bar({ label, n, max, right, second }) {
  const width = max ? Math.max(n > 0 ? 2 : 0, (n / max) * 100) : 0;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 190px) 1fr auto", alignItems: "center", gap: 14 }}>
      <div style={{ fontWeight: 500, fontSize: 14 }}>{label}</div>
      <div style={{ height: 8, borderRadius: 999, background: "color-mix(in srgb, var(--pos-blue) 12%, transparent)", overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${width}%`, borderRadius: 999, background: second ? "var(--pos-aqua)" : "var(--pos-blue)", transition: "width .6s ease" }} />
      </div>
      <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", fontSize: 14, whiteSpace: "nowrap", color: "var(--pos-ink)" }}>{right}</div>
    </div>
  );
}

function Card({ title, note, children, action }) {
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        {action}
      </div>
      {children}
      {note && <div className="muted" style={{ fontSize: 13 }}>{note}</div>}
    </div>
  );
}

// ---- the funnel ------------------------------------------------------------
function Funnel({ funnel, drop }) {
  const base = funnel[0] ? funnel[0].n : 0;
  const max = Math.max(1, ...funnel.map(s => s.n));
  if (!base) return <div className="muted">No interviews in this period yet.</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {funnel.map(s => (
        <Bar key={s.key} label={s.label} n={s.n} max={max} right={`${s.n}${s.pct != null ? ` · ${s.pct}%` : ""}`} />
      ))}
      {drop && (
        <div className="mini-row" style={{ cursor: "default" }}>
          <span className="tag">Biggest drop-off</span>
          <span className="grow" style={{ fontSize: 14 }}>
            {drop.lost} left between “{drop.from}” and “{drop.to}”.
          </span>
        </div>
      )}
    </div>
  );
}

// ---- language bar chart ----------------------------------------------------
/* Vertical bars, one per interview language on the x-axis, height = how many leavers
   chose it. Count sits above each bar, the language and its share below. */
function LangBars({ data, max }) {
  const H = 150; // plotting height in px
  return (
    <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-around", gap: 18, minHeight: H + 48, paddingTop: 8 }}>
      {data.map(l => {
        const h = max ? Math.max(l.n > 0 ? 6 : 0, (l.n / max) * H) : 0;
        return (
          <div key={l.code} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", flex: 1, maxWidth: 110 }}>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 6, color: "var(--pos-ink)", fontVariantNumeric: "tabular-nums" }}>{l.n}</div>
            <div style={{ width: "100%", maxWidth: 60, height: h, borderRadius: "12px 12px 5px 5px", background: "linear-gradient(180deg, var(--pos-blue), color-mix(in srgb, var(--pos-blue) 62%, transparent))", transition: "height .6s ease" }} />
            <div style={{ marginTop: 12, fontSize: 14, fontWeight: 600 }}>{l.label}</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{shareText(l.share)}</div>
          </div>
        );
      })}
    </div>
  );
}

// ---- sentiment line --------------------------------------------------------
function Sentiment({ points, hasRegretted }) {
  const W = 720;
  const H = 180;
  const padL = 34;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const n = points.length || 1;
  const x = i => padL + (i * (W - padL - padR)) / Math.max(1, n - 1);
  const y = v => padT + ((1 - v) / 2) * (H - padT - padB); // v in [-1,1] → top..bottom
  const line = key =>
    points
      .map((p, i) => (p[key] == null ? null : `${x(i)},${y(p[key])}`))
      .filter(Boolean)
      .join(" ");
  const anyAll = points.some(p => p.all != null);
  if (!anyAll) return <div className="muted">Not enough rated answers yet to show a trend.</div>;
  return (
    <div>
      <div className="muted" style={{ fontSize: 13, marginBottom: 8, display: "flex", gap: 18, flexWrap: "wrap" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 14, height: 3, borderRadius: 2, background: "var(--pos-blue)" }} /> All leavers
        </span>
        {hasRegretted && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 14, height: 3, borderRadius: 2, background: "var(--pos-amber)" }} /> Regretted
          </span>
        )}
        <span style={{ marginInlineStart: "auto" }}>Average voice + text sentiment, −1 to +1</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Sentiment through the year">
        {/* zero line */}
        <line x1={padL} y1={y(0)} x2={W - padR} y2={y(0)} stroke="color-mix(in srgb, var(--pos-ink) 14%, transparent)" strokeWidth="1" strokeDasharray="4 4" />
        <text x={4} y={y(0) + 4} fontSize="10" fill="color-mix(in srgb, var(--pos-ink) 45%, transparent)">0</text>
        <text x={4} y={y(1) + 4} fontSize="10" fill="color-mix(in srgb, var(--pos-ink) 45%, transparent)">+1</text>
        <text x={4} y={y(-1) + 4} fontSize="10" fill="color-mix(in srgb, var(--pos-ink) 45%, transparent)">−1</text>
        {hasRegretted && <polyline points={line("regretted")} fill="none" stroke="var(--pos-amber)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        <polyline points={line("all")} fill="none" stroke="var(--pos-blue)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (p.all == null ? null : <circle key={i} cx={x(i)} cy={y(p.all)} r="3" fill="var(--pos-blue)" />))}
        {points.map((p, i) => (i % 2 === 0 ? <text key={`l${i}`} x={x(i)} y={H - 8} fontSize="11" textAnchor="middle" fill="color-mix(in srgb, var(--pos-ink) 55%, transparent)">{p.label}</text> : null))}
      </svg>
    </div>
  );
}

// ---- export ----------------------------------------------------------------
function exportCsv(d) {
  const rows = [
    ["Exit interview analytics"],
    ["Quarter", d.label],
    ["Business", d.entityName],
    [],
    ["Metric", "Value"],
    ["Interviews completed", d.kpis.completed],
    ["Completion rate", shareText(d.kpis.completionRate)],
    ["Average session (seconds)", d.kpis.avgSessionSeconds ?? ""],
    ["Exit eNPS", d.kpis.enps ?? ""],
    ["Regretted attrition", shareText(d.kpis.regrettedAttrition)],
    [],
    ["Funnel step", "Count", "%"],
    ...d.funnel.map(f => [f.label, f.n, f.pct ?? ""]),
    [],
    ["Theme", "Count", "Share"],
    ...d.themes.map(t => [t.label, t.n, shareText(t.share)]),
    [],
    ["Language", "Count", "Share"],
    ...d.langMix.map(l => [l.label, l.n, shareText(l.share)])
  ];
  const csv = rows.map(r => r.map(c => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `exit-analytics-${d.quarter}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---- theme drill-down ------------------------------------------------------
/* What sits behind one theme: the coded interviews that mention it, each with the
   leaver's own words, how controllable it was and what might have kept them, plus the
   push/pull split and where it concentrates. Opens over the dashboard; every row opens
   that leaver's full exit record. */
function Chip({ label, value }) {
  return (
    <div style={{ padding: "10px 14px", borderRadius: 12, background: "color-mix(in srgb, var(--pos-blue) 7%, transparent)", minWidth: 120 }}>
      <div className="eyebrow" style={{ fontSize: 11 }}>{label}</div>
      <div style={{ fontWeight: 600, fontSize: 15, marginTop: 4 }}>{value}</div>
    </div>
  );
}

function ThemeDetail({ token, code, params, onClose, onOpenExit }) {
  const [t, setT] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    setT(null);
    setErr("");
    api
      .analyticsTheme(token, code, params)
      .then(x => live && setT(x))
      .catch(e => live && setErr(e.message || "Request failed"));
    return () => {
      live = false;
    };
  }, [token, code, params]);

  useEffect(() => {
    const onKey = e => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ctrl = t && t.controllable ? t.controllable : { yes: 0, partly: 0, no: 0 };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t ? `${t.label} — interviews` : "Theme detail"}
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 60, background: "color-mix(in srgb, var(--pos-ink) 40%, transparent)", display: "flex", justifyContent: "center", alignItems: "flex-start", padding: "4vh 16px", overflowY: "auto" }}
    >
      <div
        className="card"
        onClick={e => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 920, display: "flex", flexDirection: "column", gap: 20 }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <button type="button" className="link" onClick={onClose} style={{ display: "inline-flex", alignItems: "center", gap: 6, alignSelf: "flex-start" }}>
              <ArrowLeft size={15} /> Back to themes
            </button>
            <h2 style={{ margin: "4px 0 0" }}>{t ? t.label : "Loading…"}</h2>
            {t && <div className="muted" style={{ fontSize: 14 }}>{t.hint}</div>}
          </div>
          {t && <span className="tag">{t.entityName}</span>}
        </div>

        {err && <div className="pos">{err}</div>}
        {!t && !err && <div className="muted">Loading…</div>}

        {t && (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <Chip label="Interviews" value={t.n} />
              <Chip label="Share of coded" value={shareText(t.share)} />
              <Chip label="Pushed out / Pulled away" value={`${t.pushPull.push} · ${t.pushPull.pull}`} />
              <Chip label="JazzWorld could change" value={`${ctrl.yes} yes · ${ctrl.partly} partly · ${ctrl.no} no`} />
            </div>

            {(t.topLevers.length > 0 || t.topDepartments.length > 0) && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 16 }}>
                {t.topLevers.length > 0 && (
                  <div>
                    <div className="eyebrow" style={{ marginBottom: 8 }}>What might have kept them</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {t.topLevers.map((l, i) => (
                        <div key={i} className="mini-row" style={{ cursor: "default" }}>
                          <span className="grow" style={{ fontSize: 14 }}>{l.label}</span>
                          <span className="muted" style={{ fontSize: 14 }}>{l.n}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {t.topDepartments.length > 0 && (
                  <div>
                    <div className="eyebrow" style={{ marginBottom: 8 }}>Where it concentrates</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {t.topDepartments.map((dp, i) => (
                        <div key={i} className="mini-row" style={{ cursor: "default" }}>
                          <span className="grow" style={{ fontSize: 14 }}>{dp.label}</span>
                          <span className="muted" style={{ fontSize: 14 }}>{dp.n}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <div className="eyebrow" style={{ marginBottom: 10 }}>Interviews that raised this ({t.n})</div>
              {t.interviews.length ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {t.interviews.map(iv => (
                    <button
                      key={iv.id}
                      type="button"
                      onClick={() => onOpenExit(iv.id)}
                      className="card"
                      style={{ textAlign: "left", display: "flex", flexDirection: "column", gap: 8, cursor: "pointer" }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 600 }}>{iv.name || iv.session}</span>
                        <span className="muted" style={{ fontSize: 13 }}>
                          {[iv.business, iv.department, iv.grade].filter(Boolean).join(" · ") || iv.session}
                        </span>
                        <span style={{ marginInlineStart: "auto", display: "inline-flex", gap: 6 }}>
                          <span className="tag">{iv.pushPull === "pull" ? "Pulled away" : "Pushed out"}</span>
                          {iv.regrettable && <span className="tag reg">Regrettable</span>}
                        </span>
                      </div>
                      {iv.quote && <div style={{ fontSize: 14, fontStyle: "italic", color: "var(--pos-ink)" }}>“{iv.quote}”</div>}
                      <div className="muted" style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {iv.summary && <span>{iv.summary}</span>}
                        {iv.lever && <span>· Would have stayed for: {iv.lever}</span>}
                        <span style={{ marginInlineStart: "auto", display: "inline-flex", alignItems: "center", gap: 2 }}>
                          Open full report <ChevronRight size={14} />
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="muted">No interviews mention this theme in the chosen period.</div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---- the page --------------------------------------------------------------
export default function HomePage({ token, onOpenExit }) {
  const [params, setParams] = useState({ quarter: "", entity: "" });
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("participation");
  const [theme, setTheme] = useState(null); // a theme code when a drill-down is open

  useEffect(() => {
    let live = true;
    api
      .analytics(token, params)
      .then(x => live && (setD(x), setError("")))
      .catch(e => live && setError(e.message || "Request failed"));
    return () => {
      live = false;
    };
  }, [token, params]);

  // Close an open theme drill-down whenever the period or business changes.
  useEffect(() => setTheme(null), [params]);

  if (error) return <div className="pos" style={{ padding: 32 }}>{error}</div>;
  if (!d) return <div className="pos muted" style={{ padding: 32 }}>Loading…</div>;

  const k = d.kpis;
  const enpsTone = k.enps != null && k.enps < 0 ? "var(--pos-amber)" : undefined;
  const themeMax = Math.max(1, ...d.themes.map(t => t.n));
  const langMax = Math.max(1, ...d.langMix.map(l => l.n));

  return (
    <div className="pos" style={{ maxWidth: 1160, margin: "0 auto", display: "flex", flexDirection: "column", gap: 24 }}>
      {/* header + filters */}
      <div style={{ paddingTop: 8, display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 16 }}>
        <div style={{ flex: "1 1 320px", display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="eyebrow">Exit interview analytics · {d.entityName}</div>
          <h1 style={{ margin: 0 }}>{d.label.replace(/\s*\(.*\)/, "")}</h1>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <label style={{ position: "absolute", left: -9999 }} htmlFor="q">Period</label>
          <select id="q" value={params.quarter || d.quarter} onChange={e => setParams(p => ({ ...p, quarter: e.target.value }))}>
            {d.quarters.map(q => (
              <option key={q} value={q}>
                {q.replace("-", " ")}
              </option>
            ))}
          </select>
          <label style={{ position: "absolute", left: -9999 }} htmlFor="ent">Business</label>
          <select id="ent" value={params.entity} onChange={e => setParams(p => ({ ...p, entity: e.target.value }))}>
            <option value="">{d.entities.length > 1 ? "All businesses" : "All my businesses"}</option>
            {d.entities.map(e => (
              <option key={e.code} value={e.code}>
                {e.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => exportCsv(d)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Download size={15} /> Export
          </button>
        </div>
      </div>

      {/* what Jazzmin heard */}
      {d.headline && (
        <div className="card" style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
          <span className="jw-insight-mark" style={{ display: "inline-flex", height: 34, width: 34, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: 10, background: "color-mix(in srgb, var(--pos-blue) 14%, transparent)", color: "var(--pos-blue)" }}>
            <Sparkles size={17} />
          </span>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div className="eyebrow">What Jazzmin heard</div>
            <div style={{ fontSize: 15, lineHeight: 1.5 }}>{d.lines && d.lines[0] ? d.lines[0] : d.headline}</div>
          </div>
        </div>
      )}

      {/* tabs */}
      <div className="seg" role="tablist" aria-label="Analytics sections" style={{ alignSelf: "flex-start" }}>
        <button type="button" role="tab" aria-pressed={tab === "participation"} onClick={() => setTab("participation")}>
          Participation
        </button>
        <button type="button" role="tab" aria-pressed={tab === "why"} onClick={() => setTab("why")}>
          Why they leave
        </button>
      </div>

      {tab === "participation" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="kpi-grid">
            <Kpi label="Interviews completed" value={k.completed} sub={`in ${d.label.replace(/\s*\(.*\)/, "")}`} />
            <Kpi label="Completion rate" value={shareText(k.completionRate)} sub={k.voluntaryExits != null ? "of invited leavers" : "of interviews started"} />
            <Kpi label="Avg. session" value={fmtDuration(k.avgSessionSeconds)} sub="per completed interview" />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
            <Card title="Interview funnel">
              <Funnel funnel={d.funnel} drop={d.drop} />
            </Card>
            <Card title="How people talk to Jazzmin">
              {d.langMix.length ? (
                <LangBars data={d.langMix} max={langMax} />
              ) : (
                <div className="muted">No completed interviews in this period yet.</div>
              )}
            </Card>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="kpi-grid">
            <Kpi
              label="Exit eNPS"
              value={fmtEnps(k.enps)}
              tone={enpsTone}
              sub={k.enpsCounts && k.enpsCounts.n ? `${k.enpsCounts.promoters} promoters · ${k.enpsCounts.detractors} detractors of ${k.enpsCounts.n}` : "needs 10 answers for a score"}
            />
            <Kpi
              label="Regretted attrition"
              value={shareText(k.regrettedAttrition)}
              tone={k.regrettedAttrition && k.regrettedAttrition.pct != null && k.regrettedAttrition.pct >= 40 ? "var(--pos-amber)" : undefined}
              sub={k.voluntaryExits != null ? `${k.regrettableN ?? 0} of ${k.voluntaryExits} voluntary exits` : "upload HR leaver data to see this"}
            />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16 }}>
            <Card title="Themes Jazzmin detected">
              {d.themes.length ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {d.themes.map(t => (
                    <button
                      key={t.code}
                      type="button"
                      onClick={() => setTheme(t.code)}
                      title={`See the ${t.label.toLowerCase()} interviews`}
                      style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: "8px 6px", borderRadius: 10, cursor: "pointer" }}
                      onMouseEnter={e => (e.currentTarget.style.background = "color-mix(in srgb, var(--pos-blue) 6%, transparent)")}
                      onMouseLeave={e => (e.currentTarget.style.background = "none")}
                    >
                      <Bar
                        label={t.label}
                        n={t.n}
                        max={themeMax}
                        right={
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            {shareText(t.share)} <ChevronRight size={14} className="muted" />
                          </span>
                        }
                      />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="muted">No coded interviews in this period yet.</div>
              )}
            </Card>
            <Card title="Sentiment through the year" note="Twelve months to the end of this quarter.">
              <Sentiment points={d.sentiment} hasRegretted={d.hasRegretted} />
            </Card>
          </div>
          <Card title="Flagged by Jazzmin" action={<span className="tag">{d.flagged.length}</span>} note="Interviews Jazzmin escalated for a human to follow up.">
            {d.flagged.length ? (
              <table className="pos-table">
                <thead>
                  <tr>
                    <th>Session</th>
                    <th>Business</th>
                    <th>Why it was flagged</th>
                    <th>Owner</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {d.flagged.map(f => (
                    <tr key={f.id} onClick={() => onOpenExit(f.id)} style={{ cursor: "pointer" }}>
                      <td style={{ fontWeight: 600 }}>{f.session}</td>
                      <td>{f.business}</td>
                      <td>{f.reason}</td>
                      <td>{f.owner || "—"}</td>
                      <td>
                        <span className="tag reg">{f.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="muted">Nothing flagged in this period.</div>
            )}
          </Card>
        </div>
      )}

      {theme && (
        <ThemeDetail
          token={token}
          code={theme}
          params={{ quarter: d.quarter, entity: params.entity }}
          onClose={() => setTheme(null)}
          onOpenExit={onOpenExit}
        />
      )}
    </div>
  );
}
