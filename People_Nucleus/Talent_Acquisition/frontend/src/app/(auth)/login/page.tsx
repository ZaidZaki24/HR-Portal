"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authApi, setSession, clearToken } from "@/lib/api";
import { Logo } from "@/components/layout/logo";
import { toast } from "sonner";

// One sign-in for everyone: a work email + an emailed one-time code. The role
// (manager / employee / HR / admin) is resolved server-side — the user never
// picks it. The CNIC + password login is a break-glass fallback, shown only with
// ?staff=1. Applicants sign in on the careers site (/careers/login).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function LoginPage() {
  const router = useRouter();
  const [staff, setStaff] = React.useState(false); // ?staff=1 break-glass mode
  const [cnic, setCnic] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  // Email sign-in is two steps: the email asks for a one-time code, which is
  // emailed to that mailbox; the code signs in.
  const [code, setCode] = React.useState("");
  const [codeSent, setCodeSent] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [expired, setExpired] = React.useState(false);
  const [next, setNext] = React.useState("");

  React.useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setExpired(p.get("expired") === "1");
    setNext(p.get("next") || "");
    if (p.get("staff") === "1") setStaff(true);
    // Arriving here from a "Sign out" (here or in Ascend / Offboarding, which
    // redirect to /login?signedout=1) clears the Nucleus session too, so sign
    // out is a real sign out everywhere, not just in the app it was clicked in.
    if (p.get("signedout") === "1") clearToken();
  }, []);

  const onCnic = (v: string) => setCnic(v.replace(/\D/g, "").slice(0, 13));

  // Actually send a fresh code (the recent ones all stay valid), rather than just
  // clearing the field — otherwise a user re-requesting never gets a new email.
  async function resend() {
    if (loading || !EMAIL_RE.test(email.trim())) return;
    setLoading(true);
    setCode("");
    try {
      await authApi.login(email.trim());
      toast.success("A fresh code is on its way — use the newest one.");
    } catch {
      toast.error("Couldn't send a new code just now. Wait a moment and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      clearToken();
      const r: any = staff
        ? await authApi.staffLogin(cnic, password)
        : await authApi.login(email.trim(), codeSent ? code : undefined);
      if (r.otp_required) {
        setCodeSent(true);
        setCode("");
        toast.success(r.detail || "Check your email for a sign-in code.");
        return;
      }
      // The session itself is an HttpOnly cookie the API just set; this is only
      // what the UI shows (role, name).
      setSession(r.session);
      // Everyone lands on the Nucleus home (the hub) first; from there they pick
      // a pillar. A deep link (?next=) still wins, so bookmarks keep working.
      // Same-site paths only: "//host" and "/\host" are other sites to a browser.
      const dest = /^\/(?![/\\])/.test(next) ? next : "/hub";
      router.push(dest);
    } catch (err: any) {
      const msg = String(err?.message || "");
      const detail = (() => { try { return JSON.parse(msg.slice(msg.indexOf("{"))).detail as string; } catch { return ""; } })();
      const limited = msg.includes("429");
      const unconfigured = msg.includes("503");
      toast.error(
        limited ? "Too many attempts — wait a few minutes and try again."
          : staff ? (unconfigured ? "Staff sign-in is not configured on the server." : "Invalid credentials")
          : (detail || "Could not sign in with that email"),
      );
    } finally { setLoading(false); }
  }

  return (
    <div className="rounded-3xl border border-white/12 bg-white/[0.05] p-10 shadow-2xl backdrop-blur-2xl sm:p-12">
      <div className="text-center">
        <Logo size={56} showWordmark onDark className="mb-5 justify-center" wordmarkClassName="[&>span:first-child]:text-[22px]" />
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Sign in</h1>
      </div>

      <form className="mx-auto mt-8 max-w-sm space-y-5" onSubmit={signIn}>
        {expired && (
          <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
            <p className="font-medium">Your session expired</p>
            <p className="mt-0.5 text-muted-foreground">
              Sessions last 8 hours. Sign in again to pick up where you left off.
            </p>
          </div>
        )}

        {!staff ? (
          <div>
            <label htmlFor="work-email" className="mb-2 block text-sm font-medium text-muted-foreground">
              Work email
            </label>
            <input
              id="work-email"
              type="email"
              autoComplete="email"
              placeholder="name@jazz.com.pk"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setCodeSent(false); }}
              autoFocus
              className="h-16 w-full rounded-2xl border border-white/15 bg-white/[0.04] px-5 text-center text-lg outline-none transition-all placeholder:text-muted-foreground/40 focus:border-primary focus:ring-4 focus:ring-primary/15"
            />
            {codeSent && (
              <div className="mt-4">
                <label htmlFor="otp" className="mb-2 block text-sm font-medium text-muted-foreground">
                  Sign-in code
                </label>
                <input
                  id="otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  autoFocus
                  className="h-16 w-full rounded-2xl border border-white/15 bg-white/[0.04] px-5 text-center font-mono text-2xl tracking-[0.4em] outline-none transition-all placeholder:text-muted-foreground/40 focus:border-primary focus:ring-4 focus:ring-primary/15"
                />
                <p className="mt-2 text-center text-xs text-muted-foreground">
                  We emailed a 6-digit code to {email.trim()}. It stays valid for 30 minutes.
                  If it&apos;s slow to arrive,{" "}
                  <button type="button" className="underline disabled:opacity-50" disabled={loading} onClick={resend}>
                    send a new code
                  </button>{" "}
                  and use whichever arrives.
                </p>
              </div>
            )}
          </div>
        ) : (
          <>
            <div>
              <label htmlFor="cnic" className="mb-2 block text-sm font-medium text-muted-foreground">CNIC</label>
              <input
                id="cnic"
                inputMode="numeric"
                maxLength={13}
                placeholder="0000000000000"
                value={cnic}
                onChange={(e) => onCnic(e.target.value)}
                autoFocus
                className="h-16 w-full rounded-2xl border border-white/15 bg-white/[0.04] px-5 text-center font-mono text-2xl tracking-[0.25em] outline-none transition-all placeholder:text-muted-foreground/40 focus:border-primary focus:ring-4 focus:ring-primary/15"
              />
            </div>
            <div>
              <label htmlFor="staff-password" className="sr-only">Password</label>
              <input
                id="staff-password"
                type="password"
                autoComplete="current-password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-14 w-full rounded-2xl border border-white/15 bg-white/[0.04] px-5 text-center text-base outline-none transition-all placeholder:text-muted-foreground/40 focus:border-primary focus:ring-4 focus:ring-primary/15"
              />
            </div>
          </>
        )}

        <Button
          type="submit"
          size="lg"
          className="h-14 w-full rounded-2xl text-base"
          disabled={
            loading ||
            (!staff ? !EMAIL_RE.test(email.trim()) || (codeSent && code.length !== 6)
              : cnic.length < 5 || password.length < 8)
          }
        >
          {loading ? "Please wait…" : !staff && !codeSent ? "Email me a code" : "Sign in"}
          <ArrowRight className="h-5 w-5" />
        </Button>
      </form>
    </div>
  );
}
