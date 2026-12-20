import type React from "react";
import Link from "next/link";
import { ArrowRight, TriangleAlert, Upload, Users } from "lucide-react";
import { BarList, Callout, Card, PageHeader, ProgressRing } from "@/components/ui";
import { MinutesTrend, StageDonut } from "@/components/admin/OverviewCharts";
import { getAllStates, getCompetencies, getResources } from "@/lib/store";
import { getJobRoles, getUsers } from "@/lib/people";
import { runAnalytics } from "@/lib/analytics";
import { formatMinutes } from "@/lib/format";
import { PROFICIENCY_LABELS } from "@/lib/types";
import type { ProficiencyLevel } from "@/lib/types";

export const metadata = { title: "Administration overview" };

/**
 * The organisation, as measured.
 *
 * A scannable snapshot, not a wall of charts: a headline strip, where people
 * are in their journey, the biggest gaps, and effort over time. Analytical
 * cards only appear once there is data to fill them — an empty dashboard
 * shows one clear next step instead of a dozen "nothing yet" placeholders.
 */
async function skillsOverview(scope: string[] | null, activePlanIds: Set<string>) {
  try {
    const { ensureSeeded } = await import("@/lib/skills/seed");
    const { overviewFigures } = await import("@/lib/skills/service");
    await ensureSeeded();
    const f = await overviewFigures(scope);
    const measured = new Set(f.measuredIds);
    const confirmed = new Set(f.confirmedIds);
    const people = f.tenants.reduce((s, t) => s + t.people, 0);
    const inPlan = [...activePlanIds].filter((id) => confirmed.has(id)).length;
    const measuredOnly = [...measured].filter((id) => confirmed.has(id) && !activePlanIds.has(id)).length;
    return {
      ...f,
      funnel: [
        { label: "Not confirmed", value: people - confirmed.size },
        { label: "Confirmed only", value: Math.max(0, confirmed.size - measuredOnly - inPlan) },
        { label: "Measured", value: measuredOnly },
        { label: "In a plan", value: inPlan },
      ],
    };
  } catch (error) {
    console.error("[admin] skills overview unavailable:", error);
    return null;
  }
}

