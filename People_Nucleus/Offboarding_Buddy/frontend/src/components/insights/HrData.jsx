import React, { useEffect, useRef, useState } from "react";
import { api } from "../../api.js";

/* HR data: the context the interview never asks (grade, ratings, promotions, manager,
   pay moves, who left and whether it was regrettable, pay review dates). Upload the
   Excel template, see every problem before anything is saved, commit, roll back.
   Later Nucleus fills the same tables directly. */

const STATUS = { preview: "Preview", committed: "Committed", rolled_back: "Rolled back", discarded: "Discarded" };

export default function HrData({ token }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState("");
  const [batch, setBatch] = useState(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const fileRef = useRef(null);

  const load = () => api.hrStatus(token).then(x => (setS(x), setError(""))).catch(e => setError(e.message));
  useEffect(() => {
    load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (label, fn) => {
    setBusy(label);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusy("");
    }
  };

  if (error) return <div className="pos" style={{ padding: 32 }}>{error}</div>;
  if (!s) return <div className="pos muted" style={{ padding: 32 }}>Loading…</div>;

  const errors = batch ? batch.problems.filter(p => p.level === "error") : [];
  const warnings = batch ? batch.problems.filter(p => p.level === "warning") : [];
  return (
    <div className="pos" style={{ maxWidth: 1120, margin: "0 auto" }}>
      <div style={{ padding: "36px 0 28px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="eyebrow">HR data · Excel upload now, Nucleus later</div>
        <h1 style={{ maxWidth: 860 }}>
          {s.employees ? `${s.employees} people, ${s.leavers} leavers and ${s.events} HR events on file. ${s.matched} interview${s.matched === 1 ? " is" : "s are"} matched to their HR record.` : "No HR data yet. Upload it to add grade, ratings, promotions and regrettable to every exit."}
        </h1>
        {s.unmatched > 0 && <div className="muted">{s.unmatched} finished interview{s.unmatched === 1 ? " has" : "s have"} no HR record yet; they match automatically by work email when one is uploaded.</div>}
      </div>

      <div className="hair" style={{ padding: "28px 0", display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
        <button
          type="button"
          className="btn"
          onClick={() =>
            run("template", async () => {
              const blob = await api.hrTemplate(token);
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "Jazzmin_HR_upload_template.xlsx";
              a.click();
              URL.revokeObjectURL(url);
            })
          }
        >
          Download the template
        </button>
        {s.canUpload ? (
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx"
              style={{ display: "none" }}
              onChange={e => {
                const f = e.target.files && e.target.files[0];
                e.target.value = "";
                if (f) run("upload", async () => setBatch((await api.hrUpload(token, f)).batch));
              }}
            />
            <button type="button" className="btn primary" disabled={Boolean(busy)} onClick={() => fileRef.current.click()}>
              {busy === "upload" ? "Checking the file…" : "Upload a filled-in file"}
            </button>
          </>
        ) : (
          <span className="muted">Group P&amp;O uploads HR data.</span>
        )}
        {notice && <span className="muted" role="status">{notice}</span>}
      </div>

      {batch && (
        <div className="answer" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="eyebrow">Preview · {batch.fileName} · nothing is saved yet</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 20 }}>
            {[
              [batch.summary.employees.new, "new people"],
              [batch.summary.employees.changed, "people updated"],
              [batch.summary.leavers, "leavers"],
              [batch.summary.events, "HR events"],
              [batch.summary.cycles, "pay cycles"],
              [batch.summary.interviewsToMatch, "interviews will match"]
            ].map(([n, l]) => (
              <div key={l}>
                <div className="num" style={{ fontSize: 30 }}>
                  {n}
                </div>
                <div className="muted">{l}</div>
              </div>
            ))}
          </div>
          {errors.length > 0 && (
            <div>
              <div style={{ fontWeight: 600, color: "#7F1D1D" }}>
                {errors.length} problem{errors.length === 1 ? "" : "s"} to fix before this can be saved
              </div>
              <table className="pos-table" style={{ marginTop: 8 }}>
                <thead>
                  <tr>
                    <th>Sheet</th>
                    <th className="r">Row</th>
                    <th>Column</th>
                    <th>Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {errors.slice(0, 50).map((p, i) => (
                    <tr key={i}>
                      <td>{p.sheet}</td>
                      <td className="r">{p.row}</td>
                      <td>{p.column}</td>
                      <td>{p.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {errors.length > 50 && <div className="muted">…and {errors.length - 50} more.</div>}
            </div>
          )}
          {warnings.length > 0 && (
            <details>
              <summary>{warnings.length} warning{warnings.length === 1 ? "" : "s"} (it can still be saved)</summary>
              <div className="muted" style={{ fontSize: 14 }}>
                {warnings.slice(0, 50).map((p, i) => (
                  <div key={i}>
                    {p.sheet} row {p.row}, {p.column}: {p.message}
                  </div>
                ))}
              </div>
            </details>
          )}
          <div style={{ display: "flex", gap: 10 }}>
            <button
              type="button"
              className="btn primary"
              disabled={errors.length > 0 || Boolean(busy)}
              onClick={() =>
                run("commit", async () => {
                  const out = await api.hrCommit(token, batch.id);
                  setBatch(null);
                  setNotice(`Saved. ${out.matched} interview${out.matched === 1 ? "" : "s"} matched; their records are being refreshed.`);
                  await load();
                })
              }
            >
              {busy === "commit" ? "Saving…" : "Save this upload"}
            </button>
            <button type="button" className="btn" onClick={() => run("discard", async () => (await api.hrDiscard(token, batch.id), setBatch(null), load()))}>
              Discard
            </button>
          </div>
        </div>
      )}

      <div className="hair" style={{ padding: "28px 0", display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="eyebrow">Pay review and bonus dates</div>
        {s.cycles.length ? (
          s.cycles.map(c => (
            <div key={c.id}>
              <b>{c.name}</b> <span className="muted">· {c.kind.replace("_", " ")} · {new Date(c.date).toLocaleDateString()} · {c.entityCode || "all of JazzWorld"}</span>
            </div>
          ))
        ) : (
          <div className="muted">None yet. Add them on the template's Pay cycles sheet; the report times exits against the ASR outcome.</div>
        )}
      </div>

      <div className="hair" style={{ padding: "28px 0" }}>
        <div className="eyebrow" style={{ marginBottom: 10 }}>
          Uploads
        </div>
        {s.batches.length ? (
          <table className="pos-table">
            <thead>
              <tr>
                <th>File</th>
                <th>By</th>
                <th>When</th>
                <th>Status</th>
                <th className="r">People</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.batches.map((b, i) => (
                <tr key={b.id}>
                  <td>{b.fileName}</td>
                  <td>{b.uploadedBy}</td>
                  <td>{new Date(b.createdAt).toLocaleString()}</td>
                  <td>{STATUS[b.status]}</td>
                  <td className="r">{b.summary && b.summary.employees ? b.summary.employees.total : "—"}</td>
                  <td className="r">
                    {s.canUpload && b.status === "committed" && s.batches.filter(x => x.status === "committed")[0].id === b.id && (
                      <button
                        type="button"
                        className="btn small"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          if (!window.confirm("Roll back this upload? Everything it added or changed is put back as it was.")) return;
                          run("rollback", async () => (await api.hrRollback(token, b.id), setNotice("Rolled back."), load()));
                        }}
                      >
                        Roll back
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="muted">No uploads yet.</div>
        )}
      </div>
    </div>
  );
}
