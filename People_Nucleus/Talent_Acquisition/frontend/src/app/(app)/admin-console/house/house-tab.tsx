"use client";

/**
 * Admin Console → Nucleus House: the whole system at a glance.
 *
 *   1. one sentence of status, with the four counts and what they mean
 *   2. right now: which assistants are busy and on what, which are free and
 *      when they next check, and which can't work or need a look
 *   3. people: who acted in the last 24 hours, by role, and who is active now
 *   4. the house: each room is an area of Nucleus. Open a room for its
 *      assistants, its people and what happened there; open an assistant for
 *      everything about it.
 *
 * The full log (every action by everyone) and the attention list live on the
 * Logs page. Data: GET /admin/house, every 10 s (every 4 s while one is busy).
 */
import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, CalendarClock, Cog, HelpCircle, ListChecks, Play, Power, RefreshCw, ScrollText, Users,
} from "lucide-react";
import { toast } from "sonner";
import { adminConsoleApi, agentsApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ProblemCallout, TechnicalDetails } from "@/components/activity/parts";
import { GLOW, STATUS, StatusBadge, StatusIcon, When, ago } from "@/components/activity/status";
import { Trail } from "@/components/activity/trail";
import type { AgentHealth, AgentStatus, Brief, HouseData, Room, RoleCount } from "@/components/activity/types";
import { HouseScene } from "./house-scene";

const ORDER: AgentStatus[] = ["working", "ready", "needs_attention", "unavailable"];

export function NucleusHouseTab() {
  const houseQ = useQuery({
    queryKey: ["admin-house"],
    queryFn: () => adminConsoleApi.house() as Promise<HouseData>,
    refetchInterval: (q) => ((q.state.data as HouseData | undefined)?.agents.some((a) => a.busy) ? 4_000 : 10_000),
    refetchOnWindowFocus: true,
  });
  const [room, setRoom] = React.useState<string | null>(null);
  const [agentId, setAgentId] = React.useState<string | null>(null);
  const data = houseQ.data;

  if (houseQ.isLoading) return <HouseSkeleton />;
  if (!data) {
    return (
      <div className="rounded-2xl border border-border bg-card p-8 text-center">
        <p className="font-medium">The house couldn&apos;t be loaded.</p>
        <p className="mt-1 text-sm text-muted-foreground">Check your connection, then try again.</p>
        <Button className="mt-4" variant="outline" onClick={() => houseQ.refetch()}><RefreshCw className="h-4 w-4" /> Try again</Button>
      </div>
    );
  }

  const s = data.summary;
  const overall: AgentStatus = s.unavailable ? "unavailable" : s.needs_attention ? "needs_attention" : "ready";
  const stale = Date.now() - new Date(data.updated_at).getTime() > 120_000;
  const openRoom = data.rooms.find((r) => r.key === room) || null;
  const openAgent = data.agents.find((a) => a.id === agentId) || null;
  const roomName = (k: string) => data.rooms.find((r) => r.key === k)?.name || "";

  return (
    <div className="space-y-6">
      {/* 1. one sentence of status */}
      <section aria-labelledby="nh-status" className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-2xl">
          <h2 id="nh-status" className="font-heading text-xl font-bold leading-snug text-foreground sm:text-2xl">
            {headline(data)}
          </h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {ORDER.map((st) => (
              <span key={st} className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium",
                s[st] ? cn(STATUS[st].bg, STATUS[st].text) : "bg-muted text-muted-foreground")}>
                <StatusIcon status={st} className="h-3.5 w-3.5" /> {s[st]} {STATUS[st].label.toLowerCase()}
              </span>
            ))}
            <Legend />
          </div>
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
          <span className={cn(stale && "text-[hsl(var(--warning))]")}>
            {houseQ.isError ? `Couldn't refresh. Showing data from ${ago(data.updated_at)}.` : <>Live · updated <When iso={data.updated_at} /></>}
          </span>
          <Button size="icon-sm" variant="outline" aria-label="Refresh now" onClick={() => houseQ.refetch()} disabled={houseQ.isFetching}>
            <RefreshCw className={cn("h-4 w-4", houseQ.isFetching && "motion-safe:animate-spin")} />
          </Button>
        </div>
      </section>

      {/* 2. right now */}
      <RightNow agents={data.agents} roomName={roomName} onOpen={setAgentId} />

      {/* 3. people */}
      <PeopleStrip people={data.people} roomName={roomName} />

      {/* 4. the house */}
      <section aria-labelledby="nh-house">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="nh-house" className="font-heading text-base font-bold">The house</h3>
          <p className="text-sm text-muted-foreground">Click a room for its people and activity, or an assistant for everything about it.</p>
        </div>
        <div className="hidden overflow-hidden rounded-[28px] shadow-sm ring-1 ring-border md:block">
          <HouseScene rooms={data.rooms} agents={data.agents} selected={room} onOpen={setRoom} onOpenAgent={setAgentId} overall={overall} />
        </div>
        <RoomList rooms={data.rooms} agents={data.agents} onOpen={setRoom} />
      </section>

      <RoomDrawer room={openRoom} data={data} onClose={() => setRoom(null)} onOpenAgent={setAgentId} />
      <AgentDrawer agent={openAgent} roomName={roomName} onClose={() => setAgentId(null)} />
    </div>
  );
}

