import { AppShell } from "@/components/AppShell";
import { TempoPlayerProvider } from "@/components/tempo/TempoPlayer";
import { TempoChrome, TempoSpacer } from "@/components/tempo/TempoChrome";
import { getTempoSettings, getTempoTracks } from "@/lib/server/tempo";
import type { SearchEntry } from "@/components/AppShell";
import { agentAvailable } from "@/lib/agent";
import { fullCatalogue } from "@/lib/catalogue";
import { activePlan, currentWeek, notifications, planProgress } from "@/lib/derive";
import { getCompetencies, getResources, getScormPackages, getState } from "@/lib/store";
import { requireUser } from "@/lib/session";
import { MODALITY_LABELS } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function LearnerLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  const [state, competencies, resources, packages, tempoTracks, tempoSettings] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getResources(),
    getScormPackages(),
    getTempoTracks(),
    getTempoSettings(),
  ]);

  const catalogue = fullCatalogue(resources, packages);

  // The shell carries the learner's position in their journey, so no page is a
  // dead end and the multi-step journey reads as one continuous thing.
  const plan = activePlan(state);
  const journey = plan
    ? {
        planId: plan.id,
        title: plan.title,
        week: currentWeek(plan),
        totalWeeks: plan.weeks.length,
        percent: planProgress(plan).percent,
      }
    : undefined;

  const searchEntries: SearchEntry[] = [
    ...competencies.map((c) => ({
      id: c.id,
      kind: "competency" as const,
      title: c.name,
      subtitle: `${c.domain} · ${c.subSkills.length} sub-skills`,
      href: `/competencies/${c.id}`,
    })),
    ...catalogue.map((r) => ({
      id: r.id,
      kind: "resource" as const,
      title: r.title,
      subtitle: `${MODALITY_LABELS[r.modality]} · ${r.provider}`,
      href: r.scormPackageId ? `/scorm/${r.scormPackageId}` : `/learn/${r.id}`,
    })),
    ...state.plans.map((p) => ({
      id: p.id,
      kind: "plan" as const,
      title: p.title,
      subtitle: `${p.weeks.length} weeks · ${p.status}`,
      href: `/plans/${p.id}`,
    })),
    ...tempoTracks
      .filter((t) => !t.hidden)
      .map((t) => ({
        id: `tempo-${t.id}`,
        kind: "resource" as const,
        title: t.title,
        subtitle: `Tempo audio · ${t.author}`,
        href: "/tempo",
      })),
    { id: "tempo", kind: "page", title: "Tempo", subtitle: "Screen-free audio learning", href: "/tempo" },
    { id: "assessments", kind: "page", title: "Assessment", subtitle: "Measure where you stand", href: "/assessments" },
    { id: "plans", kind: "page", title: "My plan", subtitle: "Your personalised learning plan", href: "/plans" },
    { id: "profile", kind: "page", title: "My profile", subtitle: "Capability, goals and preferences", href: "/profile" },
    { id: "help", kind: "page", title: "Help", subtitle: "How the platform works", href: "/help" },
  ];

  // Manager screens appear when the people record lists direct reports (v2.0 §2).
  const { isManager: managerCheck } = await import("@/lib/skills/service");
  const { ensureSeeded } = await import("@/lib/skills/seed");
  const isManager = await ensureSeeded()
    .then(() => managerCheck(user.id))
    .catch(() => false);

  // The Tempo player wraps the whole learner area so a title keeps playing
  // across pages; its bar and overlays sit outside the shell's layout.
  return (
    <TempoPlayerProvider autoPauseMinutes={tempoSettings.autoPauseMinutes}>
    <AppShell
      learner={{
        name: user.name,
        initials: user.avatarInitials,
        role: state.profile.role || user.department,
        isAdmin: user.role === "admin",
        isManager,
      }}
      notifications={notifications(state, catalogue)}
      searchEntries={searchEntries}
      coachAvailable={agentAvailable()}
      journey={journey}
    >
      {children}
      <TempoSpacer />
    </AppShell>
    <TempoChrome />
    </TempoPlayerProvider>
  );
}
