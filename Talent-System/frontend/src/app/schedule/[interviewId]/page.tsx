"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";
import { API_BASE } from "@/lib/api";
import { CareersShell, container, display, Btn } from "@/components/careers/shell";

type Slot = { start: string; end: string; day: string; time: string };
type Info = {
  interview_id: string; status: string; role_title: string; candidate_name: string;
  interviewer_name: string; interviewers?: string[]; minutes: number;
  scheduled_at?: string; join_url?: string; slots: Slot[];
};

const pktWhen = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("en-GB", {
    timeZone: "Asia/Karachi", weekday: "long", day: "2-digit", month: "long",
    year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true,
  }) + " (PKT)" : "";

export default function SchedulePage() {
  const { interviewId } = useParams<{ interviewId: string }>();
  const sp = useSearchParams();
  const token = sp.get("t") || sp.get("token") || "";

  const [info, setInfo] = React.useState<Info | null>(null);
  const [err, setErr] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [picked, setPicked] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<any>(null);
  const [rescheduling, setRescheduling] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const r = await fetch(`${API_BASE}/interviews/scheduling/${interviewId}?token=${encodeURIComponent(token)}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.detail || "This scheduling link is no longer valid.");
      setInfo(d);
    } catch (e: any) { setErr(String(e.message || e)); }
    finally { setLoading(false); }
  }, [interviewId, token]);

  React.useEffect(() => {
    if (!token) { setErr("This scheduling link is missing its access token."); setLoading(false); return; }
    load();
  }, [token, load]);

  const confirm = async () => {
    if (!picked) return;
    setBusy(true); setErr("");
    const action = rescheduling || info?.status === "SCHEDULED" ? "reschedule" : "book";
    try {
      const r = await fetch(`${API_BASE}/interviews/scheduling/${interviewId}/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, start_time: picked }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.detail || "Could not confirm that slot — please pick another.");
      setResult(d);
    } catch (e: any) { setErr(String(e.message || e)); }
    finally { setBusy(false); }
  };

  const byDay = React.useMemo(() => {
    const m: Record<string, Slot[]> = {};
    for (const s of info?.slots || []) (m[s.day] = m[s.day] || []).push(s);
    return Object.entries(m);
  }, [info]);

  const Card = ({ children }: { children: React.ReactNode }) => (
    <section className="mt-6 rounded-2xl border border-[#ece7ea] bg-white p-6 shadow-sm">{children}</section>
  );
  const panelLabel = (info?.interviewers?.length || 0) > 1 ? "Interviewers" : "Interviewer";

  return (
    <CareersShell>
      <div className={`${container} max-w-2xl py-10`}>
        <h1 className={`${display} text-3xl font-extrabold tracking-tight`}>Interview scheduling</h1>

        {loading && <p className="mt-6 text-sm text-[#9a909a]">Loading your interview…</p>}

        {!loading && err && !info && (
          <Card>
            <p className="text-sm text-rose-700">{err}</p>
            <p className="mt-2 text-sm text-[#9a909a]">If you reached this from an email, please open the most recent link, or contact the recruiter.</p>
          </Card>
        )}

        {/* Confirmation after booking / rescheduling */}
        {result && info && (
          <Card>
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-xl text-emerald-600">✓</span>
              <h2 className={`${display} text-xl font-bold`}>Interview {result.when_label ? "confirmed" : "updated"}</h2>
            </div>
            <div className="mt-4 rounded-xl border border-[#ece7ea] bg-[#fbf7f9]/50 p-4 text-sm">
              <Row k="Role" v={info.role_title} />
              <Row k={panelLabel} v={info.interviewer_name} />
              <Row k="When" v={result.when_label || pktWhen(result.scheduled_at)} />
              <Row k="Duration" v={`${result.minutes || info.minutes} minutes · Microsoft Teams`} />
            </div>
            {result.join_url && (
              <a href={result.join_url} target="_blank" rel="noreferrer"
                className="mt-4 inline-block rounded-xl bg-[#5059C9] px-5 py-2.5 text-sm font-semibold text-white">
                Join the Teams meeting
              </a>
            )}
            <p className="mt-4 text-sm text-[#9a909a]">A confirmation email is on its way. You can return to this link anytime to reschedule.</p>
            <button onClick={() => { setResult(null); setRescheduling(true); setPicked(""); load(); }}
              className="mt-3 text-sm font-medium text-[#b91372] hover:underline">Reschedule instead</button>
          </Card>
        )}

        {/* Already scheduled — show current booking + reschedule */}
        {!result && info && info.status === "SCHEDULED" && !rescheduling && (
          <Card>
            <h2 className={`${display} text-xl font-bold`}>Your interview is scheduled</h2>
            <div className="mt-4 rounded-xl border border-[#ece7ea] bg-[#fbf7f9]/50 p-4 text-sm">
              <Row k="Role" v={info.role_title} />
              <Row k={panelLabel} v={info.interviewer_name} />
              <Row k="When" v={pktWhen(info.scheduled_at)} />
              <Row k="Duration" v={`${info.minutes} minutes · Microsoft Teams`} />
            </div>
            {info.join_url && (
              <a href={info.join_url} target="_blank" rel="noreferrer"
                className="mt-4 inline-block rounded-xl bg-[#5059C9] px-5 py-2.5 text-sm font-semibold text-white">
                Join the Teams meeting
              </a>
            )}
            <div className="mt-4">
              <Btn variant="outline" onClick={() => { setRescheduling(true); setPicked(""); }}>Reschedule</Btn>
            </div>
          </Card>
        )}

        {/* Slot picker */}
        {!result && info && (info.status !== "SCHEDULED" || rescheduling) && (
          <>
            <p className="mt-3 text-sm text-[#6b6169]">
              {rescheduling ? "Pick a new time" : "Choose a time"} for your <b>{info.role_title}</b> interview with{" "}
              <b>{info.interviewer_name}</b> · {info.minutes} min · Microsoft Teams.
            </p>
            {err && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}

            {byDay.length === 0 ? (
              <Card><p className="text-sm text-[#9a909a]">No slots are available right now. Please check back shortly or contact the recruiter.</p></Card>
            ) : (
              <div className="mt-5 space-y-5">
                {byDay.map(([day, slots]) => (
                  <div key={day} className="rounded-2xl border border-[#ece7ea] bg-white p-5 shadow-sm">
                    <p className="text-sm font-semibold text-[#1a1418]">{day}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {slots.map((s) => {
                        const on = picked === s.start;
                        return (
                          <button key={s.start} onClick={() => setPicked(s.start)}
                            className={`rounded-xl border px-3.5 py-2 text-sm font-medium transition ${
                              on ? "border-[#b91372] bg-[#b91372] text-white"
                                 : "border-[#ded6dc] bg-white text-[#3a333a] hover:border-[#b91372] hover:text-[#b91372]"}`}>
                            {s.time}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-6 flex items-center gap-3">
              <Btn onClick={confirm} disabled={!picked || busy} className="sm:px-8">
                {busy ? "Confirming…" : rescheduling || info.status === "SCHEDULED" ? "Confirm new time" : "Confirm interview"}
              </Btn>
              {rescheduling && <button onClick={() => { setRescheduling(false); setPicked(""); }} className="text-sm font-medium text-[#9a909a] hover:text-[#1a1418]">Cancel</button>}
            </div>
          </>
        )}
      </div>
    </CareersShell>
  );
}

function Row({ k, v }: { k: string; v?: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-[#efe9ec] py-1.5 last:border-0">
      <span className="text-[#9a909a]">{k}</span>
      <span className="text-right font-medium text-[#1a1418]">{v || "—"}</span>
    </div>
  );
}
