import React, { useEffect, useState } from "react";
import { api } from "../../api.js";

/* The quarterly insight report, in the order of Tazeen's sample: who left, why
   (regrettable vs not), when against the pay review, what would have kept them,
   managers over the threshold, pay gap by grade, destinations, alumni. Every number
   comes from the server (src/insights/aggregates.js); groups under 3 show "<3". */

// chart colours follow the console look (people-os.css sets them per theme)
const BLUE = "var(--pos-blue)";
// "4 of 6" under a tile, unless the group is too small to show
const ofText = s => (s && !s.hidden ? `${s.n} of ${s.of}` : s && s.hidden ? "fewer than 3 people" : null);
const AQUA = "var(--pos-aqua)";

function Tile({ value, label, sub, tone }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="num" style={{ fontSize: 48, color: tone }}>
        {value ?? "—"}
      </div>
      <div style={{ fontWeight: 500 }}>{label}</div>
      {sub && <div className="muted">{sub}</div>}
    </div>
  );
}

function Section({ title, note, children }) {
  return (
    <section className="hair" style={{ padding: "32px 0", display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="eyebrow">{title}</div>
      {children}
      {note && (
        <div className="muted" style={{ fontSize: 14 }}>
          {note}
        </div>
      )}
    </section>
  );
}

/* One labelled row of thin bars from a shared baseline; the value is printed at the
   tip and the hover tooltip spells out n of N. */
function BarRow({ label, bars, max }) {
  const [tip, setTip] = useState(null);
  return (
    <div className={`hbar ${bars.length > 1 ? "hbar-pair" : ""}`} onMouseLeave={() => setTip(null)}>
      <div style={{ fontWeight: 500 }}>{label}</div>
      <div className="hbar-track" onMouseMove={e => setTip({ x: e.nativeEvent.offsetX })}>
        {bars.map((b, i) => (
          <div key={i} className={`hbar-fill ${i ? "second" : ""}`} style={{ width: b.suppressed || !b.n ? 0 : `${max ? Math.max(1.5, (b.n / max) * 100) : 0}%` }} />
        ))}
        {tip && (
          <div className="tip" style={{ left: tip.x, top: 0 }}>
            {bars.map((b, i) => (
              <div key={i}>
                {b.name ? `${b.name}: ` : ""}
                {b.suppressed ? "fewer than 3" : b.share ? `${b.n} of ${b.share.of}${b.share.pct != null && b.share.of >= 10 ? ` (${b.share.pct}%)` : ""}` : b.n}
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", fontSize: 14, whiteSpace: "nowrap" }}>
        {bars.map(b => (b.suppressed ? "<3" : b.share ? b.share.text : b.display || b.n)).join(" · ")}
      </div>
    </div>
  );
}

/* Rows hidden by the small-number rule carry no bar, so instead of a column of empty
   "<3" rows they're named once, in one line under the chart. */
const visible = b => b && !b.suppressed && b.n > 0;
function SmallGroups({ labels }) {
  if (!labels.length) return null;
  return (
    <div className="muted" style={{ fontSize: 14 }}>
      Also named, in groups too small to show: {labels.join(", ")}.
    </div>
  );
}
function Bars({ rows }) {
  const shown = rows.filter(visible);
  const max = Math.max(1, ...shown.map(x => x.n));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {shown.map(r => (
        <BarRow key={r.code || r.label} label={r.label} max={max} bars={[r]} />
      ))}
      {!shown.length && <div className="muted">Every group is under 3 people, so none can be shown on its own.</div>}
      <SmallGroups labels={rows.filter(r => !visible(r) && r.n > 0).map(r => r.label)} />
    </div>
  );
}

function DriverMix({ mix }) {
  if (mix.split) {
    // nothing coded among the exits HR didn't mind losing: show the regrettable side alone
    if (!mix.nonRegrettable.some(visible)) {
      if (!mix.regrettable.length) return <div className="muted">No coded exits in this period yet.</div>;
      return (
        <>
          <div className="muted" style={{ fontSize: 14 }}>
            Main reason among regrettable exits. Too few exits this period were not regrettable to compare the two groups.
          </div>
          <Bars rows={mix.regrettable} />
        </>
      );
    }
    const codes = [...new Set([...mix.regrettable.map(r => r.code), ...mix.nonRegrettable.map(r => r.code)])];
    const get = (list, c) => list.find(r => r.code === c) || { n: 0, display: "0", share: { n: 0, of: 0, text: "0" } };
    const shownCodes = codes.filter(c => visible(get(mix.regrettable, c)) || visible(get(mix.nonRegrettable, c)));
    const max = Math.max(1, ...shownCodes.map(c => Math.max(get(mix.regrettable, c).n, get(mix.nonRegrettable, c).n)));
    if (!codes.length) return <div className="muted">No coded exits in this period yet.</div>;
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="muted" style={{ fontSize: 14 }} aria-label="Legend">
          <span className="swatch" style={{ background: BLUE }} />
          Regrettable
          <span className="swatch" style={{ background: AQUA, marginLeft: 16 }} />
          Not regrettable · share of each group&apos;s main reason
        </div>
        {shownCodes.map(c => {
          const a = get(mix.regrettable, c);
          const b = get(mix.nonRegrettable, c);
          return <BarRow key={c} label={a.label || b.label} max={max} bars={[{ ...a, name: "Regrettable" }, { ...b, name: "Not regrettable" }]} />;
        })}
        <SmallGroups labels={codes.filter(c => !shownCodes.includes(c)).map(c => get(mix.regrettable, c).label || get(mix.nonRegrettable, c).label)} />
      </div>
    );
  }
  if (!mix.all.length) return <div className="muted">No coded exits in this period yet.</div>;
  return <Bars rows={mix.all} />;
}

/* How leavers rated each area of working here, and whether they'd recommend JazzWorld
   (eNPS). Everyone interviewed in the period, so these match the Home page. */
function Experience({ x }) {
  const r = x.recommend;
  const rated = x.areas.filter(a => a.mean != null);
  const score = r.enps != null ? (r.enps > 0 ? `+${r.enps}` : String(r.enps)) : r.n ? `${r.promoters} of ${r.n}` : "—";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 48 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="num" style={{ fontSize: 48, color: r.enps != null && r.enps < 0 ? "#B45309" : undefined }}>
          {score}
        </div>
        <div style={{ fontWeight: 500 }}>{r.enps != null ? "eNPS: would they recommend JazzWorld as an employer" : "would recommend JazzWorld (9 or 10 out of 10)"}</div>
        {r.n > 0 && (
          <div className="muted">
            {r.promoters} promoters · {r.passives} passive · {r.detractors} detractors, out of {r.n}
            {r.enps == null ? ". A score needs 10 answers." : ""}
          </div>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {rated.map(a => (
          <BarRow key={a.key} label={a.label} max={10} bars={[{ n: a.mean, display: `${a.mean.toFixed(1)} / 10` }]} />
        ))}
        {!rated.length && <div className="muted">Not enough area ratings yet (3 or more per area).</div>}
        {rated.length > 0 && <div className="muted" style={{ fontSize: 13 }}>Average rating out of 10 they gave each area in the interview.</div>}
      </div>
    </div>
  );
}

export default function InsightsReport({ token, onOpenExit, initialParams }) {
  const [params, setParams] = useState(() => ({ quarter: "", entity: "", department: "", ...(initialParams || {}) }));
  const [d, setD] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    api
      .insights(token, params)
      .then(x => live && (setD(x), setError("")))
      .catch(e => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [token, params]);

  if (error) return <div className="pos" style={{ padding: 32 }}>{error}</div>;
  if (!d) return <div className="pos muted" style={{ padding: 32 }}>Building the report…</div>;

  const c = d.coverage;
  const t = d.timing;
  const base = d.base === "regrettable" ? "regrettable" : "coded";
  return (
    <div className="pos" style={{ maxWidth: 1120, margin: "0 auto", display: "flex", flexDirection: "column", minHeight: "70vh" }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "8px 0" }}>
        <span className="tag">HR only · managers never see this</span>
        <div style={{ flex: "1 1 10px" }} />
        <label style={{ position: "absolute", left: -9999 }} htmlFor="q">Quarter</label>
        <select id="q" value={params.quarter || d.quarter} onChange={e => setParams(p => ({ ...p, quarter: e.target.value }))}>
          {d.quarters.map(q => (
            <option key={q} value={q}>
              {q.replace("-", " ")}
            </option>
          ))}
        </select>
        <label style={{ position: "absolute", left: -9999 }} htmlFor="ent">Entity</label>
        <select id="ent" value={params.entity} onChange={e => setParams(p => ({ ...p, entity: e.target.value, department: "" }))}>
          <option value="">{d.entities.length > 1 ? "All JazzWorld" : "All my entities"}</option>
          {d.entities.map(e => (
            <option key={e.code} value={e.code}>
              {e.name}
            </option>
          ))}
        </select>
        {d.departments.length > 0 && (
          <>
            <label style={{ position: "absolute", left: -9999 }} htmlFor="dep">Department</label>
            <select id="dep" value={params.department} onChange={e => setParams(p => ({ ...p, department: e.target.value }))}>
              <option value="">All departments</option>
              {d.departments.map(x => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </>
        )}
      </div>

      <div style={{ padding: "36px 0 28px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="eyebrow">
          Exit insight · {d.label} · {d.entityName}
          {d.department ? ` · ${d.department}` : ""}
        </div>
        <h1 style={{ maxWidth: 900 }}>{d.headline}</h1>
        {d.lines.map((l, i) => (
          <div key={i} className="muted" style={{ fontSize: 17, maxWidth: 860 }}>
            {l}
          </div>
        ))}
      </div>

      <div className="hair" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 32, padding: "28px 0" }}>
        <Tile value={c.voluntaryExits ?? d.n.exits} label={c.voluntaryExits != null ? "voluntary exits" : "exit interviews"} sub={c.voluntaryExits != null ? "from HR data" : "no HR leaver data for this period"} />
        <Tile value={c.regrettable} label="regrettable" sub={c.regrettable == null ? "HR hasn't marked regrettable yet" : null} tone="#B45309" />
        <Tile value={c.interviewed} label={c.voluntaryExits != null ? "of them interviewed" : "interviewed"} sub={[c.interviewedShare && !c.interviewedShare.hidden ? c.interviewedShare.text : null, c.unmatched ? `+${c.unmatched} interview${c.unmatched === 1 ? "" : "s"} not matched to HR data` : null].filter(Boolean).join(" · ") || null} />
        <Tile value={d.n.coded} label="coded by Jazzmin" sub={d.n.exits - d.n.coded ? `${d.n.exits - d.n.coded} still being analysed` : "all of them"} />
      </div>

      <Section title={d.driverMix.split ? "Why they left: regrettable vs not" : "Why they left"} note={d.driverMix.split ? null : "Upload HR leaver data with Regrettable to split this by the people JazzWorld wanted to keep."}>
        <DriverMix mix={d.driverMix} />
      </Section>

      <Section title="Trigger timing" note={!t.asrName ? "Add the pay review (ASR outcome) date on the HR data tab to time exits against it." : null}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 32 }}>
          <Tile value={t.within90 ? t.within90.text : "—"} label={`of ${base} exits resigned within 90 days of the ${t.asrName || "pay review"} outcome`} sub={ofText(t.within90)} tone={t.within90 && t.within90.pct > 35 ? "#B45309" : undefined} />
          <Tile value={t.medianLagWeeks != null ? `${Math.round(t.medianLagWeeks)} wk` : t.lagN ? "<3" : "—"} label="median from trigger to resignation" sub={t.lagN >= 3 ? `across ${t.lagN} exits with a clear trigger` : t.lagN ? "fewer than 3 exits with a clear trigger" : null} />
          <Tile value={t.stayConversations ? t.stayConversations.text : "—"} label="had a stay conversation inside that window" sub={ofText(t.stayConversations)} tone="var(--pos-blue)" />
        </div>
      </Section>

      <Section title={`Would have stayed if (${base}, n = ${d.leverTotal})`}>
        {d.levers.length ? (
          <Bars rows={d.levers} />
        ) : (
          <div className="muted">Not enough coded exits yet.</div>
        )}
      </Section>

      {d.experience && (
        <Section title={`Experience (everyone interviewed, n = ${d.experience.recommend.n || d.n.exits})`}>
          <Experience x={d.experience} />
        </Section>
      )}

      <Section title="Manager heatmap · 3 or more coded exits in 12 months" note={d.heatmap.length ? "Codes, not names. Each is checked against the team's engagement data before any conversation goes beyond the HRBP." : null}>
        {d.heatmap.length ? (
          <table className="pos-table">
            <thead>
              <tr>
                <th>Manager</th>
                <th>Unit</th>
                <th className="r">Exits (12 m)</th>
                <th className="r">Manager-coded</th>
                <th className="r">Regrettable</th>
                <th className="r">Team size</th>
              </tr>
            </thead>
            <tbody>
              {d.heatmap.map(m => (
                <tr key={m.code}>
                  <td style={{ fontWeight: 600 }}>{m.code}</td>
                  <td>{m.unit}</td>
                  <td className="r">{m.exits}</td>
                  <td className="r" style={{ fontWeight: m.mgrCoded >= 3 ? 700 : 400, color: m.mgrCoded >= 3 ? "#B45309" : undefined }}>
                    {m.mgrCoded}
                  </td>
                  <td className="r">{m.regrettable}</td>
                  <td className="r">{m.teamSize ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="muted">No manager has 3 or more coded exits in the last 12 months.</div>
        )}
      </Section>

      <Section title={`Pay gap evidence (${base} leavers who said what they're getting: ${d.compGap.disclosed} of ${d.compGap.of})`}>
        {d.compGap.rows.length ? (
          <table className="pos-table" style={{ maxWidth: 520 }}>
            <thead>
              <tr>
                <th>Grade</th>
                <th className="r">Median uplift taken</th>
                <th className="r">n</th>
              </tr>
            </thead>
            <tbody>
              {d.compGap.rows.map(r => (
                <tr key={r.grade}>
                  <td style={{ fontWeight: 600 }}>{r.grade}</td>
                  <td className="r">{r.display}</td>
                  <td className="r">{r.n < 3 ? "<3" : r.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="muted">No disclosed offers with a grade yet. Grades come from the HR data.</div>
        )}
      </Section>

      <Section title={`Destinations (${base}, n = ${d.destinations.reduce((a, r) => a + r.n, 0)})`}>
        {d.destinations.length ? (
          <Bars rows={d.destinations} />
        ) : (
          <div className="muted">No destinations yet.</div>
        )}
      </Section>

      <Section title="Alumni">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 32 }}>
          <Tile value={d.alumni.wouldReturn ? d.alumni.wouldReturn.text : "—"} label={`of ${base} leavers would come back (7/10 or higher)`} sub={ofText(d.alumni.wouldReturn)} tone="var(--pos-blue)" />
        </div>
      </Section>

      <div className="muted" style={{ fontSize: 13, paddingBottom: 8 }}>
        Groups of fewer than 3 people show as &lt;3, and so does the next smallest group in the same table. Under 10 people, shares read as &quot;4 of 6&quot;, not percentages.
      </div>

      {/* questions about the report go to Jazzmin, the orb in the corner */}
    </div>
  );
}
