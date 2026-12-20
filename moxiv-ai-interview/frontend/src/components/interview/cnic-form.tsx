"use client";

/**
 * CNIC entry for a scheduled interview.
 *
 * Two steps, whether from an invitation email (/interview/begin, where the CNIC
 * goes with that link's reference) or the home page: the CNIC asks for a
 * one-time code, emailed to the address the interview was booked under, and
 * the CNIC plus that code opens it. On the home page the page never says
 * whether a CNIC has an interview — the code arriving is the only sign.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { candidateSession, pendingInvite, publicApi, type CandidateSession } from "@/lib/api";

/** 3520212345671 → 35202-1234567-1 as it is typed. */
function formatCnic(value: string) {
  const d = value.replace(/\D/g, "").slice(0, 13);
  if (d.length <= 5) return d;
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

export function CnicForm({ inviteRef = null, onFatal, autoFocus }: {
  inviteRef?: string | null;
  /** Errors retyping can't fix: an expired link, a finished interview. */
  onFatal?: (message: string) => void;
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = React.useState<"cnic" | "code">("cnic");
  const [cnic, setCnic] = React.useState("");
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const cnicComplete = cnic.replace(/\D/g, "").length === 13;

  function enter(s: CandidateSession) {
    pendingInvite.clear();
    candidateSession.set({
      interview_id: s.interview_id,
      role_title: s.role_title,
      candidate_name: s.candidate_name,
      total_questions: s.total_questions,
    });
    router.push("/interview/check");
  }

  function failed(err: any, codeStep = false) {
    setBusy(false);
    // At the code step a 401 is a wrong or expired code, which retyping (or a new code) fixes.
    if (onFatal && err.status === 401 && !codeStep) onFatal("This invitation has expired. Ask the hiring team for a new link.");
    else if (onFatal && err.status === 409) onFatal(err.message);
    else setError(err.message || "Something went wrong — please try again");
  }

  /** Step 1 (or the whole way in, with an invitation link). */
  async function sendCnic(e?: React.FormEvent) {
    e?.preventDefault();
    if (!cnicComplete) return;
    setBusy(true);
    setError("");
    try {
      const r = await publicApi.begin(inviteRef, cnic);
      if ("otp_required" in r) {
        setBusy(false);
        setCode("");
        setStep("code");
        setNotice(inviteRef
          ? "We've emailed a 6-digit sign-in code to the address on your invitation. " +
            "Check your inbox and spam folder. It expires in 10 minutes."
          : "If an interview is scheduled under this CNIC, we've emailed a 6-digit code to the " +
            "address on your invitation. Check your inbox and spam folder. It expires in 10 minutes.");
      } else {
        enter(r);
      }
    } catch (err) {
      failed(err);
    }
  }

  /** Step 2: CNIC + the emailed code. */
  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    if (code.length !== 6) return;
    setBusy(true);
    setError("");
    try {
      const r = await publicApi.begin(inviteRef, cnic, code);
      if ("otp_required" in r) throw new Error("Something went wrong — please try again");
      enter(r);
    } catch (err) {
      failed(err, true);
    }
  }

  if (step === "code") {
    return (
      <form onSubmit={sendCode} className="space-y-4">
        <p className="text-sm text-muted-foreground">{notice}</p>
        <div className="space-y-1.5">
          <Label htmlFor="otp">Sign-in code</Label>
          <Input
            id="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={6}
            placeholder="123456"
            value={code}
            onChange={(e) => { setCode(e.target.value.replace(/\D/g, "").slice(0, 6)); setError(""); }}
            className="h-11 font-mono text-base tracking-[0.3em]"
            aria-invalid={!!error}
            aria-describedby={error ? "otp-error" : undefined}
          />
          {error && <p id="otp-error" className="text-sm text-destructive">{error}</p>}
        </div>
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={code.length !== 6}>
          {busy ? "Checking…" : "Start interview"}
          {!busy && <ArrowRight />}
        </Button>
        <div className="flex justify-between text-sm">
          <button type="button" className="text-muted-foreground underline-offset-4 hover:underline"
            onClick={() => { setStep("cnic"); setError(""); }}>
            Use a different CNIC
          </button>
          <button type="button" className="text-brand underline-offset-4 hover:underline" disabled={busy}
            onClick={() => sendCnic()}>
            Send a new code
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={sendCnic} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="cnic">CNIC</Label>
        <Input
          id="cnic"
          inputMode="numeric"
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder="35202-1234567-1"
          value={cnic}
          onChange={(e) => { setCnic(formatCnic(e.target.value)); setError(""); }}
          className="h-11 font-mono text-base tracking-wide"
          aria-invalid={!!error}
          aria-describedby={error ? "cnic-error" : undefined}
        />
        {error && <p id="cnic-error" className="text-sm text-destructive">{error}</p>}
      </div>
      <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!cnicComplete}>
        {busy ? "Checking…" : "Continue"}
        {!busy && <ArrowRight />}
      </Button>
    </form>
  );
}
