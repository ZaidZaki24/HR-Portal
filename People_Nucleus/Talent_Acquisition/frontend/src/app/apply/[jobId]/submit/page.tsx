"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { careersApi, careersToken } from "@/lib/api";
import { CareersShell, container, display, CField, Btn } from "@/components/careers/shell";

export default function ApplicationFormPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const router = useRouter();
  const [job, setJob] = React.useState<any>(null);
  const [account, setAccount] = React.useState<any>(null);
  const [f, setF] = React.useState<Record<string, any>>({});
  const [resume, setResume] = React.useState<{ key: string; name: string } | null>(null);
  const [uploading, setUploading] = React.useState(false);
  const [parsing, setParsing] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<null | { dup: boolean }>(null);
  const set = (k: string) => (e: any) => setF((s) => ({ ...s, [k]: e.target.value }));

  // Jazz declarations collected on every application.
  const [exJazz, setExJazz] = React.useState(false);
  const [hasRelatives, setHasRelatives] = React.useState(false);
  const [consent, setConsent] = React.useState(false);
  const [relatives, setRelatives] = React.useState<{ name: string; relationship: string; designation: string }[]>(
    [{ name: "", relationship: "", designation: "" }],
  );
  const setRel = (i: number, k: string) => (e: any) =>
    setRelatives((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
  const addRel = () => setRelatives((rs) => [...rs, { name: "", relationship: "", designation: "" }]);
  const removeRel = (i: number) => setRelatives((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : rs));

  React.useEffect(() => {
    if (!careersToken.get()) {
      router.replace(`/careers/login?next=${encodeURIComponent(`/apply/${jobId}/submit`)}`);
      return;
    }
    careersApi.job(jobId).then(setJob).catch(() => setErr("This role is no longer available."));
    careersApi.me().then((a) => {
      setAccount(a);
      setF({
        phone: a.phone || "", location: a.location || "",
        current_title: a.current_title || "", current_company: a.current_company || "",
        total_experience_years: a.total_experience_years || "",
        skills: Array.isArray(a.skills) ? a.skills.join(", ") : (a.skills || ""),
        summary: a.summary || "", linkedin: a.linkedin || "",
      });
      if (a.resume_key) setResume({ key: a.resume_key, name: "Saved résumé" });
    }).catch(() => { careersToken.clear(); router.replace("/careers/login"); });
  }, [jobId, router]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setErr("Résumé must be under 10 MB."); return; }
    setErr(""); setUploading(true);
    try {
      const { upload_url, key } = await careersApi.resumeUrl({
        filename: file.name, content_type: file.type || "application/pdf",
      });
      const put = await fetch(upload_url, {
        method: "PUT", headers: { "Content-Type": file.type || "application/pdf" }, body: file,
      });
      if (!put.ok) throw new Error("Upload failed");
      setResume({ key, name: file.name });
      // Read the résumé and pre-fill what we can; the candidate completes the rest.
      setParsing(true);
      try {
        const res: any = await careersApi.parseResume({ key });
        const got = (res && res.fields) || {};
        if (Object.keys(got).length) {
          setF((s) => {
            const next = { ...s };
            for (const [k, v] of Object.entries(got)) {
              // Only fill fields the candidate hasn't already typed.
              if (v !== "" && v != null && !String(next[k] ?? "").trim()) next[k] = v as any;
            }
            return next;
          });
        }
      } catch { /* parsing is best-effort; the form still works without it */ }
      finally { setParsing(false); }
    } catch { setErr("Couldn't upload résumé — you can still submit without it."); }
    finally { setUploading(false); }
  };

  const submit = async () => {
    setErr("");
    const cnic = String(f.cnic || "").replace(/\D/g, "");
    if (cnic.length !== 13) { setErr("Please enter a valid 13-digit CNIC."); return; }
    const rels = relatives.filter((r) => r.name.trim() || r.relationship.trim());
    if (hasRelatives && rels.length === 0) {
      setErr("Please specify at least one relative and your relationship to them."); return;
    }
    if (!consent) { setErr("Please accept the data-processing consent to submit your application."); return; }
    setBusy(true);
    let src = "";
    try { src = sessionStorage.getItem("nx_apply_src") || ""; } catch {}
    try {
      const r = await careersApi.apply({
        job_id: jobId, ...f,
        cnic,
        total_experience_years: Number(f.total_experience_years || 0),
        resume_key: resume?.key || "",
        previously_employed_by_jazz: exJazz,
        jazz_relatives: { has_relatives: hasRelatives, relatives: hasRelatives ? rels : [] },
        consent: true,
        ...(src ? { source: src } : {}),
      });
      try { if (src) sessionStorage.removeItem("nx_apply_src"); } catch {}
      setDone({ dup: !!r.already_applied });
    } catch (e: any) { setErr(String(e.message || e).replace(/^\d+:\s*/, "")); }
    finally { setBusy(false); }
  };

  if (done) {
    return (
      <CareersShell>
        <div className={`${container} py-24`}>
          <div className="mx-auto max-w-md text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-600">✓</div>
            <h1 className={`${display} mt-5 text-2xl font-bold tracking-tight`}>
              {done.dup ? "You've already applied" : "Application received"}
            </h1>
            <p className="mt-2 text-[#6b6169]">
              {done.dup ? "You already applied to this role — track its status in your applications."
                : `Thanks for applying${job ? ` for ${job.title}` : ""}. Our team reviews every application and you'll hear from us here.`}
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Btn onClick={() => router.push("/careers/applications")}>View my applications</Btn>
              <Btn variant="outline" onClick={() => router.push("/careers")}>Browse more roles</Btn>
            </div>
          </div>
        </div>
      </CareersShell>
    );
  }

  return (
    <CareersShell>
      <div className={`${container} max-w-2xl py-10`}>
        <Link href={`/apply/${jobId}`} className="text-sm font-medium text-[#9a909a] transition hover:text-[#1a1418]">← Back to job</Link>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className={`${display} text-3xl font-extrabold tracking-tight`}>Apply{job ? ` for ${job.title}` : ""}</h1>
          {account && (
            <p className="inline-flex items-center gap-2 text-sm text-[#6b6169]">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#fbe9f3] text-xs font-semibold text-[#b91372]">
                {(account.name || "?").slice(0, 1).toUpperCase()}
              </span>
              Applying as {account.name} · {account.email}
            </p>
          )}
        </div>

        {/* Résumé — the primary input */}
        <section className="mt-7 rounded-2xl border border-[#ece7ea] bg-white p-6 shadow-sm">
          <h2 className={`${display} text-base font-semibold`}>Your résumé</h2>
          <div className="mt-4">
            {resume ? (
              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm">
                <span className="flex items-center gap-2 font-medium text-emerald-700"><span>✓</span> {resume.name}</span>
                <button onClick={() => setResume(null)} className="font-medium text-[#6b6169] hover:text-[#1a1418]">Replace</button>
              </div>
            ) : (
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#ded6dc] px-4 py-8 text-center transition hover:border-[#b91372] hover:bg-[#fbe9f3]/30">
                <span className="text-2xl">📄</span>
                <span className="mt-2 text-sm font-medium text-[#1a1418]">{uploading ? "Uploading…" : "Click to upload your résumé"}</span>
                <span className="mt-0.5 text-xs text-[#9a909a]">PDF · DOC · DOCX</span>
                <input type="file" accept=".pdf,.doc,.docx" className="hidden" onChange={onFile} disabled={uploading} />
              </label>
            )}
          </div>
        </section>

        {parsing && (
          <p className="mt-3 flex items-center gap-2 text-sm text-[#6b6169]">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#d9b9cc] border-t-[#b91372]" />
            Reading your résumé and filling in what we can…
          </p>
        )}
        {/* Details */}
        <section className="mt-5 rounded-2xl border border-[#ece7ea] bg-white p-6 shadow-sm">
          <h2 className={`${display} text-base font-semibold`}>Your details</h2>
          <div className="mt-5 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <CField label="Contact number *" value={f.phone} onChange={set("phone")} placeholder="03XX XXXXXXX" />
              <CField label="CNIC *" value={f.cnic} onChange={set("cnic")} placeholder="3520212345671" hint="13 digits, no dashes" />
              <CField label="Years of experience" type="number" value={f.total_experience_years} onChange={set("total_experience_years")} />
              <CField label="Current title" value={f.current_title} onChange={set("current_title")} />
              <CField label="Current company" value={f.current_company} onChange={set("current_company")} />
            </div>
            <CField label="Key skills" value={f.skills} onChange={set("skills")} placeholder="Python, PyTorch, SQL" hint="Comma-separated" />
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-[#3a333a]">Short summary</span>
              <textarea rows={4} value={f.summary || ""} onChange={set("summary")}
                className="w-full rounded-xl border border-[#ded6dc] bg-white px-3.5 py-2.5 text-sm outline-none transition
                           placeholder:text-[#b3a9b1] focus:border-[#b91372] focus:ring-4 focus:ring-[#b91372]/12" />
            </label>
            <CField label="LinkedIn URL" value={f.linkedin} onChange={set("linkedin")} placeholder="linkedin.com/in/…" />
          </div>
        </section>

        {/* Declarations — required by JazzWorld hiring policy */}
        <section className="mt-5 rounded-2xl border border-[#ece7ea] bg-white p-6 shadow-sm">
          <h2 className={`${display} text-base font-semibold`}>Declarations</h2>
          <div className="mt-5 space-y-4">
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#ece7ea] bg-[#fbf7f9]/40 px-4 py-3">
              <input type="checkbox" checked={exJazz} onChange={(e) => setExJazz(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#b91372]" />
              <span className="text-sm text-[#3a333a]">I have previously been employed by Jazz / JazzWorld (ex-employee).</span>
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#ece7ea] bg-[#fbf7f9]/40 px-4 py-3">
              <input type="checkbox" checked={hasRelatives} onChange={(e) => setHasRelatives(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#b91372]" />
              <span className="text-sm text-[#3a333a]">
                <b>Conflict of interest:</b> I have blood relations / relatives who currently work, or have previously worked, at Jazz / JazzWorld.
              </span>
            </label>

            {hasRelatives && (
              <div className="space-y-3 rounded-xl border border-[#ded6dc] bg-white p-4">
                <p className="text-sm font-medium text-[#3a333a]">Please specify your relation(s):</p>
                {relatives.map((r, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-3">
                    <input value={r.name} onChange={setRel(i, "name")} placeholder="Relative's name"
                      className="rounded-xl border border-[#ded6dc] bg-white px-3 py-2 text-sm outline-none focus:border-[#b91372] focus:ring-4 focus:ring-[#b91372]/12" />
                    <input value={r.relationship} onChange={setRel(i, "relationship")} placeholder="Relationship (e.g. brother)"
                      className="rounded-xl border border-[#ded6dc] bg-white px-3 py-2 text-sm outline-none focus:border-[#b91372] focus:ring-4 focus:ring-[#b91372]/12" />
                    <div className="flex gap-2">
                      <input value={r.designation} onChange={setRel(i, "designation")} placeholder="Their role/dept (optional)"
                        className="min-w-0 flex-1 rounded-xl border border-[#ded6dc] bg-white px-3 py-2 text-sm outline-none focus:border-[#b91372] focus:ring-4 focus:ring-[#b91372]/12" />
                      {relatives.length > 1 && (
                        <button type="button" onClick={() => removeRel(i)}
                          className="shrink-0 rounded-lg px-2 text-sm font-medium text-[#9a909a] hover:text-rose-600" aria-label="Remove">✕</button>
                      )}
                    </div>
                  </div>
                ))}
                <button type="button" onClick={addRel} className="text-sm font-medium text-[#b91372] hover:underline">+ Add another relative</button>
              </div>
            )}
          </div>
        </section>

        {/* ISG Cybersecurity: explicit consent for CV, CNIC and interview video + AI-assisted processing */}
        <section className="mt-6 rounded-xl border border-[#ece7ea] bg-[#fbf7f9]/60 p-4">
          <label className="flex items-start gap-3 text-sm leading-relaxed text-[#413a41]">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)}
              className="mt-1 h-4 w-4 shrink-0 accent-[#b91372]" />
            <span>
              I consent to JazzWorld collecting and processing my <b>CV/résumé</b>, <b>CNIC</b>, and my
              <b> interview video recording</b> for recruitment and assessment purposes, including
              <b> automated / AI-assisted evaluation</b> of my CV and interview. My CNIC image is used only for
              identity verification by the Talent team and is <b>not processed by any AI system</b>. I understand
              my data is handled per JazzWorld&apos;s privacy policy and I can withdraw consent by contacting the
              Talent team. <span className="text-[#b91372]">*</span>
            </span>
          </label>
        </section>

        {err && <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}

        <div className="mt-6 flex items-center gap-3">
          <Btn onClick={submit} disabled={busy || uploading || !consent} className="flex-1 sm:flex-none sm:px-8">
            {busy ? "Submitting…" : "Submit application"}
          </Btn>
        </div>
      </div>
    </CareersShell>
  );
}
