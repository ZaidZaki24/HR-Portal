import React, { useEffect, useState } from "react";
import { api } from "../../api.js";

/* Alerts from Tazeen's rules (src/insights/alerts.js), each with "why this alert":
   the threshold against what was seen, the exits that count, who it goes to, whether
   the manager is told, and what would clear it. */

const STATUS_LABEL = { open: "Open", acknowledged: "Acknowledged", actioned: "Actioned", dismissed: "Dismissed", cleared: "Cleared" };

/* Alerts of the same kind about the same team read as one row ("2 regrettable exits
   name the manager · Enterprise Sales"), not one row per exit. Used by Home too. */
export function groupAlerts(list) {
  const groups = new Map();
  for (const a of list) {
    const key = `${a.rule}|${a.title}|${a.status}`;
    if (!groups.has(key)) groups.set(key, { key, rule: a.rule, ruleLabel: a.ruleLabel, severity: a.severity, status: a.status, title: a.title, firstSeen: a.firstSeen, ids: [], alerts: [] });
    const g = groups.get(key);
    g.ids.push(a.id);
    g.alerts.push(a);
    if (a.severity === "act") g.severity = "act";
    if (new Date(a.firstSeen) < new Date(g.firstSeen)) g.firstSeen = a.firstSeen;
  }
  return [...groups.values()].map(g => {
    if (g.alerts.length < 2) return { ...g, detail: g.alerts[0].detail };
    const people = [];
    const seen = new Set();
    g.alerts.forEach(a => (a.detail.people || []).forEach(p => !seen.has(p.id) && (seen.add(p.id), people.push(p))));
    const n = g.alerts.length;
    const title = g.rule === "single_mgr" ? g.title.replace(/^A regrettable exit names the manager/, `${n} regrettable exits name the manager`) : `${g.title} (${n})`;
    return { ...g, title, detail: { ...g.alerts[0].detail, people } };
  });
}

export default function AlertsPage({ token, focusId, onOpenExit, toolbar }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(focusId || null);
  const [showClosed, setShowClosed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = () => api.alerts(token).then(x => (setD(x), setError(""))).catch(e => setError(e.message));
  useEffect(() => {
    load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setOpen(focusId || null), [focusId]);

  if (error) return <div className="pos" style={{ padding: 32 }}>{error}</div>;
  if (!d) return <div className="pos muted" style={{ padding: 32 }}>Loading alerts…</div>;

  const active = groupAlerts(d.alerts.filter(a => ["open", "acknowledged"].includes(a.status)));
  const closed = d.alerts.filter(a => !["open", "acknowledged"].includes(a.status));
  const list = showClosed ? groupAlerts(d.alerts) : active;
  const act = active.filter(a => a.severity === "act").length;
  const isOpen = g => open && (open === g.key || g.ids.includes(open));

  return (
    <div className="pos" style={{ maxWidth: 1120, margin: "0 auto" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "8px 0" }}>
        {toolbar}
        <span className="tag">HR only · managers never see this</span>
        <div style={{ flex: "1 1 10px" }} />
        <button
          type="button"
          className="btn small"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.alertsRecheck(token);
              await load();
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Checking…" : "Check the rules now"}
        </button>
      </div>
      <div style={{ padding: "36px 0 28px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="eyebrow">Alerts · recomputed nightly{d.evaluation ? ` · last ${new Date(d.evaluation.evaluatedAt).toLocaleString()}` : ""}</div>
        <h1 style={{ maxWidth: 860 }}>
          {active.length === 0
            ? "No open alerts. Nothing crosses a threshold right now."
            : `${active.length} open alert${active.length === 1 ? "" : "s"}${act ? `, ${act} that need${act === 1 ? "s" : ""} a conversation` : ""}.`}
        </h1>
      </div>

      <div className="hair">
        {list.map(a => (
          <div key={a.key} className="hair" style={{ padding: "18px 0", borderTop: "1px solid #E5E7EB" }}>
            <button type="button" onClick={() => setOpen(isOpen(a) ? null : a.key)} style={{ all: "unset", cursor: "pointer", display: "flex", gap: 14, alignItems: "baseline", flexWrap: "wrap", width: "100%" }} aria-expanded={isOpen(a)}>
              <span className={`tag ${a.severity === "act" ? "reg" : ""}`}>{a.ruleLabel}</span>
              <span style={{ fontSize: 17, fontWeight: 500, flex: "1 1 300px" }}>{a.title}</span>
              <span className="muted" style={{ fontSize: 14 }}>
                {STATUS_LABEL[a.status]} · since {new Date(a.firstSeen).toLocaleDateString()}
              </span>
            </button>
            {isOpen(a) && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 32, padding: "18px 0 6px" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="eyebrow">Why this alert</div>
                  <div>{a.detail.why}</div>
                  <div className="muted" style={{ fontSize: 14 }}>
                    Rule: {a.detail.threshold}
                    <br />
                    Seen: {a.detail.observed}
                  </div>
                  {a.detail.validate && <div className="muted" style={{ fontSize: 14 }}>{a.detail.validate}</div>}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="eyebrow">The exits that count</div>
                  {(a.detail.people || []).length ? (
                    a.detail.people.map(p => (
                      <button key={p.id} type="button" className="link" style={{ textAlign: "left" }} onClick={() => onOpenExit(p.id)}>
                        {p.name || "Leaver"} · {p.date}
                      </button>
                    ))
                  ) : (
                    <span className="muted">Outside your entities.</span>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="eyebrow">What happens</div>
                  <div className="muted" style={{ fontSize: 14 }}>
                    Goes to: {a.detail.goesTo}
                    <br />
                    Is the manager told? {a.detail.managerTold}
                    <br />
                    {a.detail.clears}
                  </div>
                  {a.status !== "cleared" && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
                      {["acknowledged", "actioned", "dismissed"].filter(s => s !== a.status).map(s => (
                        <button key={s} type="button" className="btn small" onClick={() => Promise.all(a.ids.map(id => api.alertStatus(token, id, s))).then(load)}>
                          Mark {STATUS_LABEL[s].toLowerCase()}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      {closed.length > 0 && (
        <button type="button" className="link" style={{ marginTop: 16 }} onClick={() => setShowClosed(s => !s)}>
          {showClosed ? "Hide closed alerts" : `Show ${closed.length} closed or cleared`}
        </button>
      )}

      <details style={{ marginTop: 28 }}>
        <summary>The rules</summary>
        <table className="pos-table">
          <thead>
            <tr>
              <th>Rule</th>
              <th>Goes to</th>
              <th>Is the manager told?</th>
            </tr>
          </thead>
          <tbody>
            {d.rules.map(r => (
              <tr key={r.key}>
                <td style={{ fontWeight: 600 }}>{r.label}</td>
                <td>{r.goesTo}</td>
                <td>{r.managerTold}</td>
              </tr>
            ))}
            <tr>
              <td style={{ fontWeight: 600 }}>Red flag</td>
              <td>Employee Relations, same day</td>
              <td>Never through this channel</td>
            </tr>
          </tbody>
        </table>
        {d.evaluation && d.evaluation.unavailable && d.evaluation.unavailable.length > 0 && (
          <div className="muted" style={{ fontSize: 14, marginTop: 10 }}>
            Can&apos;t evaluate yet: {[...new Set(d.evaluation.unavailable.map(u => `${u.rule.replace("_", " ")} (${u.reason})`))].join("; ")}.
          </div>
        )}
      </details>
    </div>
  );
}
