import Link from "next/link";
import { notFound } from "next/navigation";
import clsx from "clsx";
import { ArrowLeft, ArrowRight, Check, Sparkles, TrendingUp } from "lucide-react";
import {
  Badge,
  Card,
  Chip,
  EmptyState,
  LearningRow,
  LinkButton,
  ProficiencyMeter,
  Progress,
  SectionHeader,
  Sparkline,
} from "@/components/ui";
import { fullCatalogue } from "@/lib/catalogue";
import { competencyViews } from "@/lib/derive";
import { getCompetencies, getResources, getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";
import { PROFICIENCY_LABELS } from "@/lib/types";
import { LEVELS, MAX_LEVEL } from "@/lib/types";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const competency = (await getCompetencies()).find((c) => c.id === id);
  return { title: competency?.name ?? "Competency" };
}

export default async function CompetencyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const [state, competencies, resources, packages] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getResources(),
    getScormPackages(),
  ]);

  const competency = competencies.find((c) => c.id === id);
  if (!competency) notFound();

  const catalogue = fullCatalogue(resources, packages);
  const view = competencyViews(state, competencies, catalogue).find((v) => v.competency.id === id)!;
  const related = catalogue
    .filter((r) => r.competencyIds.includes(id))
    .sort((a, b) => b.quality - a.quality);

  const history = state.assessments
    .filter((run) => run.competencyIds.includes(id))
    .map((run) => ({
      at: run.createdAt.slice(0, 10),
      level: run.results.find((r) => r.competencyId === id)?.measuredLevel ?? 0,
    }))
    .reverse();

  const latestRun = state.assessments.find((run) => run.competencyIds.includes(id));
  const latest = latestRun?.results.find((r) => r.competencyId === id);

  const plan = view.planId ? state.plans.find((p) => p.id === view.planId) : undefined;

  return (
    <div className="space-y-7">
      <Link
        href="/competencies"
        className="inline-flex items-center gap-1.5 text-support text-muted hover:text-fg"
      >
        <ArrowLeft size={14} /> All competencies
      </Link>

      {/* ============================ Header ========================== */}
      <Card variant="raised" className="overflow-hidden">
        <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-10">
          <div className="min-w-0">
            <Badge tone="outline">{competency.domain}</Badge>
            <h1 className="mt-3 text-title leading-tight sm:text-display">{competency.name}</h1>
            <p className="mt-3 max-w-2xl text-body leading-relaxed text-muted">
              {competency.summary}
            </p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {competency.subSkills.map((s) => (
                <Chip key={s} as="span">
                  {s}
                </Chip>
              ))}
            </div>
            <p className="mt-4 text-support text-subtle">
              Core for {competency.criticalFor.join(", ")} · benchmark{" "}
              {competency.hoursPerLevel}h per level
            </p>
          </div>

          <div className="rounded-lg bg-surface-2 p-4 shadow-[inset_0_0_0_1px_var(--line)]">
            <ProficiencyMeter current={view.current} target={view.target} />
            {view.current ? (
              <>
                <p className="mt-4 text-support leading-relaxed text-muted">
                  {competency.levelDescriptors[String(view.current)]}
                </p>
                {view.target && view.target > view.current ? (
                  <div className="mt-4 border-t border-line pt-3">
                    <p className="eyebrow mb-1.5">Next level looks like</p>
                    <p className="text-support leading-relaxed">
                      {competency.levelDescriptors[String(Math.min(MAX_LEVEL, view.current + 1))]}
                    </p>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="mt-4 text-support leading-relaxed text-muted">
                No measurement on record. A short assessment sets your level and identifies which
                sub-skills to develop.
              </p>
            )}
            <LinkButton
              href={view.nextAction.href}
              block
              className="mt-4"
              variant={view.planId ? "secondary" : "primary"}
            >
              {view.nextAction.label} <ArrowRight size={15} />
            </LinkButton>
          </div>
        </div>

        {plan ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line bg-surface-2 px-5 py-3.5 sm:px-6">
            <span className="text-support text-muted">
              Active journey:{" "}
              <Link href={`/plans/${plan.id}`} className="font-medium text-fg hover:text-brand">
                {plan.title}
              </Link>
            </span>
            <div className="flex flex-1 items-center gap-3">
              <Progress value={view.progress} size="sm" className="max-w-40" label="Journey progress" />
              <span className="tnum text-label text-muted">{view.progress}%</span>
            </div>
          </div>
        ) : null}
      </Card>

      {/* ====================== Assessment detail ===================== */}
      {latest ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <Card className="p-5 sm:p-6">
            <SectionHeader
              title="What your assessment showed"
              description={latestRun ? `Measured on ${latestRun.createdAt.slice(0, 10)}` : undefined}
              level={3}
            />
            <p className="text-support leading-relaxed text-fg/85">{latest.narrative}</p>

            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              <div>
                <p className="eyebrow mb-2">Strengths</p>
                {latest.strengths.length ? (
                  <ul className="space-y-1.5">
                    {latest.strengths.map((s) => (
                      <li key={s} className="flex items-start gap-2 text-support">
                        <Check size={12} className="mt-[3px] shrink-0 text-success" /> {s}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-support text-subtle">None demonstrated at the levels tested.</p>
                )}
              </div>
              <div>
                <p className="eyebrow mb-2">Development areas</p>
                <ul className="space-y-1.5">
                  {latest.gaps.map((g) => (
                    <li key={g} className="flex items-start gap-2 text-support text-muted">
                      <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-brand" /> {g}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2">
              <TrendingUp size={13} className="text-subtle" />
              <span className="eyebrow">Level over time</span>
            </div>
            {history.length > 1 ? (
              <>
                <Sparkline points={history.map((h) => h.level)} width={260} height={54} />
                <table className="mt-3 w-full text-label">
                  <caption className="sr-only">Measured level by assessment date</caption>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.at} className="border-t border-line">
                        <td className="py-1.5 text-muted">{h.at}</td>
                        <td className="py-1.5 text-right font-medium">
                          {PROFICIENCY_LABELS[h.level as 1]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <p className="text-support leading-relaxed text-muted">
                One measurement on record. Re-assess after your journey to see movement here.
              </p>
            )}
            <LinkButton
              href={`/journey?competency=${competency.id}`}
              variant="secondary"
              size="sm"
              block
              className="mt-4"
            >
              Re-assess this competency
            </LinkButton>
          </Card>
        </div>
      ) : null}

      {/* ====================== Level descriptors ===================== */}
      <section>
        <SectionHeader
          title="What each level means"
          description="The behaviours the framework expects at each level. Your assessment measures against these."
        />
        <Card className="overflow-hidden">
          <ol>
            {LEVELS.map((level) => {
              const isCurrent = view.current === level;
              const isTarget = view.target === level;
              return (
                <li
                  key={level}
                  className={clsx(
                    "flex gap-4 border-b border-line p-4 last:border-0",
                    isCurrent ? "bg-brand-soft" : isTarget ? "bg-surface-2" : "",
                  )}
                >
                  <span
                    className={clsx(
                      "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-label font-semibold",
                      isCurrent
                        ? "bg-brand text-onbrand"
                        : level <= (view.current ?? 0)
                          ? "bg-level-4 text-white"
                          : "bg-sunken text-subtle",
                    )}
                  >
                    {level}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-support font-medium">{PROFICIENCY_LABELS[level]}</p>
                      {isCurrent ? <Badge tone="brand" size="sm">You are here</Badge> : null}
                      {isTarget && !isCurrent ? <Badge tone="outline" size="sm">Your target</Badge> : null}
                    </div>
                    <p className="mt-1 text-support leading-relaxed text-muted">
                      {competency.levelDescriptors[String(level)]}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
      </section>

      {/* ========================== Resources ========================= */}
      <section>
        <SectionHeader
          title="Learning for this competency"
          description={`${related.length} approved resources, ordered by editorial quality and fit to your level.`}
          action={
            <Link
              href={`/explore?competency=${competency.id}`}
              className="inline-flex items-center gap-1 text-support font-medium text-brand hover:underline"
            >
              Open in Explore <ArrowRight size={13} />
            </Link>
          }
        />
        {related.length === 0 ? (
          <EmptyState
            compact
            title="No content mapped yet"
            description="An administrator can map resources to this competency in Framework admin."
          />
        ) : (
          <Card className="px-4">
            <ul className="divide-y divide-rule-soft">
              {related.slice(0, 8).map((r) => {
                const fits =
                  view.current !== undefined &&
                  r.levelBand[0] <= view.current + 1 &&
                  r.levelBand[1] >= view.current;
                return (
                  <li key={r.id}>
                    <LearningRow
                      title={r.title}
                      modality={r.modality}
                      provider={r.provider}
                      minutes={r.minutes}
                      href={r.scormPackageId ? `/scorm/${r.scormPackageId}` : `/learn/${r.id}`}
                      badges={
                        <>
                          {fits ? (
                            <Badge tone="ai" size="sm">
                              <Sparkles size={9} /> Fits your level
                            </Badge>
                          ) : null}
                          {r.internal ? <Badge tone="brand" size="sm">Internal</Badge> : null}
                        </>
                      }
                      meta={
                        <span className="text-subtle">
                          Levels {r.levelBand[0]}–{r.levelBand[1]}
                        </span>
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </section>
    </div>
  );
}