export default async function AdminOverviewPage() {
  const [users, states, competencies, roles, resources] = await Promise.all([
    getUsers(),
    getAllStates(),
    getCompetencies(),
    getJobRoles(),
    getResources(),
  ]);

  const input = { users, states, competencies, roles };
  // Everyone active is a learner — administrators keep their own learner side too.
  const learners = users.filter((u) => u.active);
  const byId = new Map(competencies.map((c) => [c.id, c.name]));

  /* ------------------------------ headline ---------------------------- */

  const assessed = states.filter(({ state }) => Object.keys(state.levels).length > 0);
  const assessedPct = learners.length ? Math.round((assessed.length / learners.length) * 100) : 0;
  const activePlans = states.flatMap(({ state }) => state.plans.filter((p) => p.status === "active"));

  const allLevels = states.flatMap(({ state }) => Object.values(state.levels)) as ProficiencyLevel[];
  const avgLevel = allLevels.length
    ? Math.round((allLevels.reduce((a, b) => a + b, 0) / allLevels.length) * 10) / 10
    : null;

  const today = new Date().toISOString().slice(0, 10);
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - 13);
  const cutoffIso = cutoff.toISOString().slice(0, 10);
  const activeLearners = states.filter(({ state }) =>
    Object.entries(state.activity).some(([day, minutes]) => day >= cutoffIso && minutes > 0),
  ).length;
  const engagement = learners.length ? Math.round((activeLearners / learners.length) * 100) : 0;

  const totalMinutes = states.reduce(
    (sum, { state }) => sum + Object.values(state.activity).reduce((a, m) => a + m, 0),
    0,
  );


  /* --------------------------- how far learners get ------------------- */

  const stageOf = (userId: string, jobRoleId?: string) => {
    if (!jobRoleId) return "noRole";
    const state = states.find((s) => s.userId === userId)?.state;
    if (!state || Object.keys(state.levels).length === 0) return "notAssessed";
    const plan = state.plans.find((p) => p.status === "active");
    if (!plan) return "noPlan";
    const started = plan.weeks.flatMap((w) => w.activities).some((a) => a.status === "complete");
    return started ? "learning" : "notStarted";
  };
  const stages = learners.map((u) => stageOf(u.id, u.jobRoleId));
  const count = (key: string) => stages.filter((s) => s === key).length;
  const donut = [
    { label: "Learning", count: count("learning") },
    { label: "Plan not started", count: count("notStarted"), href: "/admin/people" },
    { label: "No plan yet", count: count("noPlan"), href: "/admin/people" },
    { label: "Not assessed", count: count("notAssessed"), href: "/admin/people" },
    { label: "No job role", count: count("noRole"), href: "/admin/people" },
  ];

  /* --------------------------- gaps & effort -------------------------- */

  const gaps = runAnalytics(input, {
    metric: "gap_to_target",
    dimension: "competency",
    filters: {},
    chart: "bar",
    title: "Largest gaps to role target",
    method: "Mean shortfall against each learner's role requirement.",
    sort: "value_desc",
    limit: 6,
  });

  const byRole = runAnalytics(input, {
    metric: "gap_to_target",
    dimension: "job_role",
    filters: {},
    chart: "bar",
    title: "Gap to target by role",
    method: "Mean shortfall against role requirements.",
    sort: "value_desc",
    limit: 6,
  });

  const minutesByWeek = Array.from({ length: 6 }, (_, i) => {
    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() - (5 - i) * 7);
    let minutes = 0;
    for (const { state } of states) {
      for (let d = 0; d < 7; d++) {
        const day = new Date(end);
        day.setUTCDate(end.getUTCDate() - d);
        minutes += state.activity[day.toISOString().slice(0, 10)] ?? 0;
      }
    }
    return { label: new Date(end).toISOString().slice(5, 10), minutes };
  });

  const requiredCompetencies = competencies.filter((c) =>
    roles.some((r) => r.requirements.some((req) => req.competencyId === c.id)),
  );
  const uncovered = requiredCompetencies.filter(
    (c) => !resources.some((res) => res.competencyIds.includes(c.id)),
  );

  const noFramework = competencies.length === 0;
  const nothingAssessed = assessed.length === 0;

  const { requireAdmin } = await import("@/lib/session");
  const admin = await requireAdmin();
  const scope = admin.adminTenants?.length ? admin.adminTenants : null;
  const skills = await skillsOverview(
    scope,
    new Set(states.filter(({ state }) => state.plans.some((p) => p.status === "active")).map((s) => s.userId)),
  );

  const withRole = learners.filter((u) => u.jobRoleId).length;
  const withRolePct = learners.length ? Math.round((withRole / learners.length) * 100) : 0;
  const kpiStrip = [
    { label: "Learners", value: learners.length.toLocaleString(), hint: "active people" },
    { label: "With a job role", value: `${withRolePct}%`, hint: `${withRole.toLocaleString()} of ${learners.length.toLocaleString()}` },
    { label: "Assessed", value: `${assessedPct}%`, hint: `${assessed.length.toLocaleString()} of ${learners.length.toLocaleString()}` },
    {
      label: "Average level",
      value: avgLevel ? avgLevel.toFixed(1) : "—",
      hint: avgLevel ? PROFICIENCY_LABELS[Math.round(avgLevel) as ProficiencyLevel] : "no measurements yet",
    },
    { label: "Active (14 days)", value: `${engagement}%`, hint: `${activeLearners.toLocaleString()} of ${learners.length.toLocaleString()}` },
    { label: "Skills · roles", value: `${competencies.length} · ${roles.length}`, hint: "in the framework" },
  ];

  // One gaps list: the skills record's (validated / verified levels) when it
  // has any, otherwise the assessments'.
  const gapItems = skills?.gaps.length
    ? skills.gaps.map((g) => ({ label: g.name, value: g.totalGap, hint: `${g.people} ${g.people === 1 ? "person" : "people"} short` }))
    : gaps.rows.map((row) => ({ label: row.label, value: row.value, hint: `${row.value.toFixed(1)} levels short` }));

  const attention: { key: string; tone: "warning" | "info"; body: React.ReactNode }[] = [];
  const noRole = learners.length - withRole;
  if (noRole > 0) {
    attention.push({
      key: "role",
      tone: "warning",
      body: (
        <>
          <span className="font-medium">{noRole.toLocaleString()} {noRole === 1 ? "person has" : "people have"} no job role</span>
          {" "}— without one, there are no skills to measure them against.{" "}
          <Link href="/admin/people" className="font-medium text-brand hover:underline">Open People</Link>
        </>
      ),
    });
  }
  if (uncovered.length) {
    attention.push({
      key: "content",
      tone: "warning",
      body: (
        <>
          <span className="font-medium">{uncovered.length} of {requiredCompetencies.length} required skills have no approved content</span>
          {" "}— learning plans can&apos;t schedule against them.{" "}
          <Link href="/admin/discovery" className="font-medium text-brand hover:underline">Find content</Link>
        </>
      ),
    });
  }
  if (skills?.emptyRoles.length) {
    attention.push({
      key: "roles",
      tone: "warning",
      body: (
        <>
          <span className="font-medium">{skills.emptyRoles.length} {skills.emptyRoles.length === 1 ? "role has" : "roles have"} no skill requirements</span>
          {": "}{skills.emptyRoles.slice(0, 4).map((r) => r.name).join(", ")}{skills.emptyRoles.length > 4 ? "…" : ""}{" "}
          <Link href="/admin/skills?tab=roles" className="font-medium text-brand hover:underline">Review roles</Link>
        </>
      ),
    });
  }
  if (!noFramework && nothingAssessed) {
    attention.push({
      key: "assessed",
      tone: "info",
      body: <>Nobody has been assessed yet. Gaps, role comparisons and learning time fill in as people sit their assessments.</>,
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Organisation overview"
        description="Where your people stand against their roles' skills, and what needs doing next."
      />

      {/* ----------------------- 1. needs attention ----------------------- */}
      {attention.length ? (
        <section aria-label="Needs attention" className="space-y-2">
          {attention.map((a) => (
            <Callout key={a.key} tone={a.tone} icon={a.tone === "warning" ? <TriangleAlert size={15} /> : <Users size={15} />}>
              {a.body}
            </Callout>
          ))}
        </section>
      ) : null}

      {/* -------------------------- 2. headline --------------------------- */}
      <section aria-label="Headline figures" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {kpiStrip.map((k) => (
          <Card key={k.label} className="p-4">
            <p className="text-label uppercase tracking-[0.06em] text-muted">{k.label}</p>
            <p className="tnum mt-2 text-title font-semibold leading-none">{k.value}</p>
            <p className="mt-2 text-label text-subtle">{k.hint}</p>
          </Card>
        ))}
      </section>

      {noFramework ? (
        <Card className="flex flex-col items-center gap-3 p-10 text-center">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-brand-soft text-brand">
            <Upload size={18} />
          </span>
          <div>
            <h2 className="text-body font-semibold">No skills framework yet</h2>
            <p className="mt-1 text-support text-muted">
              Skills and roles come from the skills database; once they are there, everything here measures against them.
            </p>
          </div>
          <Link
            href="/admin/skills"
            className="inline-flex items-center gap-1.5 rounded-pill bg-brand px-4 py-2 text-support font-medium text-onbrand hover:bg-brand-hover"
          >
            Open skills <ArrowRight size={14} />
          </Link>
        </Card>
      ) : (
        <>
          {/* ------------------ 3. journey and gaps ------------------------- */}
          <section className="grid items-stretch gap-4 lg:grid-cols-2">
            <Card className="p-5">
              <h2 className="text-body font-semibold">Learner journey</h2>
              <p className="mt-1 text-label text-muted">Where each active learner is, from no role to learning</p>
              <div className="mt-4">
                <StageDonut slices={donut} total={learners.length} />
              </div>
            </Card>
            <Card className="p-5">
              <h2 className="text-body font-semibold">Biggest capability gaps</h2>
              <p className="mt-1 text-label text-muted">Levels short of what people&apos;s roles require</p>
              <div className="mt-4">
                {gapItems.length ? (
                  <BarList max={Math.max(4, ...gapItems.map((g) => g.value))} items={gapItems.slice(0, 6)} />
                ) : (
                  <p className="text-support text-muted">
                    {nothingAssessed
                      ? "Shown once people have been assessed."
                      : "No gaps: everyone measured is at or above their target."}
                  </p>
                )}
              </div>
            </Card>
          </section>

          {/* -------------------- 4. by entity ----------------------------- */}
          {skills ? (
            <Card className="p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-body font-semibold">By entity</h2>
                  <p className="mt-1 text-label text-muted">People in each company and how far their skills record goes</p>
                </div>
                <Link href="/admin/skills" className="text-label font-medium text-brand-strong">Skills →</Link>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[560px] text-support">
                  <thead>
                    <tr className="border-b border-line text-left text-label uppercase tracking-[0.06em] text-subtle">
                      <th className="py-2 pr-3 font-medium">Entity</th>
                      <th className="px-3 py-2 text-right font-medium">People</th>
                      <th className="px-3 py-2 text-right font-medium">Without a role</th>
                      <th className="px-3 py-2 text-right font-medium">Profile confirmed</th>
                      <th className="px-3 py-2 text-right font-medium">Validated skill</th>
                      <th className="py-2 pl-3 text-right font-medium">Verified skill</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule-soft">
                    {skills.tenants.filter((t) => t.people > 0).map((t) => (
                      <tr key={t.tenantId}>
                        <td className="py-2.5 pr-3 font-medium">{t.name}</td>
                        <td className="tnum px-3 py-2.5 text-right">{t.people.toLocaleString()}</td>
                        <td className="tnum px-3 py-2.5 text-right text-muted">{t.noRole.toLocaleString()}</td>
                        <td className="tnum px-3 py-2.5 text-right">{t.confirmed.toLocaleString()}</td>
                        <td className="tnum px-3 py-2.5 text-right">{t.withValidated.toLocaleString()}</td>
                        <td className="tnum py-2.5 pl-3 text-right">{t.withVerified.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}

          {/* -------------- 5. once there are measurements ------------------ */}
          {!nothingAssessed ? (
            <section className="grid items-stretch gap-4 lg:grid-cols-2">
              <Card className="p-5">
                <h2 className="text-body font-semibold">Gap by role</h2>
                <p className="mt-1 text-label text-muted">Levels short of what each role requires</p>
                <div className="mt-4">
                  {byRole.rows.length ? (
                    <BarList
                      max={4}
                      items={byRole.rows.map((row) => ({ label: row.label, value: row.value, hint: `${row.value.toFixed(1)} short` }))}
                    />
                  ) : (
                    <p className="text-support text-muted">No role requirements measured yet.</p>
                  )}
                </div>
              </Card>
              <Card className="p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="text-body font-semibold">Learning time</h2>
                  <span className="flex items-center gap-3 text-label text-muted">
                    <span className="tnum font-semibold text-fg">{formatMinutes(totalMinutes)}</span>
                    <ProgressRing value={engagement} size={34} stroke={4} label={`${engagement}% active`}>
                      <span className="tnum text-[9px] font-semibold">{engagement}%</span>
                    </ProgressRing>
                  </span>
                </div>
                <div className="mt-4">
                  <MinutesTrend weeks={minutesByWeek} />
                </div>
              </Card>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
