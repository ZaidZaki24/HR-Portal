"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Award,
  Briefcase,
  Building2,
  CalendarDays,
  Check,
  MapPin,
  Pencil,
  Target,
  UserCog,
  X,
} from "lucide-react";
import {
  ActivityStrip,
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  Field,
  Input,
  LinkButton,
  PillGroup,
  Progress,
  ProficiencyMeter,
  SectionHeader,
  Stat,
  Textarea,
  formatMinutes,
  useToast,
} from "./ui";
import { MODALITY_LABELS, PROFICIENCY_LABELS } from "@/lib/types";
import type {
  Achievement,
  Competency,
  LearnerProfile,
  LearningPlan,
  ProficiencyLevel,
  ResourceModality,
} from "@/lib/types";
import type { CompetencyView } from "@/lib/derive";

const FORMAT_OPTIONS: { value: ResourceModality; label: string }[] = [
  { value: "Interactive", label: "Interactive" },
  { value: "Video", label: "Video" },
  { value: "Article", label: "Reading" },
  { value: "Course", label: "Courses" },
  { value: "Practice", label: "Practice" },
  { value: "Book", label: "Books" },
  { value: "Coaching", label: "Coaching" },
  { value: "SCORM", label: "SCORM courses" },
  { value: "On-the-job", label: "On-the-job" },
];

