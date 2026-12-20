import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { api } from "../../api.js";
import { Card, CardHeader, Empty, ErrorState, Label, LoadingState, Pill, gridVariants } from "./ui.jsx";
import { fmtWhen } from "./derive.js";

const STATUS_TONE = { open: "rose", acknowledged: "amber", closed: "zinc" };
const typeLabel = t => (t === "unclassified" ? "Disclosure" : String(t || "").replace(/_/g, " ").replace(/^\w/, c => c.toUpperCase()));

/* Employee Relations' view: disclosures made during exit interviews. They never
   appear in the HR record; HR only sees that something was routed here. */
export default function AdminIncidents({ token }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null);

  function load() {
    api
      .adminIncidents(token)
      .then(d => setRows(d.incidents))
      .catch(e => setError(e.message || "Couldn't load disclosures."));
  }
  useEffect(load, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (openId) return <IncidentDetail token={token} id={openId} onBack={() => (setOpenId(null), load())} />;
  if (error) return <ErrorState title="Couldn't load disclosures" message={error} />;
  if (!rows) return <LoadingState label="Loading disclosures…" />;

  return (
    <motion.div variants={gridVariants} initial="hidden" animate="show">
      <Card lift={false}>
        <CardHeader
          eyebrow="Restricted · not part of the exit record"
          title={`${rows.filter(r => r.status !== "closed").length} open disclosures`}
          subtitle="Raised during exit interviews. Kept out of the exit record and the reports; only people with disclosure access see this list."
        />
        {rows.length === 0 ? (
          <Empty>No disclosures yet.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map(r => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpenId(r.id)} className="flex w-full items-center gap-4 py-3.5 text-left transition hover:bg-white/40">
                  <span className="rounded-xl bg-rose-50 p-2 text-rose-500">
                    <ShieldAlert size={16} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-zinc-800">
                      {typeLabel(r.type)}
                      <Pill tone={STATUS_TONE[r.status] || "zinc"} dot>
                        {r.status}
                      </Pill>
                    </span>
                    <span className="block truncate text-xs text-zinc-500">
                      {r.employeeName || "Unnamed"} · interview {fmtWhen(r.interviewDate)} · {r.messageCount} message{r.messageCount === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-zinc-400">{r.emailedAt ? "ER notified" : "Not emailed"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </motion.div>
  );
}

function IncidentDetail({ token, id, onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .adminIncident(token, id)
      .then(d => {
        setData(d.incident);
        setNotes(d.incident.erNotes || "");
      })
      .catch(e => setError(e.message || "Couldn't load this disclosure."));
  }, [token, id]);

  async function save(change) {
    setSaving(true);
    try {
      const r = await api.adminUpdateIncident(token, id, change);
      setData(d => ({ ...d, status: r.status, erNotes: r.erNotes }));
    } catch (e) {
      setError(e.message || "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  const back = (
    <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-zinc-500 hover:text-zinc-900">
      <ArrowLeft size={15} /> All disclosures
    </button>
  );
  if (error) return <>{back}<ErrorState title="Couldn't load this disclosure" message={error} /></>;
  if (!data) return <LoadingState label="Loading…" />;

  return (
    <motion.div variants={gridVariants} initial="hidden" animate="show">
      {back}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card lift={false}>
          <Label>
            {typeLabel(data.type)} · interview {fmtWhen(data.interviewDate)}
            {data.language !== "en" ? ` · in ${data.languageName}` : ""}
          </Label>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-zinc-900">{data.employeeName || "Unnamed employee"}</h1>
          <p className="text-sm text-zinc-500">{data.employeeEmail}</p>
          <p className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{data.summary}</p>
          <div className="mt-6 grid gap-3">
            {data.messages.map(m => (
              <div key={m.id} className={`rounded-2xl px-4 py-3 text-sm ${m.role === "employee" ? "bg-white ring-1 ring-slate-200" : "bg-slate-50 text-zinc-600"}`}>
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{m.role === "employee" ? "Employee" : "Jazzmin"}</p>
                <p className="leading-relaxed text-zinc-800" dir="auto">{m.text}</p>
                {m.textEn && m.textEn !== m.text && <p className="mt-2 border-t border-slate-100 pt-2 leading-relaxed text-zinc-500">{m.textEn}</p>}
              </div>
            ))}
          </div>
        </Card>
        <Card lift={false} className="h-fit">
          <CardHeader title="Handling" subtitle={data.emailedAt ? `ER notified ${fmtWhen(data.emailedAt)}` : "Email not sent yet (check ER_EMAILS)"} />
          <div className="flex flex-wrap gap-2">
            {["open", "acknowledged", "closed"].map(s => (
              <button
                key={s}
                type="button"
                disabled={saving || data.status === s}
                onClick={() => save({ status: s })}
                className={`rounded-xl px-3.5 py-2 text-sm font-semibold capitalize transition ${
                  data.status === s ? "bg-zinc-900 text-white" : "border border-slate-200 bg-white text-zinc-700 hover:bg-slate-50"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <label className="mt-5 block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-zinc-400">ER notes</span>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              rows={6}
              className="w-full rounded-xl border border-slate-200 bg-white/70 px-3.5 py-3 text-sm text-zinc-900 outline-none focus:border-zinc-900"
            />
          </label>
          <button
            type="button"
            disabled={saving || notes === (data.erNotes || "")}
            onClick={() => save({ erNotes: notes })}
            className="mt-3 w-full rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save notes"}
          </button>
        </Card>
      </div>
    </motion.div>
  );
}