function headline(d: HouseData) {
  const s = d.summary;
  const busy = d.agents.filter((a) => a.busy).length;
  const bad = s.needs_attention + s.unavailable;
  const busyText = busy ? `${busy} ${busy === 1 ? "assistant is" : "assistants are"} busy right now` : "No assistant is busy right now";
  if (!bad) return `${busyText}. All ${s.total} are working properly.`;
  const parts = [
    s.needs_attention && `${s.needs_attention} need${s.needs_attention === 1 ? "s" : ""} a look`,
    s.unavailable && `${s.unavailable} can't work`,
  ].filter(Boolean).join(" and ");
  return `${busyText}. ${parts.charAt(0).toUpperCase()}${parts.slice(1)}.`;
}

/** Re-render every second so "busy for 12 seconds" and "next check in" count. */
function useNow(ms = 1000) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

function duration(fromMs: number, toMs: number) {
  const s = Math.max(0, Math.round((toMs - fromMs) / 1000));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.round(m / 60);
  return `${h} hour${h === 1 ? "" : "s"}`;
}

function nextCheck(a: AgentHealth, now: number) {
  if (!a.enabled) return "Switched off";
  if (!a.next_run_at) return a.runs_every_seconds ? `Checks every ${a.runs_every}` : "Starts when it receives work";
  const due = new Date(a.next_run_at).getTime();
  return due <= now ? "Due to check for work now" : `Next check in ${duration(now, due)}`;
}

