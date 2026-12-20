import React, { useMemo } from "react";
import { ChevronRight, Search, X } from "lucide-react";
import { fmtWhen, matchesSearch, statusMeta } from "./admin/derive.js";

/* The Exits list: one calm row per leaver. Who they are (department, grade), what
   happened (the one-line headline), the main reason, and only the tags that change
   what HR does next: Regrettable, a disclosure routed to ER, unfinished or not yet
   reviewed. Ratings and scores live in the record and on Insights, not here. */
const FILTERS = [
  { id: null, label: "All", test: () => true },
  { id: "regrettable", label: "Regrettable", test: r => r.regrettable === true },
  { id: "review", label: "Needs review", test: r => r.status === "completed" && !r.reviewed, title: "Finished, but HR hasn't confirmed the coding yet" },
  { id: "progress", label: "Incomplete", test: r => r.status !== "completed" }
];

/* The assistant's filters ("exits in P&O from 1 Jan to 1 Aug 2026"), applied to the list the
   same way the server counted them (src/assistant/data.js). */
const norm = s => String(s || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
const initials = s => norm(s).split(" ").map(w => (w === "and" ? "" : w[0])).join("");
const textMatch = (value, wanted) => {
  if (!wanted) return true;
  if (!value) return false;
  const v = norm(value), w = norm(wanted);
  return v === w || v.includes(w) || w.includes(v) || initials(value) === norm(String(wanted).replace(/&/g, "")).replace(/ /g, "");
};
const ENTITY_NAMES = { jazzcash: "JAZZCASH", "jazz mobile": "JAZZ_MOBILE", enterprise: "ENTERPRISE", teknosys: "TEKNOSYS", jlv: "JLV", jazzsure: "JAZZSURE" };
function assistantMatch(r, f) {
  const day = String((f.dateBasis === "resignation" ? r.resignationDate : r.startedAt) || "").slice(0, 10);
  if (f.from && !(day && day >= f.from)) return false;
  if (f.to && !(day && day <= f.to)) return false;
  if (f.entity && r.entityCode !== (ENTITY_NAMES[norm(f.entity)] || String(f.entity).toUpperCase())) return false;
  if (f.department && !textMatch(r.department, f.department)) return false;
  if (f.team && !textMatch(r.team, f.team)) return false;
  if (f.grade && !textMatch(r.grade, f.grade)) return false;
  if (f.name && !textMatch(r.employeeName, f.name)) return false;
  if (f.status && (f.status === "completed") !== (r.status === "completed")) return false;
  if (f.language && r.language !== f.language) return false;
  if ((f.regrettable === true || f.regrettable === false) && r.regrettable !== f.regrettable) return false;
  if (f.driver && r.primaryDriver !== f.driver) return false;
  return true;
}
const describe = f =>
  [f.department, f.team, f.entity, f.grade, f.from && f.to ? `${f.from} to ${f.to}` : f.from ? `from ${f.from}` : f.to ? `until ${f.to}` : null, f.regrettable === true ? "regrettable" : f.regrettable === false ? "not regrettable" : null, f.driver, f.status, f.name]
    .filter(Boolean)
    .join(" · ");

export default function AdminInterviewList({ rows, error, search, onSearch, filter, onFilter, onOpen, assistantFilter, onClearAssistant }) {
  const base = useMemo(() => (rows || []).filter(x => !assistantFilter || assistantMatch(x, assistantFilter)), [rows, assistantFilter]);
  const active = FILTERS.find(f => f.id === (filter || null)) || FILTERS[0];
  const shown = useMemo(() => base.filter(active.test).filter(x => matchesSearch(x, search)), [base, active, search]);

  if (error) return <div className="pos" style={{ padding: 32 }}>Couldn&apos;t load the exits: {error}</div>;
  if (!rows) return <div className="pos muted" style={{ padding: 32 }}>Loading exits…</div>;

  return (
    <div className="pos" style={{ maxWidth: 1160, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 16, paddingTop: 8 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <h1>Exits</h1>
          <div className="muted">
            {shown.length} of {rows.length} exit interviews · open one to see the record
          </div>
        </div>
        <label className="search">
          <Search size={16} className="muted" />
          <input type="text" value={search} onChange={e => onSearch(e.target.value)} placeholder="Search name, department, reason…" aria-label="Search exits" />
          {search && (
            <button type="button" className="link muted" onClick={() => onSearch("")} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </label>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        <div className="seg" role="group" aria-label="Show">
          {FILTERS.map(f => (
            <button key={f.label} type="button" aria-pressed={active.id === f.id} title={f.title} onClick={() => onFilter(f.id)}>
              {f.label} <span className="count">{base.filter(f.test).length}</span>
            </button>
          ))}
        </div>
        {assistantFilter && (
          <span className="tag" style={{ background: "#fdf2f8", borderColor: "#fbcfe8", color: "#831843", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 8, height: 8, borderRadius: 99, background: "#C2185B" }} aria-hidden="true" />
            Filtered by Jazzmin: {describe(assistantFilter) || "custom"}
            <button type="button" className="link" onClick={onClearAssistant} aria-label="Clear Jazzmin's filter" style={{ color: "#831843" }}>
              ✕
            </button>
          </span>
        )}
      </div>

      <div>
        {shown.length === 0 ? (
          <div className="muted hair" style={{ padding: "24px 0" }}>
            {search ? `No exits match "${search}".` : "No exits in this view."}
          </div>
        ) : (
          shown.map(r => {
            const st = statusMeta(r.status);
            const analysing = r.status === "completed" && ["pending", "running"].includes(r.codingStatus);
            return (
              <button key={r.id} type="button" className="xrow" onClick={() => onOpen(r.id)} aria-label={`Open the record of ${r.employeeName || "this leaver"}`}>
                <span style={{ minWidth: 0 }}>
                  <span className="name">{r.employeeName || "Anonymous"}</span>
                  {r.language && r.language !== "en" && (
                    <span className="meta" style={{ marginLeft: 8 }}>
                      {r.languageName}
                    </span>
                  )}
                  <span className="meta" style={{ display: "block" }}>
                    {[r.department, r.grade, r.entityName].filter(Boolean).join(" · ") || (r.employeeTenure ? `${r.employeeTenure} years · no HR record` : "no HR record")}
                  </span>
                  <span className="meta" style={{ display: "block" }}>
                    {fmtWhen(r.completedAt || r.startedAt)}
                  </span>
                </span>
                <span className="headline" style={{ color: r.headline ? undefined : "#6B7280" }}>
                  {r.headline || (r.status === "completed" ? (analysing ? "Jazzmin is still reading this interview…" : r.biggestFactor || "Not analysed yet.") : "The interview didn't finish.")}
                </span>
                <span style={{ fontSize: 14, fontWeight: 500 }}>{r.primaryDriverLabel || "—"}</span>
                <span className="tags">
                  {r.regrettable === true && <span className="tag reg">Regrettable</span>}
                  {r.isFlagged && <span className="tag alert">Routed to ER</span>}
                  {r.status !== "completed" && <span className="tag">{st.label}</span>}
                  {analysing && <span className="tag">Analysing</span>}
                  {r.reviewed && <span className="tag ok">Reviewed</span>}
                </span>
                <ChevronRight size={16} className="chev" />
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
