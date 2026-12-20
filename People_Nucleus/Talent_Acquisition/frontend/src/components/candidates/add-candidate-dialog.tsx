"use client";
/**
 * Add a person to the interview system by hand.
 *
 * Recruiters meet candidates outside the careers site — a referral, a CV over
 * email, someone sourced on LinkedIn — and there was no way to get them into an
 * AI interview without them applying first.
 *
 * The CV-ish fields (headline, summary, skills, experience) are not decoration:
 * the question generator reads them. Filled in, the candidate gets questions
 * built from their own background; left empty, they get generic ones. The form
 * says so rather than letting a recruiter discover it afterwards.
 */
import * as React from "react";
import { UserPlus, X, Check, Copy, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type Job = { job_id: string; title: string };

export function AddCandidateDialog({
  jobs, defaultJobId, onCreated,
}: {
  jobs: Job[];
  defaultJobId?: string;
  onCreated?: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<any>(null);
  const [f, setF] = React.useState<Record<string, any>>({
    job_id: defaultJobId || "", send_invite: true, source: "Added by recruiter",
  });

  const set = (k: string, v: any) => setF((s) => ({ ...s, [k]: v }));
  const reset = () => {
    setF({ job_id: defaultJobId || "", send_invite: true, source: "Added by recruiter" });
    setResult(null);
  };

  async function submit() {
    if (!f.name?.trim()) return toast.error("Name is required");
    if (!f.email?.trim()) return toast.error("Email is required — the invite is sent to it");
    if (!f.job_id) return toast.error("Pick the role");
    setBusy(true);
    try {
      const r: any = await api("/candidates", { method: "POST", body: f });
      setResult(r);
      toast.success(
        r.candidate?.existing
          ? "Candidate already existed — details updated"
          : "Candidate added",
      );
      onCreated?.();
    } catch (e: any) {
      toast.error(String(e.message || e).slice(0, 160));
    } finally {
      setBusy(false);
    }
  }

  const link = result?.invite_link
    ? `${window.location.origin}${result.invite_link}` : "";

  return (
    <>
      <Button size="sm" className="h-9" onClick={() => setOpen(true)}>
        <UserPlus className="h-3.5 w-3.5" /> Add candidate
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 backdrop-blur-sm">
          <div className="mt-8 w-full max-w-2xl rounded-lg border border-border bg-card shadow-lg">
            <div className="flex items-center justify-between border-b px-5 py-3">
              <h2>{result ? "Candidate added" : "Add candidate"}</h2>
              <button onClick={() => { setOpen(false); reset(); }}
                      className="text-muted-foreground hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>

            {result ? (
              <div className="space-y-4 p-5">
                <div className="flex items-start gap-3 rounded-md bg-success/10 p-3">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  <div className="text-sm">
                    <p className="font-medium">{result.candidate?.name} is in the system</p>
                    <p className="text-muted-foreground">
                      {result.invite_emailed === true && "Interview invite emailed."}
                      {result.invite_emailed === false &&
                        "The invite email could not be sent — share the link below instead."}
                      {result.invite_emailed === undefined && "No invite was sent."}
                    </p>
                  </div>
                </div>

                {link && (
                  <div>
                    <p className="mb-1 text-xs font-medium text-muted-foreground">
                      Interview link
                    </p>
                    <div className="flex gap-2">
                      <input readOnly value={link}
                             className="h-9 flex-1 rounded-md border border-input bg-muted px-2.5 font-mono text-xs" />
                      <Button variant="outline" size="sm" className="h-9"
                              onClick={() => {
                                navigator.clipboard.writeText(link);
                                toast.success("Link copied");
                              }}>
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  <Button variant="outline" className="h-9 flex-1" onClick={reset}>
                    Add another
                  </Button>
                  <Button className="h-9 flex-1"
                          onClick={() => { setOpen(false); reset(); }}>Done</Button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid gap-3 p-5 sm:grid-cols-2">
                  <Field label="Full name" required>
                    <input className={inp} value={f.name || ""}
                           onChange={(e) => set("name", e.target.value)}
                           placeholder="e.g. Ayesha Khan" />
                  </Field>
                  <Field label="Email" required hint="the invite goes here">
                    <input className={inp} type="email" value={f.email || ""}
                           onChange={(e) => set("email", e.target.value)}
                           placeholder="name@example.com" />
                  </Field>
                  <Field label="Role" required>
                    <select className={inp} value={f.job_id}
                            onChange={(e) => set("job_id", e.target.value)}>
                      <option value="">Select a role…</option>
                      {jobs.map((j) => (
                        <option key={j.job_id} value={j.job_id}>{j.title}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Phone">
                    <input className={inp} value={f.phone || ""}
                           onChange={(e) => set("phone", e.target.value)}
                           placeholder="03xx xxxxxxx" />
                  </Field>
                  <Field label="CNIC">
                    <input className={inp} value={f.cnic || ""}
                           onChange={(e) => set("cnic", e.target.value)} />
                  </Field>
                  <Field label="Location">
                    <input className={inp} value={f.location || ""}
                           onChange={(e) => set("location", e.target.value)}
                           placeholder="Lahore" />
                  </Field>
                  <Field label="Current title">
                    <input className={inp} value={f.headline || ""}
                           onChange={(e) => set("headline", e.target.value)}
                           placeholder="Backend Engineer at …" />
                  </Field>
                  <Field label="Current company">
                    <input className={inp} value={f.current_company || ""}
                           onChange={(e) => set("current_company", e.target.value)} />
                  </Field>
                  <Field label="Years of experience">
                    <input className={inp} type="number" min={0} value={f.years_experience || ""}
                           onChange={(e) => set("years_experience", e.target.value)} />
                  </Field>
                  <Field label="Where they came from">
                    <input className={inp} value={f.source || ""}
                           onChange={(e) => set("source", e.target.value)}
                           placeholder="Referral, LinkedIn…" />
                  </Field>

                  <div className="sm:col-span-2">
                    <Field label="Skills" hint="comma separated">
                      <input className={inp} value={f.skills || ""}
                             onChange={(e) => set("skills", e.target.value)}
                             placeholder="Python, AWS, PostgreSQL" />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Background"
                           hint="the interview is built from this — leave blank and the questions stay generic">
                      <textarea className={cn(inp, "h-20 py-2")} value={f.summary || ""}
                                onChange={(e) => set("summary", e.target.value)}
                                placeholder="Paste their CV summary, or a few lines about their experience." />
                    </Field>
                  </div>

                  <label className="sm:col-span-2 flex items-start gap-2 rounded-md bg-muted/60 p-3">
                    <input type="checkbox" className="mt-0.5" checked={!!f.send_invite}
                           onChange={(e) => set("send_invite", e.target.checked)} />
                    <span className="text-sm">
                      <span className="font-medium">Send the interview invite now</span>
                      <span className="block text-xs text-muted-foreground">
                        Emails them a link to the AI interview. You will also get the
                        link to share yourself.
                      </span>
                    </span>
                  </label>
                </div>

                <div className="flex justify-end gap-2 border-t px-5 py-3">
                  <Button variant="outline" className="h-9"
                          onClick={() => { setOpen(false); reset(); }}>Cancel</Button>
                  <Button className="h-9" onClick={submit} disabled={busy}>
                    {busy ? "Adding…" : (
                      <>{f.send_invite ? <Sparkles className="h-3.5 w-3.5" /> : null}
                        {f.send_invite ? "Add & invite" : "Add candidate"}</>
                    )}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

const inp =
  "h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus:border-foreground/40";

function Field({ label, required, hint, children }: any) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {required && <span className="text-xs text-danger">*</span>}
        {hint && <span className="text-[11px] text-muted-foreground/70">— {hint}</span>}
      </span>
      {children}
    </label>
  );
}
