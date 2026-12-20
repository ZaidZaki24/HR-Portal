"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Info, TriangleAlert } from "lucide-react";
import { Button, Field, Input } from "./ui";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");

  // Arriving from the Nucleus hub (single sign-on). When the hand-off can't sign
  // the person in, Ascend sends them here with a reason, so the form explains why
  // rather than just appearing unexpectedly.
  const ssoReason = params.get("sso");
  const ssoNotice =
    ssoReason === "notfound"
      ? "We couldn't find an Ascend account for your Jazz sign-in yet. Ask your administrator to add you, then try again — or sign in below."
      : ssoReason === "invalid" || ssoReason === "unavailable"
        ? "That single sign-on link didn't work or has expired. Please sign in below."
        : null;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Learners sign in with their email alone; the password appears only when
  // the server asks for it (administrators).
  const [needsPassword, setNeedsPassword] = useState(false);

  async function submit(withEmail = email, withPassword = password) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: withEmail, password: withPassword }),
      });
      const data = (await res.json()) as { redirect?: string; error?: string; needsPassword?: boolean };
      if (!res.ok) {
        if (data.needsPassword) setNeedsPassword(true);
        // Asking for the password the first time is a step, not an error.
        setError(data.needsPassword && !withPassword ? null : (data.error ?? "We couldn't sign you in. Please try again."));
        setBusy(false);
        return;
      }
      // A full navigation, so middleware sees the new cookie immediately.
      window.location.assign(next && next.startsWith("/") ? next : (data.redirect ?? "/home"));
    } catch {
      setError("We couldn't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="mt-8">
      {ssoNotice ? (
        <p
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-lg bg-brand-soft p-3.5 text-support leading-relaxed text-fg"
        >
          <Info size={14} className="mt-0.5 shrink-0 text-brand-strong" />
          {ssoNotice}
        </p>
      ) : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="space-y-4"
      >
        <Field label="Work email" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="username"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@jazz.com.pk"
            invalid={Boolean(error)}
          />
        </Field>

        {needsPassword ? (
          <Field label="Password" htmlFor="password">
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              invalid={Boolean(error)}
            />
          </Field>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="flex items-start gap-2.5 rounded-lg bg-danger-soft p-3.5 text-support leading-relaxed text-fg"
          >
            <TriangleAlert size={14} className="mt-0.5 shrink-0 text-danger" />
            {error}
          </p>
        ) : null}

        <Button type="submit" size="lg" block loading={busy} disabled={!email || (needsPassword && !password)}>
          Sign in <ArrowRight size={16} />
        </Button>
      </form>

    </div>
  );
}
