import Link from "next/link";
import {
  Compass,
  Gauge,
  PackageOpen,
  Route as RouteIcon,
  Settings2,
  Sparkles,
  Target,
} from "lucide-react";
import { Card, LinkButton, PageHeader, SectionHeader } from "@/components/ui";
import { agentAvailable } from "@/lib/agent";

export const metadata = { title: "Help" };

const STEPS = [
  {
    icon: Target,
    title: "Choose what to develop",
    body: "Pick one or more functional competencies from the framework your L&D team maintains. You can pick several, but a journey is usually stronger when it is focused.",
  },
  {
    icon: Gauge,
    title: "Take a short assessment",
    body: "Four adaptive questions per competency. Get one right and the next is harder; get one wrong and it steps back. There is no pass mark — the point is an accurate starting point.",
  },
  {
    icon: Sparkles,
    title: "Read your diagnosis",
    body: "You get a measured level, the sub-skills you handled well, and the ones that need work. The level comes entirely from how you answer — there is no self-rating.",
  },
  {
    icon: RouteIcon,
    title: "Set your goal and get a journey",
    body: "Tell your coach the deadline, how many minutes a day you can genuinely protect, and what this is for. It builds a week-by-week journey in three acts: build the foundation, apply the skill, demonstrate it.",
  },
  {
    icon: Compass,
    title: "Learn, and let it adapt",
    body: "Work through the activities. When you move faster than planned, foundational content is reduced and harder work added. When a course score comes back below the mastery threshold, practice is added rather than moving on.",
  },
];

const FAQ = [
  {
    q: "Why can't I build a plan without an assessment?",
    a: "Because a plan is only as good as the level it starts from. The platform never asks you to rate yourself — it measures you from the assessment and builds the plan from that. The API rejects a plan request for a competency your latest assessment did not cover.",
  },
  {
    q: "What does the level number actually mean?",
    a: "Levels run from 1 (Foundational) to 5 (Expert), and each one has a written behavioural descriptor in the framework. Your level is difficulty-weighted: handling a level-5 scenario counts far more than getting several level-1 questions right.",
  },
  {
    q: "What if my deadline is not realistic?",
    a: "Your coach will say so. It sizes the measured gap against the framework's benchmark hours, compares that to the time you actually have, and if it does not fit it marks the journey 'not feasible', builds the highest-value part that does fit, and gives you three costed options: narrow the scope, extend the timeline, or raise your daily commitment.",
  },
  {
    q: "Can it recommend a course that doesn't exist?",
    a: "No. Your coach can only schedule items from the approved catalogue, referenced by id. Anything it proposes outside that is dropped, and if too much of a plan is unresolvable the whole thing is rejected and the rule-based planner runs instead.",
  },
  {
    q: "Does my progress in a SCORM course get tracked?",
    a: "Yes — properly. The platform implements the SCORM 1.2 and SCORM 2004 run-time APIs, so completion, score, bookmark and suspend data all report back. When a course reports completion, the matching activity in your journey closes automatically.",
  },
  {
    q: "Who can see my notes and results?",
    a: "Your notes are yours. Your measured levels and completion record sit on your learning record in the normal way for a corporate LMS — talk to your L&D team about how your organisation uses them.",
  },
];

export default function HelpPage() {
  const coachLive = agentAvailable();

  return (
    <div className="space-y-8">
      <PageHeader
        title="How Ascend works"
        description="A short guide to the platform, the assessment, and what your learning coach can and cannot do."
        actions={
          <LinkButton href="/assessments">
            <Sparkles size={15} /> Build a learning plan
          </LinkButton>
        }
      />

      <section>
        <SectionHeader title="The journey, end to end" />
        <ol className="space-y-3">
          {STEPS.map((step, i) => {
            const Icon = step.icon;
            return (
              <li key={step.title}>
                <Card className="flex gap-4 p-4 sm:p-5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
                    <Icon size={17} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-body font-medium">
                      <span className="tnum mr-2 text-subtle">{i + 1}.</span>
                      {step.title}
                    </p>
                    <p className="mt-1.5 text-support leading-relaxed text-muted">{step.body}</p>
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
      </section>

      <section>
        <SectionHeader title="Common questions" />
        <div className="space-y-3">
          {FAQ.map((item) => (
            <details key={item.q} className="group">
              <Card className="p-4 sm:p-5">
                <summary className="cursor-pointer list-none text-body font-medium marker:hidden">
                  <span className="flex items-center justify-between gap-3">
                    {item.q}
                    <span
                      aria-hidden
                      className="shrink-0 text-subtle transition-transform group-open:rotate-45"
                    >
                      +
                    </span>
                  </span>
                </summary>
                <p className="mt-3 text-support leading-relaxed text-muted">{item.a}</p>
              </Card>
            </details>
          ))}
        </div>
      </section>

      <section>
        <SectionHeader title="About your learning coach" />
        <Card variant="ai" className="p-5">
          <p className="text-support leading-relaxed">
            Your coach is {coachLive ? "connected and running on Claude" : "not connected yet"}. It
            can see your measured levels, your journey and your progress, and it answers from those
            rather than from generic advice.
          </p>
          <p className="mt-3 text-support leading-relaxed text-muted">
            It will not invent a course, a provider or a statistic. If it does not have the
            information it will say what it would need. If you ask for something your journey cannot
            support, it will say so and tell you what it would change instead.
          </p>
          {!coachLive ? (
            <p className="mt-3 text-support text-muted">
              Assessments, journeys, the content library and SCORM tracking all work without it. An
              administrator can connect it by adding AWS credentials for Bedrock.
            </p>
          ) : null}
        </Card>
      </section>

      <section>
        <SectionHeader title="For administrators" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Card className="flex gap-3.5 p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-sunken text-muted">
              <Settings2 size={17} />
            </span>
            <div>
              <Link href="/admin" className="text-support font-medium hover:text-brand">
                Framework admin
              </Link>
              <p className="mt-1 text-support leading-relaxed text-muted">
                The competencies, level descriptors, benchmark hours and content catalogue are all
                editable data. Replace them with your own and every assessment and journey follows.
              </p>
            </div>
          </Card>
          <Card className="flex gap-3.5 p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-sunken text-muted">
              <PackageOpen size={17} />
            </span>
            <div>
              <Link href="/admin#scorm" className="text-support font-medium hover:text-brand">
                SCORM packages
              </Link>
              <p className="mt-1 text-support leading-relaxed text-muted">
                Upload a SCORM 1.2 or 2004 zip, map it to competencies, and it becomes schedulable
                content that reports completion back into learners&rsquo; journeys.
              </p>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
