"use client";

import * as React from "react";
import Link from "next/link";
import { careersApi, careersToken } from "@/lib/api";
import { CareersShell, container, display, Btn, StatusPill, StagePipeline } from "@/components/careers/shell";

export default function MyApplicationsPage() {
  const [apps, setApps] = React.useState<any[] | null>(null);
  const [account, setAccount] = React.useState<any>(null);
  const [signedIn, setSignedIn] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    if (!careersToken.get()) { setSignedIn(false); return; }
    setSignedIn(true);
    careersApi.me().then(setAccount).catch(() => { careersToken.clear(); setSignedIn(false); });
    careersApi.applications().then((r) => setApps(r.applications)).catch(() => setApps([]));
  }, []);

  return (
    <CareersShell>
      <div className={`${container} py-10`}>
        <h1 className={`${display} text-3xl font-extrabold tracking-tight`}>My applications</h1>
        {account
          ? <p className="mt-1.5 text-sm text-[#6b6169]">Signed in as {account.name} · {account.email}</p>
          : <p className="mt-1.5 text-sm text-[#6b6169]">Track every role you've applied to and where it stands.</p>}

        {signedIn === false && (
          <div className="mt-8 rounded-2xl border border-[#ece7ea] bg-white p-10 text-center">
            <p className={`${display} text-lg font-semibold`}>Sign in to see your applications</p>
            <p className="mt-1 text-sm text-[#9a909a]">Your applications and their status live in your account.</p>
            <Link href="/careers/login?next=/careers/applications" className="mt-5 inline-block">
              <Btn>Sign in</Btn>
            </Link>
          </div>
        )}

        {signedIn && apps === null && (
          <div className="mt-8 space-y-3">
            {[0, 1].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl border border-[#ece7ea] bg-white" />)}
          </div>
        )}

        {signedIn && apps && apps.length === 0 && (
          <div className="mt-8 rounded-2xl border border-dashed border-[#ded6dc] bg-white p-12 text-center">
            <p className={`${display} text-lg font-semibold`}>No applications yet</p>
            <p className="mt-1 text-sm text-[#9a909a]">When you apply to a role, it'll show up here with live status.</p>
            <Link href="/careers" className="mt-5 inline-block"><Btn>Browse open roles</Btn></Link>
          </div>
        )}

        {signedIn && apps && apps.length > 0 && (
          <ul className="mt-8 space-y-4">
            {apps.map((a) => (
              <li key={a.candidate_id}
                className="rounded-2xl border border-[#ece7ea] bg-white p-5 shadow-sm">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className={`${display} text-lg font-semibold text-[#1a1418]`}>{a.job_title || "Role"}</div>
                    <div className="mt-0.5 text-xs text-[#9a909a]">
                      {[a.location, a.applied_at && `Applied ${a.applied_at}`].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <StatusPill status={a.status} />
                </div>
                <div className="mt-4 border-t border-[#f0eaee] pt-4">
                  <StagePipeline status={a.status} />
                </div>
              </li>
            ))}
          </ul>
        )}

        {signedIn && (
          <div className="mt-8">
            <Link href="/careers" className="text-sm font-semibold text-[#b91372] hover:underline">Browse more open roles →</Link>
          </div>
        )}
      </div>
    </CareersShell>
  );
}
