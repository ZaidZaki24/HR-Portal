"use client";

/**
 * The candidate's front door: upload a CV and go. Name, email and phone are
 * read from the CV on the server, so there is nothing to type.
 *
 * The role comes from the link (/?role=<id>, with the role id from the admin API)
 * or, when only one role is open, is simply that role. Only when several are
 * open and no link was used does a small dropdown appear.
 *
 * With public registration switched off (PUBLIC_REGISTRATION=false), interviews
 * are scheduled by the hiring team (Nucleus), and this page asks for the CNIC
 * the interview was booked under instead (or, with CNIC_ONLY_ENTRY off, points
 * candidates to their invitation link).
 */
import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, FileText, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { AuroraBg } from "@/components/shared/aurora-bg";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CnicForm } from "@/components/interview/cnic-form";
import { candidateSession, publicApi, type PublicRole } from "@/lib/api";

const MAX_CV_MB = 5;

export default function Page() {
  return (
    <Suspense>
      <Landing />
    </Suspense>
  );
}

function Landing() {
  const router = useRouter();
  const params = useSearchParams();
  const linkedRole = params.get("role");

  const [company, setCompany] = React.useState("");
  const [inviteOnly, setInviteOnly] = React.useState(false);
  const [cnicEntry, setCnicEntry] = React.useState(false);
  // Which form to show depends on the server's settings; wait for them rather
  // than flash the CV upload at someone who is here to enter a CNIC.
  const [ready, setReady] = React.useState(false);
  const [roles, setRoles] = React.useState<PublicRole[] | null>(null);
  const [loadError, setLoadError] = React.useState("");
  const [roleId, setRoleId] = React.useState<string>("");

  const [cv, setCv] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    publicApi.config().then((c) => {
      setCompany(c.company_name);
      setInviteOnly(c.public_registration === false);
      setCnicEntry(c.cnic_entry === true);
    }).catch(() => {}).finally(() => setReady(true));
    publicApi
      .roles()
      .then((list) => {
        setRoles(list);
        if (linkedRole && list.some((r) => r.role_id === linkedRole)) setRoleId(linkedRole);
        else {
          if (linkedRole) setLoadError("That interview link is no longer open.");
          if (list.length >= 1) setRoleId(list[0].role_id);
        }
      })
      .catch((e) => {
        setRoles([]);
        setLoadError(e.message);
      });
  }, [linkedRole]);

  const role = roles?.find((r) => r.role_id === roleId);

  function pickFile(f: File | undefined | null) {
    if (!f) return;
    if (!/\.(pdf|docx|txt)$/i.test(f.name)) {
      toast.error("Please upload your CV as a PDF, DOCX or TXT file");
      return;
    }
    if (f.size > MAX_CV_MB * 1024 * 1024) {
      toast.error(`Your CV must be smaller than ${MAX_CV_MB} MB`);
      return;
    }
    setCv(f);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!role) return toast.error("Choose the role you're interviewing for");
    if (!cv) return toast.error("Please upload your CV to start");
    setBusy(true);
    try {
      const form = new FormData();
      form.set("role_id", role.role_id);
      // The API still records that the candidate chose to start.
      form.set("consent", "true");
      form.set("cv", cv);
      const r = await publicApi.register(form);
      candidateSession.set({
        interview_id: r.interview_id,
        role_title: r.role_title,
        candidate_name: r.candidate_name,
        total_questions: r.total_questions,
      });
      router.push("/interview/check");
    } catch (err: any) {
      toast.error(err.message || "Something went wrong — please try again");
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-screen">
      <AuroraBg />
      <header className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Logo company={company} />
      </header>

      <main className="mx-auto grid max-w-6xl items-center gap-8 px-6 pb-16 pt-6 lg:min-h-[calc(100vh-8rem)] lg:grid-cols-[1fr_440px]">
        {/* ── left: what this is ─────────────────────────────────────── */}
        <section className="space-y-8">
          <div className="space-y-4">
            <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
              Your <span className="text-brand">AI interview</span>
            </h1>
          </div>
          {loadError && (
            <p className="max-w-xl rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-[hsl(var(--warning))]">
              {loadError}
            </p>
          )}
        </section>

        {/* ── right: the form ────────────────────────────────────────── */}
        <Card className={`h-fit p-6 shadow-lg transition-opacity ${ready ? "" : "invisible opacity-0"}`}>
          <h2 className="text-lg font-semibold">
            {inviteOnly && cnicEntry ? "Start your interview" : inviteOnly ? "Your invitation" : "Upload your CV"}
          </h2>
          {(!inviteOnly || cnicEntry) && (
            <p className="mt-1 text-sm text-muted-foreground">
              {inviteOnly
                ? "Enter the CNIC you applied with. We'll email a sign-in code to the address on your invitation."
                : "That's all we need. The interviewer reads it and asks about your own experience."}
            </p>
          )}
          {inviteOnly && cnicEntry ? (
            <div className="mt-6">
              <CnicForm autoFocus />
            </div>
          ) : inviteOnly ? (
            <p className="mt-6 rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
              Interviews are by invitation. Open the link in your invitation email to begin. You&apos;ll be
              asked for your CNIC.
            </p>
          ) : roles !== null && roles.length === 0 ? (
            <p className="mt-6 rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
              No interviews are open right now. Please check back later.
            </p>
          ) : (
          <form onSubmit={submit} className="mt-6 space-y-4">
            {!!roles && roles.length > 1 && !(linkedRole && roleId === linkedRole) && (
              <select
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                aria-label="Role"
                className="h-10 w-full rounded-lg border border-input bg-card px-3 text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {roles.map((r) => <option key={r.role_id} value={r.role_id}>{r.title}</option>)}
              </select>
            )}
            <input ref={fileRef} type="file" accept=".pdf,.docx,.txt" hidden
              onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
            {cv ? (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/40 p-4">
                <FileText className="h-6 w-6 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{cv.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {cv.size < 1024 ? `${cv.size} bytes` : `${Math.round(cv.size / 1024)} KB`}
                  </p>
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
                  Change
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" onClick={() => setCv(null)} aria-label="Remove CV">
                  <X />
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); pickFile(e.dataTransfer.files?.[0]); }}
                className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-border px-5 py-10 text-center transition-colors hover:border-foreground/30 hover:bg-muted/40"
              >
                <Upload className="h-7 w-7 text-muted-foreground" />
                <span className="text-sm font-medium">Click to upload or drop your CV here</span>
                <span className="text-xs text-muted-foreground">PDF, DOCX or TXT · up to {MAX_CV_MB} MB</span>
              </button>
            )}

            <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!role || !cv}>
              {busy ? "Reading your CV…" : "Start interview"}
              {!busy && <ArrowRight />}
            </Button>
          </form>
          )}
        </Card>
      </main>

    </div>
  );
}
