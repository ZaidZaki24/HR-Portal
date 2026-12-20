"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { careersApi, careersToken } from "@/lib/api";
import { CareersShell, container, display, CField, Btn } from "@/components/careers/shell";

export default function CareersSignup() {
  const router = useRouter();
  const [next, setNext] = React.useState("/careers/applications");
  const [f, setF] = React.useState<Record<string, any>>({});
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const set = (k: string) => (e: any) => setF((s) => ({ ...s, [k]: e.target.value }));

  React.useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("next")) setNext(p.get("next")!);
  }, []);

  const submit = async () => {
    setErr(""); setBusy(true);
    try {
      const r = await careersApi.signup({ name: f.name, email: f.email, password: f.password });
      careersToken.set(r.session);
      router.push(next);
    } catch (e: any) {
      setErr(String(e.message || e).replace(/^\d+:\s*/, "").replace(/\{.*"detail":\s*"([^"]+)".*\}/, "$1"));
    } finally { setBusy(false); }
  };

  return (
    <CareersShell>
      <div className={`${container} flex justify-center py-16`}>
        <div className="w-full max-w-md">
          <h1 className={`${display} text-3xl font-extrabold tracking-tight`}>Create your account</h1>
          <p className="mt-1.5 text-[#6b6169]">One account lets you apply to any role and track your status.</p>
          <form className="mt-7 space-y-4 rounded-2xl border border-[#ece7ea] bg-white p-7 shadow-sm"
            onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <CField label="Full name" value={f.name} onChange={set("name")} />
            <CField label="Email" type="email" value={f.email} onChange={set("email")} />
            <CField label="Password" type="password" value={f.password} onChange={set("password")} hint="At least 10 characters, with letters and numbers" />
            {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
            <Btn type="submit" disabled={busy} className="w-full">{busy ? "Creating account…" : "Create account"}</Btn>
            <p className="text-center text-sm text-[#6b6169]">
              Already have an account?{" "}
              <Link href={`/careers/login?next=${encodeURIComponent(next)}`} className="font-semibold text-[#b91372] hover:underline">
                Sign in
              </Link>
            </p>
          </form>
        </div>
      </div>
    </CareersShell>
  );
}
