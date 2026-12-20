"use client";

import * as React from "react";
import Link from "next/link";
import { careersApi } from "@/lib/api";
import { CareersShell, container, display, Chip } from "@/components/careers/shell";

export default function CareersHome() {
  const [jobs, setJobs] = React.useState<any[] | null>(null);

  React.useEffect(() => {
    careersApi.openJobs().then(setJobs).catch(() => setJobs([]));
  }, []);

  const count = jobs?.length ?? 0;

  return (
    <CareersShell>
      {/* Hero — compact, sized to its content */}
      <section className="border-b border-[#ece7ea] bg-white">
        <div className={`${container} py-16 sm:py-20`}>
          <span className="inline-flex items-center gap-2 rounded-full bg-[#fbe9f3] px-3 py-1 text-xs font-semibold text-[#b91372]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#b91372]" /> We're hiring
          </span>
          <h1 className={`${display} mt-5 max-w-3xl text-4xl font-extrabold leading-[1.05] tracking-tight text-[#1a1418] sm:text-5xl`}
            style={{ textWrap: "balance" } as React.CSSProperties}>
            Build the technology behind Pakistan's largest digital network.
          </h1>
        </div>
      </section>

      {/* Roles */}
      <section className={`${container} py-12`}>
        <div className="flex items-baseline justify-between gap-4">
          <h2 className={`${display} text-xl font-bold tracking-tight`}>Open roles</h2>
          {jobs && <span className="text-sm text-[#9a909a]">{count} {count === 1 ? "role" : "roles"}</span>}
        </div>

        {jobs === null && (
          <div className="mt-6 space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[86px] animate-pulse rounded-2xl border border-[#ece7ea] bg-white" />
            ))}
          </div>
        )}

        {jobs && count === 0 && (
          <div className="mt-6 rounded-2xl border border-dashed border-[#ded6dc] bg-white p-12 text-center">
            <p className="font-medium text-[#1a1418]">No open roles right now</p>
            <p className="mt-1 text-sm text-[#9a909a]">New positions are posted here as teams open them — check back soon.</p>
          </div>
        )}

        {jobs && count > 0 && (
          <ul className="mt-6 space-y-3">
            {jobs.map((j) => {
              const meta = [j.location, j.grade_level, j.department].filter(Boolean);
              return (
                <li key={j.job_id}>
                  <Link href={`/apply/${j.job_id}`}
                    className="group flex items-center justify-between gap-4 rounded-2xl border border-[#ece7ea] bg-white p-5 transition
                               hover:border-[#b91372]/40 hover:shadow-[0_10px_30px_-18px_rgba(185,19,114,.5)]">
                    <div className="min-w-0">
                      <div className={`${display} text-lg font-semibold text-[#1a1418] group-hover:text-[#b91372]`}>{j.title}</div>
                      {meta.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {meta.map((m: string) => <Chip key={m}>{m}</Chip>)}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-[#b91372] opacity-0 transition group-hover:opacity-100">
                      View role →
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </CareersShell>
  );
}
