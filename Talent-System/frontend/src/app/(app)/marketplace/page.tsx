"use client";

/**
 * Internal Talent Marketplace — Overview.
 *
 * The cockpit: how much internal talent is open to move, what internal
 * opportunities are open right now, and a way to seed the demo on a fresh
 * environment. From here you go into an opportunity (to see who inside fits) or
 * into the talent pool (to see where a person could go next).
 */
import * as React from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Store, Users, Compass, ArrowRight, Sparkles, Handshake, Repeat, GraduationCap,
  Briefcase, Loader2,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { marketplaceApi } from "@/lib/api";

const TYPE_META: Record<string, { label: string; icon: any; tone: string }> = {
  role: { label: "Role", icon: Briefcase, tone: "text-plum-500" },
  gig: { label: "Gig", icon: Sparkles, tone: "text-plum-500" },
  mentorship: { label: "Mentorship", icon: GraduationCap, tone: "text-emerald-500" },
  rotation: { label: "Rotation", icon: Repeat, tone: "text-amber-500" },
};

export default function MarketplaceOverviewPage() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["mkt-overview"],
    queryFn: () => marketplaceApi.overview(),
    refetchInterval: 8000,
  });

  const seed = useMutation({
    mutationFn: () => marketplaceApi.seed(),
    onSuccess: (r: any) => {
      toast.success(`Seeded ${r.employees} employees and ${r.opportunities_total} opportunities.`);
      qc.invalidateQueries({ queryKey: ["mkt-overview"] });
    },
    onError: (e: any) => toast.error(e.message || "Seeding failed"),
  });

  const stats = q.data?.stats;
  const opps = q.data?.opportunities ?? [];
  const empty = !q.isLoading && stats?.employees === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Talent Marketplace"
        actions={
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/marketplace/talent"><Users className="mr-1.5 h-4 w-4" />Talent pool</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/marketplace/opportunities"><Compass className="mr-1.5 h-4 w-4" />Opportunities</Link>
            </Button>
          </div>
        }
      />

      {empty ? (
        <Card className="flex flex-col items-center justify-center gap-3 p-10 text-center">
          <Store className="h-8 w-8 text-muted-foreground" />
          <div>
            <p className="font-medium">Your marketplace is empty</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Seed a demo workforce and a set of internal opportunities to explore matching.
            </p>
          </div>
          <Button onClick={() => seed.mutate()} disabled={seed.isPending}>
            {seed.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
            Seed demo data
          </Button>
        </Card>
      ) : (
        <>
          <div className="grid auto-rows-fr grid-cols-2 gap-3 lg:grid-cols-4">
            {q.isLoading ? (
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)
            ) : (
              <>
                <StatCard label="Open to move" value={stats?.open_to_move ?? 0} icon={Users} tone="#B5195A"
                  hint={`of ${stats?.employees ?? 0} in the talent pool`}
                  explain="Employees who have marked themselves open to a new internal role — your ready-to-move internal talent pool." />
                <StatCard label="Open opportunities" value={stats?.opportunities_open ?? 0} icon={Compass} tone="#7E3C9E"
                  explain="Internal roles currently posted to the marketplace for employees to apply to." />
                <StatCard label="Expressions of interest" value={stats?.applications ?? 0} icon={Handshake} tone="#C77D0E"
                  explain="Total applications employees have submitted to open internal opportunities." />
                <StatCard label="Internal placements" value={stats?.placements ?? 0} icon={Sparkles} tone="#1E9E64"
                  explain="People successfully moved into a new role through the internal marketplace." />
              </>
            )}
          </div>

          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Open opportunities</h2>
            <Link href="/marketplace/opportunities" className="text-xs font-medium text-brand hover:underline">
              View all
            </Link>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {q.isLoading
              ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-40" />)
              : opps.map((o: any) => <OpportunityCard key={o.opportunity_id} o={o} />)}
            {!q.isLoading && opps.length === 0 && (
              <Card className="p-6 text-sm text-muted-foreground">
                No open opportunities yet. <Link href="/marketplace/opportunities" className="text-brand hover:underline">Post one.</Link>
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function OpportunityCard({ o }: { o: any }) {
  const meta = TYPE_META[o.type] ?? TYPE_META.role;
  const Icon = meta.icon;
  const top = (o.matches ?? [])[0];
  return (
    <Link href={`/marketplace/opportunities/${o.opportunity_id}`}>
      <Card className="hover-lift group h-full p-4">
        <div className="flex items-center justify-between">
          <Badge variant="muted" className="gap-1">
            <Icon className={`h-3 w-3 ${meta.tone}`} />{meta.label}
          </Badge>
          {o.commitment && <span className="text-xs text-muted-foreground">{o.commitment}</span>}
        </div>
        <p className="mt-2.5 font-medium leading-snug text-foreground">{o.title}</p>
        <p className="text-xs text-muted-foreground">{o.department || "—"}</p>
        <div className="mt-3 flex flex-wrap gap-1">
          {(o.required_skills ?? []).slice(0, 4).map((s: string) => (
            <span key={s} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{s}</span>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5">
          <span className="text-xs text-muted-foreground">
            {top ? <><span className="font-medium text-foreground">{o.match_count ?? o.matches?.length}</span> internal matches</> : "No matches yet"}
          </span>
          <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </div>
      </Card>
    </Link>
  );
}
