"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { careersApi, careersToken } from "@/lib/api";
import { CareersShell, container, display, Btn } from "@/components/careers/shell";

function fmtDate(s?: string) {
  if (!s) return null;
  const d = new Date(s);
  if (isNaN(+d)) return s;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export default function JobPage() {
  const { jobId } = useParams<{ jobId: string }>();
  const router = useRouter();
  const [job, setJob] = React.useState<any>(null);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    careersApi.job(jobId).then(setJob).catch(() => setErr("This role is no longer accepting applications."));
    // Remember where the applicant came from (e.g. LinkedIn's ?src=LinkedIn) so the
    // application can be attributed even after the sign-in redirect.
    try {
      const src = new URLSearchParams(window.location.search).get("src");
      if (src) sessionStorage.setItem("nx_apply_src", src.slice(0, 40));
    } catch {}
  }, [jobId]);

  const apply = () => {
    const dest = `/apply/${jobId}/submit`;
    router.push(careersToken.get() ? dest : `/careers/login?next=${encodeURIComponent(dest)}`);
  };

  if (err && !job) {
    return (
      <CareersShell>
        <div className={`${container} py-24 text-center`}>
          <p className="text-[#6b6169]">{err}</p>
          <Link href="/careers" className="mt-3 inline-block text-sm font-semibold text-[#b91372] hover:underline">← Back to open roles</Link>
        </div>
      </CareersShell>
    );
  }

  if (!job) {
    return (
      <CareersShell>
        <div className={`${container} py-16`}>
          <div className="h-4 w-24 animate-pulse rounded bg-[#ece7ea]" />
          <div className="mt-6 h-10 w-80 animate-pulse rounded bg-[#ece7ea]" />
          <div className="mt-8 h-40 w-full animate-pulse rounded-2xl bg-[#ece7ea]" />
        </div>
      </CareersShell>
    );
  }

  const applyBy = fmtDate(job.last_date_to_apply);
  const facts: [string, string][] = [
    ["Location", job.location],
    ["Level", job.grade_level],
    ["Team", job.department],
    ["Work model", job.work_model],
    ...(applyBy ? [["Apply by", applyBy] as [string, string]] : []),
  ].filter(([, v]) => !!v) as [string, string][];

  return (
    <CareersShell>
      {/* ── Role header band ─────────────────────────────────────── */}
      <section className="border-b border-[#ece7ea] bg-white">
        <div className={`${container} py-9`}>
          <Link href="/careers" className="text-sm font-medium text-[#9a909a] transition hover:text-[#1a1418]">← All roles</Link>

          <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <h1 className={`${display} text-3xl font-extrabold leading-[1.08] tracking-tight text-[#1a1418] sm:text-[2.6rem]`}
                style={{ textWrap: "balance" } as React.CSSProperties}>{job.title}</h1>
              {job.department && (
                <p className="mt-2 text-[15px] text-[#6b6169]">{job.department} team · JazzWorld</p>
              )}
            </div>
            <Btn onClick={apply} className="w-full shrink-0 sm:w-auto sm:px-7">Apply for this role</Btn>
          </div>

          {/* Fact strip — structured, not floating chips */}
          {facts.length > 0 && (
            <dl className="mt-8 grid grid-cols-2 gap-x-8 gap-y-5 border-t border-[#f0eaee] pt-6 sm:flex sm:flex-wrap sm:gap-x-12">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-[#a99fa6]">{label}</dt>
                  <dd className="mt-1 text-sm font-semibold text-[#1a1418]">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </section>

      {/* ── Body ─────────────────────────────────────────────────── */}
      <div className={`${container} py-11`}>
        <div className="max-w-4xl space-y-10">
            {job.description && (
              <Section title="About the role">
                <div className="space-y-4 text-[15px] leading-[1.75] text-[#413a41]">
                  {String(job.description).split(/\n{2,}/).map((p: string, i: number) => (
                    <p key={i} className="whitespace-pre-line">{p}</p>
                  ))}
                </div>
              </Section>
            )}
            <BulletSection title="What you'll own" items={job.key_responsibilities} />
            <BulletSection title="What we're looking for" items={job.requirements} />
            {!!(job.required_skills || []).length && (
              <Section title="Skills we're looking for">
                <div className="flex flex-wrap gap-2">
                  {job.required_skills.map((s: string) => (
                    <span key={s} className="rounded-lg border border-[#ece7ea] bg-[#f6f1f4] px-3 py-1.5 text-sm font-medium text-[#5a4f57]">{s}</span>
                  ))}
                </div>
              </Section>
            )}
            {job.benefits && (
              <Section title="Why JazzWorld">
                <p className="text-[15px] leading-[1.75] text-[#413a41]">{job.benefits}</p>
              </Section>
            )}

        </div>
      </div>
    </CareersShell>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className={`${display} text-xl font-bold tracking-tight text-[#1a1418]`}>{title}</h2>
      <div className="mt-3.5">{children}</div>
    </section>
  );
}

function BulletSection({ title, items }: { title: string; items?: string[] }) {
  if (!items || !items.length) return null;
  return (
    <Section title={title}>
      <ul className="space-y-3">
        {items.map((x, i) => (
          <li key={i} className="flex gap-3 text-[15px] leading-[1.7] text-[#413a41]">
            <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#b91372]" /><span>{x}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