function RightNow({ agents, roomName, onOpen }: {
  agents: AgentHealth[]; roomName: (k: string) => string; onOpen: (id: string) => void;
}) {
  const now = useNow();
  const busy = agents.filter((a) => a.busy);
  const free = agents.filter((a) => !a.busy && a.status === "ready");
  const trouble = agents.filter((a) => !a.busy && a.status !== "ready");
  return (
    <section aria-labelledby="nh-now" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="nh-now" className="font-heading text-base font-bold">Right now</h3>
        <p className="text-sm text-muted-foreground">What each assistant is doing. Click one for everything about it.</p>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Column title="Busy" count={busy.length} status="working"
          empty="No assistant is busy. Each one checks for work on its own timer.">
          {busy.map((a) => (
            <AgentRow key={a.id} a={a} onOpen={onOpen} room={roomName(a.room)}>
              <p className="text-sm font-medium text-foreground">{a.current_task?.task}</p>
              {a.current_task?.step && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">Now: {a.current_task.step}</p>}
              {a.current_task?.started_at && (
                <p className="mt-1 text-xs text-muted-foreground">Busy for {duration(new Date(a.current_task.started_at).getTime(), now)}</p>
              )}
            </AgentRow>
          ))}
        </Column>
        <Column title="Free" count={free.length} status="ready" empty="No assistant is free right now.">
          {free.map((a) => (
            <AgentRow key={a.id} a={a} onOpen={onOpen} room={roomName(a.room)}>
              <p className="text-sm text-muted-foreground">{nextCheck(a, now)}</p>
              {a.last_run && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">Last run <When iso={a.last_run.at} />: {a.last_run.result}</p>}
            </AgentRow>
          ))}
        </Column>
        <Column title="Can't work or needs a look" count={trouble.length} status="needs_attention"
          empty="Nothing. Every assistant is free or busy.">
          {trouble.map((a) => (
            <AgentRow key={a.id} a={a} onOpen={onOpen} room={roomName(a.room)}>
              <p className="line-clamp-2 text-sm text-foreground">{a.status_sentence}</p>
              {a.problems[0] && <p className="mt-0.5 text-xs text-muted-foreground">Who: {a.problems[0].who_label}</p>}
            </AgentRow>
          ))}
        </Column>
      </div>
    </section>
  );
}

function Column({ title, count, status, empty, children }: {
  title: string; count: number; status: AgentStatus; empty: string; children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <h4 className={cn("flex items-center gap-1.5 text-sm font-semibold", count ? STATUS[status].text : "text-muted-foreground")}>
        <StatusIcon status={status} className="h-4 w-4" /> {title} <span className="font-normal text-muted-foreground">({count})</span>
      </h4>
      {count ? <ul className="mt-2 space-y-2">{children}</ul> : <p className="mt-2 rounded-xl bg-muted/50 p-3 text-sm text-muted-foreground">{empty}</p>}
    </div>
  );
}

function AgentRow({ a, room, onOpen, children }: { a: AgentHealth; room: string; onOpen: (id: string) => void; children: React.ReactNode }) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(a.id)}
        className={cn(
          "group w-full rounded-xl border border-border bg-background p-3 text-left transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          a.busy && "border-primary/30 bg-primary/[0.04]",
        )}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">{a.plain_name}</p>
            <p className="truncate text-xs text-muted-foreground">{room}</p>
          </div>
          <StatusBadge status={a.status} off={!a.enabled} />
        </div>
        <div className="mt-2">{children}</div>
      </button>
    </li>
  );
}

