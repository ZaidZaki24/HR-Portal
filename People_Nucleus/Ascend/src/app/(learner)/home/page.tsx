import Link from "next/link";
import { ArrowRight, Flame } from "lucide-react";
import { EmptyState, LinkButton } from "@/components/ui";
import { ActivityStrip, BarList, Progress, ProficiencyMeter, ProgressRing, Sparkline } from "@/components/ui/data";
import { LevelTrend } from "@/components/LevelTrend";
import { Metric, Page, Section } from "@/components/ui/layout";
import { fullCatalogue } from "@/lib/catalogue";
import {
  activePlan,
  currentWeek,
  minutesThisWeek,
  nextStep,
  planProgress,
  streak,
} from "@/lib/derive";
import { getCompetencies, getResources, getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";
import { myProfile } from "@/lib/skills/adapter";
import { listMeasureRequests } from "@/lib/server/measure-requests";
import { ClipboardCheck, Target, UserCheck } from "lucide-react";
import { formatMinutes } from "@/lib/format";
import { MODALITY_LABELS, PROFICIENCY_LABELS } from "@/lib/types";
import type { ProficiencyLevel, ResourceModality } from "@/lib/types";

export const metadata = { title: "Today" };

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/**
 * Today — the learner's own analytics.
 *
 * Deliberately not a second copy of the other tabs. Levels and gaps live on
 * Competencies, the week-by-week schedule lives on My Plan, attempts live on
 * Assessment. What is only answerable here is the shape of someone's own
 * effort: how much, how often, on what, and whether it is moving.
 *
 * One action at the top — the next activity — because an analytics page you
 * cannot act from is a report.
 */
export default async function TodayPage() {
  const user = await requireUser();
  const [state, competencies, resources, packages, profile, requests] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getResources(),
    getScormPackages(),
    myProfile(user).catch(() => null),
    listMeasureRequests(),
  ]);

  // v2.0 C-32: before the profile is confirmed, Today has one action.
  if (profile && !profile.person.profileConfirmedAt) {
    return (
      <Page className="space-y-6">
        <h1 className="pt-1 text-balance">
          {greeting()}, <span className="text-brand-strong">{user.name.split(" ")[0]}</span>
        </h1>
        <EmptyState
          icon={<ClipboardCheck size={18} />}
          title="Confirm your skills"
          description={`We have drafted the skills ${profile.role ? `${/^[aeiou]/i.test(profile.role.name) ? "an" : "a"} ${profile.role.name}` : "a person in your role"} needs, with a level for each. Check them and correct anything that is wrong — it takes a few minutes. Everything else here starts from it.`}
          action={
            <LinkButton href="/skills/confirm">
              Confirm my skills <ArrowRight size={15} />
            </LinkButton>
          }
        />
      </Page>
    );
  }

  const catalogue = fullCatalogue(resources, packages);
  const byResource = new Map(catalogue.map((r) => [r.id, r]));
  const byCompetency = new Map(competencies.map((c) => [c.id, c.name]));

  const plan = activePlan(state);
  const progress = plan ? planProgress(plan) : null;
  const step = nextStep(state, competencies, catalogue);
  const today = new Date().toISOString().slice(0, 10);


  /* --------------------------- the analytics -------------------------- */

  const activity = state.activity;
  const days = Object.keys(activity).filter((d) => activity[d] > 0);
  const totalMinutes = Object.values(activity).reduce((sum, m) => sum + m, 0);
  const currentStreak = streak(activity);
  const weekMinutes = minutesThisWeek(activity);

  // Pace: minutes per active day, against the commitment they actually made.
  // A percentage of a target someone set themselves is the only honest way
  // to say whether they are keeping up.
  const targetPerWeek = plan ? plan.intake.minutesPerDay * plan.intake.daysPerWeek : 0;
  const pacePercent = targetPerWeek ? Math.min(150, Math.round((weekMinutes / targetPerWeek) * 100)) : 0;

  // Last six ISO weeks of effort, so consistency is visible as a shape.
  const weekBuckets = Array.from({ length: 6 }, (_, i) => {
    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() - (5 - i) * 7);
    let minutes = 0;
    for (let d = 0; d < 7; d++) {
      const day = new Date(end);
      day.setUTCDate(end.getUTCDate() - d);
      minutes += activity[day.toISOString().slice(0, 10)] ?? 0;
    }
    return minutes;
  });

  // Where the time actually went, by competency — the one cut of effort that
  // is not visible anywhere else in the product.
  const completedActivities = (plan?.weeks ?? [])
    .flatMap((w) => w.activities)
    .filter((a) => a.status === "complete");
  const minutesByCompetency = new Map<string, number>();
  for (const a of completedActivities) {
    minutesByCompetency.set(
      a.competencyId,
      (minutesByCompetency.get(a.competencyId) ?? 0) + a.minutes,
    );
  }
  const effortByCompetency = [...minutesByCompetency.entries()]
    .map(([id, minutes]) => ({
      label: byCompetency.get(id) ?? id,
      value: minutes,
      hint: formatMinutes(minutes),
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  const minutesByFormat = new Map<ResourceModality, number>();
  for (const a of completedActivities) {
    minutesByFormat.set(a.modality, (minutesByFormat.get(a.modality) ?? 0) + a.minutes);
  }
  const effortByFormat = [...minutesByFormat.entries()]
    .map(([modality, minutes]) => ({
      label: MODALITY_LABELS[modality] ?? modality,
      value: minutes,
      hint: formatMinutes(minutes),
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  // Level movement, as one series per competency across shared attempt axes.
  // Oldest attempt first, so the plot reads left to right as time.
  const runs = [...state.assessments].reverse();
  const attemptDates = runs.map((r) => r.createdAt.slice(0, 10));
  const measuredIds = [...new Set(runs.flatMap((r) => r.results.map((x) => x.competencyId)))];
  const trend = measuredIds
    .map((id) => ({
      id,
      name: byCompetency.get(id) ?? id,
      points: runs.map(
        (run) => run.results.find((r) => r.competencyId === id)?.measuredLevel ?? null,
      ),
    }))
    // A competency measured once has no trend to show; it belongs on the
    // Competencies tab, not on a chart about movement.
    .filter((s) => s.points.filter(Boolean).length > 1);

  // Started but not finished — the one bit of "what next" that the plan page
  // does not surface, because it is about resources rather than the schedule.
  const unfinished = Object.entries(state.resourceProgress)
    .filter(([, p]) => p.percent > 0 && p.percent < 100)
    .map(([id, p]) => ({ resource: byResource.get(id), percent: p.percent, at: p.lastAt }))
    .filter((x): x is { resource: NonNullable<typeof x.resource>; percent: number; at: string } =>
      Boolean(x.resource),
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 4);

  const nothingYet = state.assessments.length === 0 && !plan;

  // v2.0 C-33: one list in priority order — next activity, skills waiting to
  // be measured, the manager's request.
  const toMeasure = (profile?.lines ?? []).filter((l) => l.required && (l.tier !== "verified" || l.remeasureDue));
  const asked = requests.filter((r) => r.personId === user.id && r.status === "open");
  const skillName = (id: string) => profile?.lines.find((l) => l.skillId === id)?.skillName ?? byCompetency.get(id) ?? id;
  const priorities: { key: string; icon: React.ReactNode; title: string; detail: string; href: string; action: string }[] = [];
  if (plan && step.href) {
    priorities.push({ key: "next", icon: <ArrowRight size={16} />, title: step.title ?? "Your next activity", detail: "Next in your plan", href: step.href, action: "Continue" });
  }
  if (toMeasure.length) {
    priorities.push({
      key: "measure",
      icon: <Target size={16} />,
      title: `${toMeasure.length} skill${toMeasure.length === 1 ? "" : "s"} waiting to be measured`,
      detail: toMeasure.slice(0, 4).map((l) => `${l.skillName}${l.remeasureDue ? " (due again)" : ""}`).join(" · "),
      href: toMeasure.some((l) => l.remeasureDue) && !toMeasure.some((l) => !l.remeasureDue) ? "/assessments?scope=due" : "/assessments",
      action: "Measure",
    });
  }
  for (const r of asked) {
    priorities.push({
      key: r.id,
      icon: <UserCheck size={16} />,
      title: `${r.managerName} asked you to measure ${r.skillIds.map(skillName).join(", ")}`,
      detail: r.note || "Your manager would like a verified level.",
      href: r.skillIds.length === 1 ? `/assessments?skill=${r.skillIds[0]}` : "/assessments",
      action: "Start",
    });
  }

  /* ------------------------- the landing overview ------------------------- */

  // Learning hours this calendar year: all credited learning time (plan
  // activities, library, SCORM, Tempo), not the time spent in assessments.
  const year = today.slice(0, 4);
  const yearMinutes = Math.max(
    0,
    Object.entries(activity).filter(([d]) => d.startsWith(year)).reduce((sum, [, m]) => sum + m, 0) -
      state.assessments.filter((r) => r.createdAt.startsWith(year)).reduce((sum, r) => sum + (r.minutes ?? 0), 0),
  );
  const yearHours = Math.round((yearMinutes / 60) * 10) / 10;

  // Governance (mandatory) courses: completed of those in the library.
  const governance = resources.filter((r) => r.governance);
  const finished = new Set([
    ...state.completed.map((c) => c.resourceId),
    ...Object.entries(state.resourceProgress).filter(([, p]) => p.percent >= 100).map(([id]) => id),
    ...state.assigned.filter((a) => a.status === "complete").map((a) => a.resourceId),
  ]);
  const governanceDone = governance.filter((r) => finished.has(r.id)).length;
  const governancePct = governance.length ? Math.round((governanceDone / governance.length) * 100) : 0;

  // Key skills: the role's skills, the level evidence puts them at, and how
  // far that has moved since they were first measured (e.g. after a course).
  const firstMeasured = new Map<string, number>();
  for (const run of [...state.assessments].reverse()) {
    for (const r of run.results) if (!firstMeasured.has(r.competencyId)) firstMeasured.set(r.competencyId, r.measuredLevel);
  }
  const keySkills = (profile?.lines ?? [])
    .filter((l) => l.required)
    .map((l) => {
      const level = l.level && (l.tier === "verified" || l.tier === "validated") ? (l.level as ProficiencyLevel) : undefined;
      const first = firstMeasured.get(l.skillId);
      return { id: l.skillId, name: l.skillName, level, target: (l.target ?? undefined) as ProficiencyLevel | undefined, moved: level && first ? level - first : 0 };
    });

  // Learning pathways: each active plan, towards the role it was built for.
  const roleName = profile?.role?.name;
  const pathways = state.plans
    .filter((p) => p.status === "active")
    .map((p) => {
      const pr = planProgress(p);
      return { id: p.id, title: roleName ? `Pathway to ${roleName}` : p.title, subtitle: roleName ? p.title : undefined, ...pr };
    });

  return (
    <Page className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pt-1">
        <h1 className="text-balance">
          {greeting()}, <span className="text-brand-strong">{user.name.split(" ")[0]}</span>
        </h1>
        {plan ? (
          <LinkButton href={step.href} className="shrink-0">
            Continue learning <ArrowRight size={15} />
          </LinkButton>
        ) : null}
      </div>

      {priorities.length ? (
        <ul className="card divide-y divide-line" aria-label="Today, in priority order">
          {priorities.map((p) => (
            <li key={p.key} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
              <span className="text-brand">{p.icon}</span>
              <span className="min-w-0 flex-1 basis-60">
                <span className="block font-medium">{p.title}</span>
                <span className="block truncate text-sm text-muted">{p.detail}</span>
              </span>
              <LinkButton size="sm" variant="secondary" href={p.href}>{p.action}</LinkButton>
            </li>
          ))}
        </ul>
      ) : null}

      {/* ── At a glance: hours, governance, skills, pathways ─────────── */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card p-5">
          <Metric label={`Learning hours in ${year}`} value={yearHours} unit={yearHours === 1 ? "hour" : "hours"} hint={formatMinutes(yearMinutes)} />
        </div>
        <div className="card flex items-center gap-4 p-5">
          <ProgressRing value={governancePct} size={64} label="Governance courses completed">
            <span className="tnum text-label font-semibold">{governancePct}%</span>
          </ProgressRing>
          <Metric
            label="Governance courses"
            value={governance.length ? `${governanceDone} of ${governance.length}` : "—"}
            hint={governance.length ? `${governancePct}% complete` : "None set yet"}
          />
        </div>
      </div>

      {keySkills.length ? (
        <Section title="Your key skills" description={roleName ? `What a ${roleName} needs, and where your assessment puts you.` : undefined}>
          <ul className="card divide-y divide-rule-soft">
            {keySkills.map((k) => (
              <li key={k.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-center">
                <span className="min-w-0 font-medium">{k.name}</span>
                <ProficiencyMeter current={k.level} target={k.target} showLabels={false} size="sm" />
                <span className="flex items-center gap-2 text-label text-muted sm:justify-end">
                  {k.level ? <span className="tnum font-semibold text-fg">P{k.level}</span> : <span>Not measured</span>}
                  {k.target ? <span>/ target P{k.target}</span> : null}
                  {k.moved > 0 ? <span className="rounded-full bg-success-soft px-2 py-0.5 font-semibold text-success">▲ {k.moved}</span> : null}
                  {k.moved < 0 ? <span className="rounded-full bg-warning-soft px-2 py-0.5 font-semibold text-warning">▼ {-k.moved}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Learning pathways">
        {pathways.length ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {pathways.map((p) => (
              <Link key={p.id} href="/plans" className="card block p-5 transition-colors hover:bg-sunken">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate font-semibold">{p.title}</span>
                  <span className="tnum shrink-0 text-support font-semibold">{p.percent}%</span>
                </div>
                {p.subtitle ? <p className="mt-0.5 truncate text-label text-muted">{p.subtitle}</p> : null}
                <Progress value={p.percent} className="mt-3" label={`${p.title} progress`} />
                <p className="mt-2 text-label text-muted">{p.complete} of {p.total} activities</p>
              </Link>
            ))}
          </div>
        ) : (
          <div className="card flex flex-wrap items-center justify-between gap-3 p-5">
            <span className="text-support text-muted">No active pathway yet. Build one from your assessment result.</span>
            <LinkButton size="sm" variant="secondary" href="/plans">Build my plan</LinkButton>
          </div>
        )}
      </Section>

      {nothingYet ? (
        <EmptyState
          title="Nothing measured yet"
          description="Your assessment sets the baseline everything here is built from. Once you have taken it, this page tracks how your effort is actually going."
          action={
            <LinkButton href="/assessments">
              Take my assessment <ArrowRight size={15} />
            </LinkButton>
          }
        />
      ) : (
        <>
          {/* ── The four numbers that describe the effort ─────────────── */}
          <div className="card grid grid-cols-2 gap-x-6 gap-y-6 p-5 sm:grid-cols-4 sm:p-6">
            <Metric
              label="This week"
              value={formatMinutes(weekMinutes)}
              hint={targetPerWeek ? `${pacePercent}% of your ${formatMinutes(targetPerWeek)} target` : "No target set"}
              tone={targetPerWeek && pacePercent < 60 ? "warning" : "default"}
            />
            <Metric
              label="Streak"
              value={currentStreak}
              unit={currentStreak === 1 ? "day" : "days"}
              hint={`${days.length} active ${days.length === 1 ? "day" : "days"} all told`}
            />
            <Metric
              label="Time invested"
              value={formatMinutes(totalMinutes)}
              hint={`${completedActivities.length} activities finished`}
            />
            <Metric
              label="Journey"
              value={progress ? `${progress.percent}%` : "—"}
              hint={
                plan
                  ? `Week ${Math.min(currentWeek(plan), plan.weeks.length)} of ${plan.weeks.length}`
                  : "No active plan"
              }
            />
          </div>

          {/* ── Pace ──────────────────────────────────────────────────── */}
          <Section
            title="Your pace"
            description="Minutes a day over the last fortnight, and total minutes per week over the last six."
          >
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
              <div className="card min-w-0 p-5">
                <p className="eyebrow mb-3">Last 14 days</p>
                <ActivityStrip activity={activity} today={today} days={14} className="h-8" />
                <div className="mt-3 flex items-center justify-between text-label text-muted">
                  <span>
                    {days.filter((d) => d >= isoDaysAgo(today, 13)).length} of 14 days active
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Flame size={13} className={currentStreak > 0 ? "text-gold" : "text-subtle"} />
                    {currentStreak}-day streak
                  </span>
                </div>

                {weekBuckets.some((m) => m > 0) ? (
                  <div className="mt-5 border-t border-line pt-4">
                    <p className="eyebrow mb-2">Minutes per week</p>
                    <Sparkline points={weekBuckets} width={520} height={56} tone="brand" />
                  </div>
                ) : null}
              </div>

              <div className="card flex flex-col items-center justify-center gap-3 p-5">
                <ProgressRing value={progress?.percent ?? 0} size={116} />
                <p className="text-center text-label text-muted">
                  {progress
                    ? `${progress.complete} of ${progress.total} activities`
                    : "No active plan"}
                </p>
              </div>
            </div>
          </Section>

          {/* ── Where the effort went ─────────────────────────────────── */}
          {effortByCompetency.length || effortByFormat.length ? (
            <Section
              title="Where your time went"
              description="Across everything you have completed in this journey."
            >
              <div className="grid gap-4 lg:grid-cols-2">
                {effortByCompetency.length ? (
                  <div className="card p-5">
                    <p className="eyebrow mb-4">By competency</p>
                    <BarList items={effortByCompetency} />
                  </div>
                ) : null}
                {effortByFormat.length ? (
                  <div className="card p-5">
                    <p className="eyebrow mb-4">By format</p>
                    <BarList
                      items={effortByFormat.map((f) => ({ ...f, tone: "neutral" as const }))}
                    />
                  </div>
                ) : null}
              </div>
            </Section>
          ) : null}

          {/* ── Movement, where there is more than one measurement ────── */}
          {trend.length ? (
            <Section
              title="How your levels have moved"
              description={`Measured level at each of your ${attemptDates.length} attempts. All competencies on one scale, so you can see what is climbing and what has stalled.`}
            >
              <div className="card p-5 sm:p-6">
                <LevelTrend series={trend} attemptDates={attemptDates} />
              </div>
            </Section>
          ) : null}

          {/* ── In-flight items, if any ───────────────────────────────── */}
          {unfinished.length ? (
            <Section title="Picked up but not finished">
              <div className="card divide-y divide-rule-soft">
                {unfinished.map(({ resource, percent }) => (
                  <Link
                    key={resource.id}
                    href={`/learn/${resource.id}`}
                    className="flex items-center gap-4 p-4 transition-colors hover:bg-sunken"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-support font-medium">
                        {resource.title}
                      </span>
                      <span className="block truncate text-label text-muted">
                        {resource.provider} · {formatMinutes(resource.minutes)}
                      </span>
                    </span>
                    <span className="tnum shrink-0 text-label text-muted">{percent}%</span>
                    <ArrowRight size={15} className="shrink-0 text-subtle" />
                  </Link>
                ))}
              </div>
            </Section>
          ) : null}
        </>
      )}
    </Page>
  );
}

/** ISO date `n` days before `today`, for counting active days in a window. */
function isoDaysAgo(today: string, n: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
