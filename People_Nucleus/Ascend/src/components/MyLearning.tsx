"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import { ArrowRight, BookmarkX, CircleCheck, Compass, Route as RouteIcon } from "lucide-react";
import {
  Badge,
  Card,
  DueBadge,
  EmptyState,
  LearningRow,
  LinkButton,
  Progress,
  SaveButton,
  formatMinutes,
} from "./ui";
import type { AssignedItem, LearningPlan, Resource, ResourceProgress } from "@/lib/types";

type TabId = "continue" | "plans" | "assigned" | "saved" | "completed";

export function MyLearning({
  resources,
  progress,
  saved,
  assigned,
  completed,
  plans,
}: {
  resources: Resource[];
  progress: Record<string, ResourceProgress>;
  saved: string[];
  assigned: AssignedItem[];
  completed: { resourceId: string; completedAt: string; minutes: number }[];
  plans: LearningPlan[];
}) {
  const router = useRouter();

  /**
   * Land on the first tab that actually holds something. Opening on an empty
   * "Continue learning" while four other tabs have counts reads as a broken
   * page. Derived from props only, so it can run as a lazy initialiser.
   */
  const initialTab = (): TabId => {
    if (Object.values(progress).some((p) => p.percent > 0 && p.percent < 100)) return "continue";
    if (plans.some((p) => p.status === "active")) return "plans";
    if (assigned.some((a) => a.status !== "complete")) return "assigned";
    if (saved.length) return "saved";
    if (completed.length) return "completed";
    return "continue";
  };

  const [tab, setTab] = useState<TabId>(initialTab);
  const [savedIds, setSavedIds] = useState(saved);

  const byId = new Map(resources.map((r) => [r.id, r]));
  const href = (r: Resource) =>
    r.scormPackageId ? `/scorm/${r.scormPackageId}` : `/learn/${r.id}`;

  const continuing = Object.entries(progress)
    .filter(([, p]) => p.percent > 0 && p.percent < 100)
    .map(([id, p]) => ({ resource: byId.get(id), progress: p }))
    .filter((x): x is { resource: Resource; progress: ResourceProgress } => Boolean(x.resource))
    .sort((a, b) => b.progress.lastAt.localeCompare(a.progress.lastAt));

  const assignedOpen = assigned
    .filter((a) => a.status !== "complete")
    .map((a) => ({ ...a, resource: byId.get(a.resourceId) }))
    .filter((a) => a.resource)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));

  const savedItems = savedIds
    .map((id) => byId.get(id))
    .filter((r): r is Resource => Boolean(r));

  const activePlans = plans.filter((p) => p.status === "active");

  async function toggleSave(id: string) {
    setSavedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    await fetch("/api/library", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "toggle-save", resourceId: id }),
    }).catch(() => {});
    router.refresh();
  }

  const tabs: { id: TabId; label: string; count: number }[] = [
    { id: "continue", label: "Continue learning", count: continuing.length },
    { id: "plans", label: "Active plans", count: activePlans.length },
    { id: "assigned", label: "Assigned", count: assignedOpen.length },
    { id: "saved", label: "Saved", count: savedItems.length },
    { id: "completed", label: "Completed", count: completed.length },
  ];

  return (
    <div>
      {/* A segmented control rather than underlined tabs: each segment carries
          a live count, and the filled state matches every other "pressable"
          surface in the product. */}
      <div
        role="tablist"
        aria-label="My learning"
        className="scroll-x hide-scrollbar card inline-flex w-full gap-1 p-1.5 sm:w-auto"
      >
        {tabs.map((t) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.id)}
              className={clsx(
                "flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-pill px-3.5 py-2 text-support transition-colors",
                on
                  ? "bg-brand font-semibold text-onbrand shadow-sm"
                  : "font-medium text-muted hover:bg-sunken hover:text-fg",
              )}
            >
              {t.label}
              <span
                className={clsx(
                  "data rounded-pill px-1.5 py-[1px] text-label font-bold",
                  on ? "bg-white/20 text-onbrand" : "bg-sunken text-subtle",
                )}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" className="anim-fade pt-5">
        {tab === "continue" ? (
          continuing.length === 0 ? (
            <EmptyState
              title="Nothing in progress"
              description="Anything you start and don't finish appears here so you can pick it back up."
              action={
                <LinkButton href="/explore" variant="secondary">
                  <Compass size={15} /> Explore learning
                </LinkButton>
              }
            />
          ) : (
            <Card className="px-4 sm:px-5">
              <ul className="divide-y divide-rule-soft">
                {continuing.map(({ resource, progress: p }) => (
                  <li key={resource.id}>
                    <LearningRow
                      title={resource.title}
                      modality={resource.modality}
                      provider={resource.provider}
                      minutes={resource.minutes}
                      href={href(resource)}
                      progress={p.percent}
                      meta={<span className="text-subtle">last opened {p.lastAt}</span>}
                      actions={
                        <LinkButton href={href(resource)} size="sm" variant="secondary">
                          Resume
                        </LinkButton>
                      }
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )
        ) : null}

        {tab === "plans" ? (
          activePlans.length === 0 ? (
            <EmptyState
              icon={<RouteIcon size={18} />}
              title="No active learning plan"
              description="You haven't created a personalised learning journey yet."
              action={<LinkButton href="/plans">Build my learning plan</LinkButton>}
            />
          ) : (
            <div className="space-y-3">
              {activePlans.map((plan) => {
                const activities = plan.weeks.flatMap((w) => w.activities);
                const done = activities.filter((a) => a.status === "complete").length;
                const pct = activities.length ? Math.round((done / activities.length) * 100) : 0;
                const next = activities.find((a) => a.status !== "complete");
                return (
                  <Card key={plan.id} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <Link
                          href={`/plans/${plan.id}`}
                          className="text-heading hover:text-brand-strong"
                        >
                          {plan.title}
                        </Link>
                        <p className="mt-1.5 text-support text-muted">
                          <span className="data">{plan.weeks.length}</span> weeks
                          <span aria-hidden> · </span>deadline{" "}
                          <span className="tnum">{plan.intake.deadline}</span>
                          <span aria-hidden> · </span>
                          <span className="data">{plan.intake.minutesPerDay}</span> min/day
                        </p>
                      </div>
                      <LinkButton href={`/plans/${plan.id}`} size="sm" variant="secondary">
                        Open
                      </LinkButton>
                    </div>
                    <Progress value={pct} className="mt-4" label={`${plan.title} progress`} />
                    <p className="mt-2.5 text-support text-muted">
                      <span className="data font-semibold text-brand-strong">{pct}%</span> complete
                      {next ? (
                        <>
                          {" · next up: "}
                          <span className="text-fg">{next.title}</span>
                        </>
                      ) : null}
                    </p>
                  </Card>
                );
              })}
            </div>
          )
        ) : null}

        {tab === "assigned" ? (
          assignedOpen.length === 0 ? (
            <EmptyState
              icon={<CircleCheck size={18} />}
              title="Nothing assigned to you"
              description="Mandatory and manager-assigned learning appears here with its due date."
            />
          ) : (
            <Card className="px-4 sm:px-5">
              <ul className="divide-y divide-rule-soft">
                {assignedOpen.map((item) => (
                  <li key={item.resourceId}>
                    <LearningRow
                      title={item.resource!.title}
                      modality={item.resource!.modality}
                      provider={item.resource!.provider}
                      minutes={item.resource!.minutes}
                      href={href(item.resource!)}
                      progress={item.progress}
                      badges={<DueBadge dueAt={item.dueAt} />}
                      meta={<span className="text-subtle">assigned by {item.assignedBy}</span>}
                      actions={
                        <LinkButton href={href(item.resource!)} size="sm" variant="secondary">
                          {item.progress > 0 ? "Resume" : "Start"}
                        </LinkButton>
                      }
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )
        ) : null}

        {tab === "saved" ? (
          savedItems.length === 0 ? (
            <EmptyState
              icon={<BookmarkX size={18} />}
              title="Nothing saved yet"
              description="Save resources you want to come back to and they collect here."
              action={
                <LinkButton href="/explore" variant="secondary">
                  <Compass size={15} /> Explore learning
                </LinkButton>
              }
            />
          ) : (
            <Card className="px-4 sm:px-5">
              <ul className="divide-y divide-rule-soft">
                {savedItems.map((resource) => (
                  <li key={resource.id}>
                    <LearningRow
                      title={resource.title}
                      modality={resource.modality}
                      provider={resource.provider}
                      minutes={resource.minutes}
                      href={href(resource)}
                      actions={
                        <>
                          <SaveButton saved onToggle={() => void toggleSave(resource.id)} />
                          <LinkButton href={href(resource)} size="sm" variant="secondary">
                            Start
                          </LinkButton>
                        </>
                      }
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )
        ) : null}

        {tab === "completed" ? (
          completed.length === 0 ? (
            <EmptyState
              title="Nothing completed yet"
              description="Everything you finish is recorded here, including SCORM courses that report completion automatically."
              action={
                <LinkButton href="/explore" variant="secondary">
                  Find something to start
                </LinkButton>
              }
            />
          ) : (
            <Card className="px-4 sm:px-5">
              <ul className="divide-y divide-rule-soft">
                {completed.map((entry, i) => {
                  const resource = byId.get(entry.resourceId);
                  return (
                    <li key={`${entry.resourceId}-${entry.completedAt}-${i}`}>
                      <LearningRow
                        title={resource?.title ?? entry.resourceId}
                        modality={resource?.modality ?? "Course"}
                        provider={resource?.provider ?? "Internal"}
                        minutes={entry.minutes}
                        href={resource ? href(resource) : undefined}
                        badges={
                          <Badge tone="success" size="sm">
                            <CircleCheck size={9} /> Completed
                          </Badge>
                        }
                        meta={<span className="text-subtle">{entry.completedAt}</span>}
                        complete
                      />
                    </li>
                  );
                })}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule-soft py-3.5 text-support text-muted">
                <span><span className="data font-semibold text-fg">{completed.length}</span> items completed</span>
                <span className="tnum">
                  {formatMinutes(completed.reduce((s, c) => s + c.minutes, 0))} of learning time
                </span>
              </div>
            </Card>
          )
        ) : null}
      </div>
    </div>
  );
}