function PeopleStrip({ people, roomName }: { people: HouseData["people"]; roomName: (k: string) => string }) {
  return (
    <section aria-labelledby="nh-people" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="nh-people" className="flex items-center gap-2 font-heading text-base font-bold"><Users className="h-4 w-4" aria-hidden /> People in the last 24 hours</h3>
        <Link href="/logs" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
          Every action in Logs <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {people.actions} action{people.actions === 1 ? "" : "s"} by people, including {people.sign_ins} sign-in{people.sign_ins === 1 ? "" : "s"}.
      </p>
      <RoleChips groups={people.by_role} className="mt-3" />
      <div className="mt-4">
        <h4 className="text-sm font-semibold">Active in the last 15 minutes</h4>
        {people.active_now.length ? (
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {people.active_now.map((p) => (
              <li key={p.name} className="rounded-xl bg-muted/50 p-3">
                <BriefLine b={p} extra={p.room ? roomName(p.room) : undefined} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">Nobody has done anything in the last 15 minutes.</p>
        )}
      </div>
    </section>
  );
}

function RoleChips({ groups, className }: { groups: RoleCount[]; className?: string }) {
  if (!groups.length) return <p className={cn("text-sm text-muted-foreground", className)}>Nobody yet.</p>;
  return (
    <ul className={cn("flex flex-wrap gap-2", className)}>
      {groups.map((g) => (
        <li key={g.role} className="rounded-full bg-muted px-3 py-1.5 text-sm">
          <span className="font-semibold">{g.label}</span>
          <span className="text-muted-foreground">: {g.people} {g.people === 1 ? "person" : "people"}, {g.actions} action{g.actions === 1 ? "" : "s"}</span>
        </li>
      ))}
    </ul>
  );
}

function BriefLine({ b, extra }: { b: Brief; extra?: string }) {
  return (
    <div className="min-w-0 text-sm">
      <p className="truncate"><span className="font-semibold">{b.name}</span>{b.role_label && <span className="text-muted-foreground"> · {b.role_label}</span>}</p>
      <p className={cn("line-clamp-2", b.outcome === "failed" ? "text-danger" : "text-foreground")}>{b.message}</p>
      <p className="mt-0.5 text-xs text-muted-foreground"><When iso={b.at} />{extra ? ` · ${extra}` : ""}</p>
    </div>
  );
}

function Legend() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <HelpCircle className="h-4 w-4" /> What these mean
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-3 text-sm">
        {ORDER.map((st) => (
          <div key={st}>
            <StatusBadge status={st} />
            <p className="mt-1 text-muted-foreground">{STATUS[st].meaning}</p>
          </div>
        ))}
        <p className="border-t border-border pt-2 text-muted-foreground">
          An assistant can be available while one of its tasks failed. Both are shown.
        </p>
      </PopoverContent>
    </Popover>
  );
}

/** Phones: the house as a list of rooms, top floor first. */
function RoomList({ rooms, agents, onOpen }: { rooms: Room[]; agents: AgentHealth[]; onOpen: (k: string) => void }) {
  const byId = new Map(agents.map((a) => [a.id, a]));
  return (
    <ul className="space-y-2 md:hidden">
      {[...rooms].sort((a, b) => b.floor - a.floor).map((r) => {
        const ags = r.agents.map((id) => byId.get(id)).filter(Boolean) as AgentHealth[];
        const off = ags.length > 0 && ags.every((a) => !a.enabled);
        const busy = ags.find((a) => a.busy);
        const light = !ags.length ? (r.last_24h.failed ? GLOW.needs_attention : "#E9C48F") : off ? GLOW.off : GLOW[r.status];
        return (
          <li key={r.key}>
            <button onClick={() => onOpen(r.key)}
              className="flex w-full items-center gap-3 rounded-xl border border-border bg-card p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ background: light }} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{r.name}</span>
                <span className="block truncate text-sm text-muted-foreground">
                  {busy ? `Busy: ${busy.current_task?.task}` : <>
                    {r.people.total ? `${r.people.total} ${r.people.total === 1 ? "person" : "people"} · ` : ""}{r.last_24h.events} today
                    {r.last_24h.failed ? ` · ${r.last_24h.failed} failed` : ""}</>}
                </span>
              </span>
              {ags.length > 0 && <StatusBadge status={r.status} off={off} />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function RoomDrawer({ room, data, onClose, onOpenAgent }: {
  room: Room | null; data: HouseData; onClose: () => void; onOpenAgent: (id: string) => void;
}) {
  const agents = room ? data.agents.filter((a) => a.room === room.key) : [];
  return (
    <Sheet open={!!room} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto p-0 sm:max-w-xl">
        {room && (
          <div className="space-y-6 p-5 sm:p-6">
            <SheetHeader className="space-y-1 text-left">
              <SheetTitle className="font-heading text-xl">{room.name}</SheetTitle>
              <SheetDescription>{room.about}</SheetDescription>
              <p className="text-xs text-muted-foreground">Covers: {room.area_labels.join(", ")}</p>
            </SheetHeader>

            <section aria-labelledby="rd-agents">
              <h4 id="rd-agents" className="text-sm font-semibold">Assistants here</h4>
              {agents.length ? (
                <ul className="mt-2 space-y-2">
                  {agents.map((a) => (
                    <AgentRow key={a.id} a={a} onOpen={onOpenAgent} room={a.area_label}>
                      <p className="text-sm text-foreground">{a.busy ? `Busy: ${a.current_task?.task}` : a.status_sentence}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{a.what_it_does}</p>
                    </AgentRow>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">No assistant works here. Everything in this room is done by people.</p>
              )}
            </section>

            <section aria-labelledby="rd-people">
              <h4 id="rd-people" className="text-sm font-semibold">People here in the last 24 hours</h4>
              <RoleChips groups={room.people.by_role} className="mt-2" />
              {room.people.who.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {room.people.who.map((b) => <li key={b.name} className="rounded-xl bg-muted/50 p-3"><BriefLine b={b} /></li>)}
                </ul>
              )}
            </section>

            <Trail areas={data.areas} agents={data.agents} room={room.key} compact />
            <Button asChild variant="outline" className="w-full">
              <Link href={`/logs?room=${room.key}`}><ScrollText className="h-4 w-4" /> Open this room in Logs</Link>
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** Everything about one assistant. */
function AgentDrawer({ agent: a, roomName, onClose }: { agent: AgentHealth | null; roomName: (k: string) => string; onClose: () => void }) {
  const now = useNow();
  const qc = useQueryClient();
  const [confirmOff, setConfirmOff] = React.useState(false);
  const run = useMutation({
    mutationFn: (id: string) => agentsApi.runNow(id),
    onSuccess: () => { toast.success(`${a?.plain_name} ran`); qc.invalidateQueries({ queryKey: ["admin-house"] }); qc.invalidateQueries({ queryKey: ["admin-activity"] }); },
    onError: () => toast.error(`${a?.plain_name} couldn't run. Try again, or tell IT support.`),
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) => agentsApi.toggle(v.id, v.enabled),
    onSuccess: (_d, v) => { toast.success(`${a?.plain_name} switched ${v.enabled ? "on" : "off"}`); qc.invalidateQueries({ queryKey: ["admin-house"] }); },
    onError: () => toast.error("That didn't save. Try again."),
  });
  const guide = a && "steps" in a.guide ? a.guide : null;
  const t = a?.today;
  return (
    <Sheet open={!!a} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto p-0 sm:max-w-xl">
        {a && (
          <div className="space-y-6 p-5 sm:p-6">
            <SheetHeader className="space-y-1.5 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="font-heading text-xl">{a.plain_name}</SheetTitle>
                <StatusBadge status={a.status} off={!a.enabled} />
              </div>
              <SheetDescription>{roomName(a.room)} · {a.area_label}</SheetDescription>
              <p className="text-sm font-medium text-foreground">{a.status_sentence}</p>
            </SheetHeader>

            {a.busy && a.current_task && (
              <section className="rounded-xl border-l-4 border-primary bg-primary/[0.06] px-4 py-3" aria-live="polite">
                <p className="text-xs font-semibold text-primary">Busy right now</p>
                <p className="mt-0.5 font-semibold">{a.current_task.task}</p>
                {a.current_task.step && <p className="mt-1 text-sm text-muted-foreground">Latest step: {a.current_task.step}</p>}
                {a.current_task.started_at && <p className="mt-1 text-xs text-muted-foreground">Started <When iso={a.current_task.started_at} />, busy for {duration(new Date(a.current_task.started_at).getTime(), now)}</p>}
              </section>
            )}

            <section aria-labelledby="ad-what">
              <h4 id="ad-what" className="text-sm font-semibold">What it does</h4>
              <p className="mt-1 text-sm text-foreground">{a.what_it_does}</p>
              {a.description && a.description !== a.what_it_does && <p className="mt-1.5 text-sm text-muted-foreground">{a.description}</p>}
            </section>

            {guide && (
              <section aria-labelledby="ad-how">
                <h4 id="ad-how" className="flex items-center gap-1.5 text-sm font-semibold"><ListChecks className="h-4 w-4" aria-hidden /> How it works, step by step</h4>
                <ol className="mt-2 space-y-1.5">
                  {guide.steps.map((step, i) => (
                    <li key={i} className="flex gap-2.5 text-sm">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{i + 1}</span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            <section aria-labelledby="ad-when" className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-muted/50 p-3">
                <h4 id="ad-when" className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><CalendarClock className="h-3.5 w-3.5" aria-hidden /> When it runs</h4>
                <p className="mt-1 text-sm">{guide?.trigger || `Every ${a.runs_every}.`}</p>
                <p className="mt-1 text-sm text-muted-foreground">{a.runs_every_seconds ? `Every ${a.runs_every}. ` : ""}{nextCheck(a, now)}.</p>
              </div>
              <div className="rounded-xl bg-muted/50 p-3">
                <h4 className="text-xs font-semibold text-muted-foreground">Last run</h4>
                {a.last_run ? (
                  <>
                    <p className="mt-1 text-sm">{a.last_run.result}</p>
                    <p className="mt-1 text-xs text-muted-foreground"><When iso={a.last_run.at} />, took {a.last_run.took_seconds < 1 ? "under a second" : `${Math.round(a.last_run.took_seconds)} s`}</p>
                  </>
                ) : <p className="mt-1 text-sm text-muted-foreground">It hasn&apos;t run yet.</p>}
              </div>
            </section>

            {guide && (
              <section className="grid gap-3 sm:grid-cols-2">
                <Chips title="What it needs" items={guide.needs} />
                <Chips title="What it changes in Nucleus" items={guide.changes} />
              </section>
            )}

            <section aria-labelledby="ad-numbers">
              <h4 id="ad-numbers" className="text-sm font-semibold">Numbers</h4>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
                {[["Done today", t?.done], ["Failed today", t?.failed], ["To review", t?.needs_review]].map(([l, v]) => (
                  <div key={l as string} className="flex flex-col-reverse rounded-xl bg-muted/50 p-2.5">
                    <dt className="text-xs text-muted-foreground">{l as string}</dt>
                    <dd className="font-heading text-xl font-bold">{(v as number) ?? 0}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">
                All time: {a.lifetime.runs} runs, {a.lifetime.actions} things done, {a.lifetime.errors} errors.
                {a.last_completed_task && <> Last completed task <When iso={a.last_completed_task.at} />: {a.last_completed_task.summary}</>}
              </p>
            </section>

            {a.problems.length > 0 && (
              <section aria-labelledby="ad-problems" className="space-y-3">
                <h4 id="ad-problems" className="text-sm font-semibold">Problems</h4>
                {a.problems.map((p) => <ProblemCallout key={p.id} p={p} />)}
              </section>
            )}

            <section aria-labelledby="ad-recent">
              <div className="flex items-baseline justify-between gap-2">
                <h4 id="ad-recent" className="text-sm font-semibold">Its latest tasks</h4>
                <Link href={`/logs?agent=${a.id}`} className="text-xs font-medium text-primary hover:underline">Full log</Link>
              </div>
              {a.recent.length ? (
                <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
                  {a.recent.map((r, i) => (
                    <li key={i} className="flex items-start gap-2 px-3 py-2 text-sm">
                      <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full",
                        r.outcome === "failed" ? "bg-danger" : r.outcome === "needs_review" ? "bg-warning" : r.outcome === "done" ? "bg-success" : "bg-muted-foreground/40")} aria-hidden />
                      <span className="min-w-0 flex-1 break-words">{r.message}</span>
                      <When iso={r.at} className="shrink-0 text-xs text-muted-foreground" />
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-1 text-sm text-muted-foreground">Nothing yet.</p>}
            </section>

            <footer className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
              {a.enabled ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => run.mutate(a.id)} loading={run.isPending} disabled={a.busy}>
                    <Play className="h-3.5 w-3.5" /> {a.busy ? "Busy" : "Run now"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirmOff(true)}>
                    <Power className="h-3.5 w-3.5" /> Switch off
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={() => toggle.mutate({ id: a.id, enabled: true })} loading={toggle.isPending}>
                  <Power className="h-3.5 w-3.5" /> Switch on
                </Button>
              )}
              <Link href="/agents" className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                <Cog className="h-3.5 w-3.5" aria-hidden /> Settings
              </Link>
            </footer>
            <TechnicalDetails title="Technical status (for support)" tech={{
              agent_id: a.id, message: JSON.stringify(a.technical), at: a.last_checked_at, reference: a.id,
            }} />

            <Dialog open={confirmOff} onOpenChange={setConfirmOff}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Switch off the {a.plain_name}?</DialogTitle>
                  <DialogDescription>
                    It stops doing its work until someone switches it back on. Nothing it already did is undone.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setConfirmOff(false)}>Keep it on</Button>
                  <Button variant="destructive" loading={toggle.isPending}
                    onClick={() => toggle.mutate({ id: a.id, enabled: false }, { onSettled: () => setConfirmOff(false) })}>Switch off</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Chips({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="rounded-xl bg-muted/50 p-3">
      <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {items.map((x) => <li key={x} className="rounded-full bg-background px-2.5 py-1 text-xs ring-1 ring-border">{x}</li>)}
      </ul>
    </div>
  );
}

function HouseSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading the house">
      <Skeleton className="h-8 w-2/3 max-w-xl" />
      <div className="flex gap-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-7 w-28 rounded-full" />)}</div>
      <Skeleton className="h-48 w-full rounded-2xl" />
      <Skeleton className="aspect-[1200/840] w-full rounded-[28px]" />
    </div>
  );
}