export function ProfileView({
  profile,
  views,
  plan,
  achievements,
  activity,
  today,
  completedCount,
  totalMinutes,
  assessmentCount,
  developmentAreas,
  completion,
}: {
  profile: LearnerProfile;
  views: CompetencyView[];
  plan?: LearningPlan;
  achievements: Achievement[];
  activity: Record<string, number>;
  today: string;
  completedCount: number;
  totalMinutes: number;
  assessmentCount: number;
  developmentAreas: { competency: Competency; areas: string[] }[];
  completion: { percent: number; missing: { label: string; href: string }[] };
}) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({
    name: profile.name,
    role: profile.role,
    department: profile.department,
    organisation: profile.organisation,
    location: profile.location,
    manager: profile.manager,
    overview: profile.overview,
  });
  const [preferences, setPreferences] = useState<ResourceModality[]>(profile.preferences);

  const measured = views.filter((v) => v.current !== undefined);
  const earned = achievements.filter((a) => a.earned);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch("/api/state", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profile: { ...draft, preferences } }),
      });
      if (!res.ok) throw new Error();
      toast.push({ tone: "success", title: "Profile updated" });
      setEditing(false);
      router.refresh();
    } catch {
      toast.push({ tone: "error", title: "Couldn't save", body: "Please try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-7">
      {/* ============================ Header ========================== */}
      <Card variant="raised" className="overflow-hidden">
        <div className="flex flex-wrap items-start gap-5 p-5 sm:p-6">
          <Avatar initials={profile.avatarInitials} size={64} />
          <div className="min-w-0 flex-1">
            {editing ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name" htmlFor="p-name">
                  <Input
                    id="p-name"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </Field>
                <Field label="Role" htmlFor="p-role">
                  <Input
                    id="p-role"
                    value={draft.role}
                    onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                  />
                </Field>
                <Field label="Department" htmlFor="p-dept">
                  <Input
                    id="p-dept"
                    value={draft.department}
                    onChange={(e) => setDraft({ ...draft, department: e.target.value })}
                  />
                </Field>
                <Field label="Organisation" htmlFor="p-org">
                  <Input
                    id="p-org"
                    value={draft.organisation}
                    onChange={(e) => setDraft({ ...draft, organisation: e.target.value })}
                  />
                </Field>
                <Field label="Location" htmlFor="p-loc">
                  <Input
                    id="p-loc"
                    value={draft.location}
                    onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                  />
                </Field>
                <Field label="Manager" htmlFor="p-mgr">
                  <Input
                    id="p-mgr"
                    value={draft.manager}
                    onChange={(e) => setDraft({ ...draft, manager: e.target.value })}
                  />
                </Field>
              </div>
            ) : (
              <>
                <h1 className="text-title leading-tight sm:text-display">{profile.name}</h1>
                <p className="mt-1 text-body text-muted">{profile.role}</p>
                <div className="mt-3.5 flex flex-wrap gap-x-5 gap-y-1.5 text-support text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Briefcase size={12.5} className="text-subtle" /> {profile.department}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 size={12.5} className="text-subtle" /> {profile.organisation}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin size={12.5} className="text-subtle" /> {profile.location}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <UserCog size={12.5} className="text-subtle" /> Reports to {profile.manager}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays size={12.5} className="text-subtle" /> Since{" "}
                    {profile.joinedAt.slice(0, 4)}
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="flex shrink-0 gap-2">
            {editing ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                  <X size={14} /> Cancel
                </Button>
                <Button size="sm" onClick={() => void save()} loading={busy}>
                  <Check size={14} /> Save
                </Button>
              </>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                <Pencil size={14} /> Edit profile
              </Button>
            )}
          </div>
        </div>

        {/* Profile completion */}
        <div className="border-t border-line bg-surface-2 px-5 py-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="text-support text-muted">
              Profile{" "}
              <span className="tnum font-semibold text-fg">{completion.percent}% complete</span>
            </span>
            <Progress
              value={completion.percent}
              size="sm"
              className="max-w-48"
              tone={completion.percent === 100 ? "success" : "brand"}
              label="Profile completion"
            />
            {completion.missing.length ? (
              <div className="flex flex-wrap gap-1.5">
                {completion.missing.slice(0, 3).map((m) => (
                  <Link
                    key={m.label}
                    href={m.href}
                    className="rounded-full bg-surface px-2.5 py-1 text-label text-muted shadow-[inset_0_0_0_1px_var(--line)] hover:text-fg"
                  >
                    {m.label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </Card>

      {/* ========================= Quick stats ======================== */}
      <div className="grid gap-4 sm:grid-cols-4">
        <Card className="p-4">
          <Stat label="Competencies measured" value={measured.length} unit={`of ${views.length}`} />
        </Card>
        <Card className="p-4">
          <Stat
            label="Learning time"
            value={Math.floor(totalMinutes / 60)}
            unit={`h ${totalMinutes % 60}m`}
            hint={`${completedCount} items completed`}
          />
        </Card>
        <Card className="p-4">
          <Stat label="Assessments" value={assessmentCount} hint="On your record" />
        </Card>
        <Card className="p-4">
          <Stat label="Achievements" value={earned.length} hint={`${achievements.length} available`} />
        </Card>
      </div>

      <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-7">
          {/* ------------------ Professional overview -------------- */}
          <section>
            <SectionHeader
              title="Professional overview"
              description="A short summary of your role and what you are building towards. Your coach reads it."
            />
            <Card className="p-5">
              {editing ? (
                <Textarea
                  rows={4}
                  value={draft.overview}
                  onChange={(e) => setDraft({ ...draft, overview: e.target.value })}
                  placeholder="e.g. I lead learning and development for Jazz, focusing on functional capability across commercial and delivery teams. I'm building depth in stakeholder management ahead of a broader remit next year."
                  aria-label="Professional overview"
                />
              ) : profile.overview.trim() ? (
                <p className="text-support leading-relaxed">{profile.overview}</p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-support text-muted">
                    No overview yet. Two sentences is enough — your role, and what you are working
                    towards.
                  </p>
                  <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                    Add overview
                  </Button>
                </div>
              )}
            </Card>
          </section>

          {/* --------------------- Current capability -------------- */}
          <section>
            <SectionHeader
              title="Current capability"
              description="Measured proficiency across the functional competency framework."
              action={
                <Link
                  href="/competencies"
                  className="text-support font-medium text-brand hover:underline"
                >
                  All competencies
                </Link>
              }
            />
            {measured.length === 0 ? (
              <EmptyState
                compact
                icon={<Target size={18} />}
                title="No capability measured yet"
                description="Take an assessment and your measured levels appear here."
                action={<LinkButton href="/assessments" size="sm">Start an assessment</LinkButton>}
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {measured.map((view) => (
                  <Card key={view.competency.id} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <Link
                        href={`/competencies/${view.competency.id}`}
                        className="text-support font-medium leading-snug hover:text-brand"
                      >
                        {view.competency.name}
                      </Link>
                      <Badge tone="outline" size="sm">
                        {PROFICIENCY_LABELS[view.current as ProficiencyLevel]}
                      </Badge>
                    </div>
                    <ProficiencyMeter
                      current={view.current}
                      target={view.target}
                      showLabels={false}
                      className="mt-3"
                      size="sm"
                    />
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* ------------------ Development areas ------------------ */}
          <section>
            <SectionHeader
              title="Personalised development areas"
              description="The specific sub-skills your assessments identified, not generic advice."
            />
            {developmentAreas.length === 0 ? (
              <EmptyState
                compact
                title="Nothing identified yet"
                description="Development areas come from assessment results."
              />
            ) : (
              <div className="space-y-3">
                {developmentAreas.map(({ competency, areas }) => (
                  <Card key={competency.id} className="p-4">
                    <Link
                      href={`/competencies/${competency.id}`}
                      className="text-support font-medium hover:text-brand"
                    >
                      {competency.name}
                    </Link>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {areas.map((area) => (
                        <Chip key={area} as="span">
                          {area}
                        </Chip>
                      ))}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* --------------------- Certifications ------------------ */}
          <section>
            <SectionHeader
              title="Certifications"
              description="Formal certifications recorded against your profile."
            />
            <EmptyState
              compact
              icon={<Award size={18} />}
              title="No certifications recorded"
              description="Certifications are added by your L&D team once awarding-body records are integrated. Completed SCORM courses and journeys appear under Achievements in the meantime."
              action={
                <LinkButton href="/achievements" size="sm" variant="secondary">
                  View achievements
                </LinkButton>
              }
            />
          </section>
        </div>

        {/* ---------------------------- Rail --------------------------- */}
        <aside className="space-y-5">
          <Card className="p-5">
            <p className="eyebrow mb-3">Learning activity</p>
            <ActivityStrip activity={activity} today={today} days={14} />
            <p className="mt-3 text-label text-muted">
              Last 14 days · {formatMinutes(Object.values(activity).reduce((s, m) => s + m, 0))}{" "}
              recorded in total
            </p>
          </Card>

          <Card className="p-5">
            <p className="eyebrow mb-3">Learning goals</p>
            {plan ? (
              <>
                <Link
                  href={`/plans/${plan.id}`}
                  className="text-support font-medium hover:text-brand"
                >
                  {plan.title}
                </Link>
                <p className="mt-1.5 text-support leading-relaxed text-muted">
                  {plan.intake.motivation || "No objective stated."}
                </p>
                <dl className="mt-3.5 space-y-1.5 text-label">
                  <div className="flex justify-between">
                    <dt className="text-muted">Deadline</dt>
                    <dd className="tnum font-medium">{plan.intake.deadline}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted">Daily commitment</dt>
                    <dd className="tnum font-medium">{plan.intake.minutesPerDay} min</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted">Days per week</dt>
                    <dd className="tnum font-medium">{plan.intake.daysPerWeek}</dd>
                  </div>
                </dl>
              </>
            ) : (
              <>
                <p className="text-support leading-relaxed text-muted">
                  No active journey. Your goals, deadline and daily commitment appear here once you
                  build one.
                </p>
                <LinkButton href="/assessments" size="sm" block className="mt-3">
                  Set a learning goal
                </LinkButton>
              </>
            )}
          </Card>

          <Card className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <p className="eyebrow">Learning preferences</p>
              {!editing ? (
                <button
                  onClick={() => setEditing(true)}
                  className="text-label font-medium text-brand hover:underline"
                >
                  Edit
                </button>
              ) : null}
            </div>
            {editing ? (
              <PillGroup
                label="Preferred formats"
                options={FORMAT_OPTIONS}
                values={preferences}
                onChange={setPreferences}
              />
            ) : preferences.length ? (
              <div className="flex flex-wrap gap-1.5">
                {preferences.map((p) => (
                  <Chip key={p} as="span">
                    {MODALITY_LABELS[p]}
                  </Chip>
                ))}
              </div>
            ) : (
              <p className="text-support text-muted">
                None set. Preferences weight what your coach selects.
              </p>
            )}
            <p className="mt-3 text-label leading-relaxed text-subtle">
              Default session length: {profile.defaultMinutesPerDay} minutes a day.
            </p>
          </Card>

          <Card className="p-5">
            <p className="eyebrow mb-3">Recent achievements</p>
            {earned.length === 0 ? (
              <p className="text-support text-muted">Nothing earned yet.</p>
            ) : (
              <ul className="space-y-2.5">
                {earned.slice(0, 4).map((a) => (
                  <li key={a.id} className="flex items-start gap-2.5">
                    <Check size={13} className="mt-0.5 shrink-0 text-success" />
                    <span className="min-w-0">
                      <span className="block truncate text-support font-medium">{a.title}</span>
                      <span className="block text-label text-muted">{a.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link
              href="/achievements"
              className="mt-3.5 inline-block text-label font-medium text-brand hover:underline"
            >
              All achievements →
            </Link>
          </Card>

        </aside>
      </div>
    </div>
  );
}
