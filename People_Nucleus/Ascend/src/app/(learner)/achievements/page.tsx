import clsx from "clsx";
import { Award, Check, GraduationCap, Lock, Route as RouteIcon, Target, TrendingUp } from "lucide-react";
import {
  Badge,
  Card,
  EmptyState,
  LinkButton,
  PageHeader,
  Progress,
  SectionHeader,
  Stat,
  formatMinutes,
} from "@/components/ui";
import { achievements, streak } from "@/lib/derive";
import { getCompetencies, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";

export const metadata = { title: "Achievements" };

const KIND_ICON = {
  competency: Target,
  plan: RouteIcon,
  assessment: TrendingUp,
  milestone: Award,
  course: GraduationCap,
} as const;

export default async function AchievementsPage() {
  const user = await requireUser();
  const [state, competencies] = await Promise.all([getState(user.id), getCompetencies()]);
  const items = achievements(state, competencies);
  const earned = items.filter((i) => i.earned);
  const pending = items.filter((i) => !i.earned);

  const totalMinutes = state.completed.reduce((s, c) => s + c.minutes, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Achievements"
        description="A record of capability built and work completed. Everything here is earned from measured evidence — nothing is awarded for logging in."
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <Stat label="Earned" value={earned.length} unit={`of ${items.length}`} />
          <Progress
            value={(earned.length / Math.max(1, items.length)) * 100}
            size="sm"
            className="mt-3"
            tone="gold"
            label="Achievements earned"
          />
        </Card>
        <Card className="p-5">
          <Stat
            label="Competencies at level"
            value={Object.keys(state.levels).length}
            hint="Measured through assessment"
          />
        </Card>
        <Card className="p-5">
          <Stat
            label="Learning time"
            value={Math.floor(totalMinutes / 60)}
            unit={`h ${totalMinutes % 60}m`}
            hint={`${state.completed.length} items completed`}
          />
        </Card>
        <Card className="p-5">
          <Stat
            label="Learning points"
            value={state.profile.points.toLocaleString()}
            hint={`${streak(state.activity)}-day current streak`}
          />
        </Card>
      </div>

      {earned.length === 0 ? (
        <EmptyState
          icon={<Award size={18} />}
          title="Nothing earned yet"
          description="Achievements come from measured competency levels, completed journeys and verified learning time. Take an assessment to get the first one on the board."
          action={<LinkButton href="/assessments">Start an assessment</LinkButton>}
        />
      ) : (
        <section>
          <SectionHeader title="Earned" description={`${earned.length} achievements on your record.`} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {earned.map((item) => {
              const Icon = KIND_ICON[item.kind];
              return (
                <Card key={item.id} variant="gold" className="flex gap-4 p-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gold text-white shadow-sm">
                    <Icon size={19} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-support font-semibold leading-snug">{item.title}</p>
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-gold text-white">
                        <Check size={10} strokeWidth={3} />
                      </span>
                    </div>
                    <p className="mt-1.5 text-support leading-relaxed text-muted">{item.detail}</p>
                    {item.at ? (
                      <p className="tnum mt-2 text-label text-subtle">{item.at.slice(0, 10)}</p>
                    ) : null}
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      {pending.length ? (
        <section>
          <SectionHeader
            title="In progress"
            description="What you are working towards, and exactly how far along you are."
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {pending.map((item) => {
              const Icon = KIND_ICON[item.kind];
              return (
                <Card key={item.id} variant="flat" className="flex gap-4 p-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface text-subtle shadow-[inset_0_0_0_1px_var(--rule)]">
                    <Icon size={19} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-support font-semibold leading-snug text-muted">
                        {item.title}
                      </p>
                      <Lock size={12} className="mt-1 shrink-0 text-subtle" />
                    </div>
                    <p className="mt-1.5 text-support leading-relaxed text-subtle">{item.detail}</p>
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      ) : null}

      <Card className="p-5 sm:p-6">
        <p className="eyebrow mb-2.5">How achievements work</p>
        <p className="max-w-3xl text-support leading-relaxed text-muted">
          Competency achievements record a level measured by assessment. Journey achievements are
          earned by completing every activity in a plan. Improvement achievements require two
          assessments of the same competency with a higher second result. Time and streak milestones
          count verified learning time only — including SCORM courses that reported completion
          through the run-time.
        </p>
      </Card>
    </div>
  );
}
