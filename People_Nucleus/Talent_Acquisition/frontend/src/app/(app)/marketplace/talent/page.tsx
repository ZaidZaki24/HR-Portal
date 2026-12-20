"use client";

/**
 * Marketplace — Talent Pool.
 *
 * A clean candidate-card grid: every employee with a talent profile, their fit,
 * skills and availability, and an AI-insight line. Click a card to open the full
 * profile with the requisition-aware match analysis.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Search, Wand2 } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import { marketplaceApi } from "@/lib/api";
import { cn } from "@/lib/utils";

const AVAIL: Record<string, { label: string; tone: BadgeProps["variant"] }> = {
  open: { label: "Open to move", tone: "success" },
  curious: { label: "Curious", tone: "secondary" },
  not_looking: { label: "Not looking", tone: "muted" },
};

// Deterministic avatar gradient (inline, so Tailwind's JIT can't purge it).
function avatarStyle(name: string): React.CSSProperties {
  let h = 0;
  for (const c of name || "?") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return { background: `linear-gradient(135deg, hsl(${hue} 68% 55%), hsl(${(hue + 38) % 360} 66% 47%))` };
}
function initials(name: string) {
  return (name || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}
function insightFor(e: any): string {
  if (e.bio) return e.bio;
  const sk = [...(e.skills || []), ...(e.inferred_skills || [])].slice(0, 3);
  if (sk.length) return `Strong in ${sk.join(", ")}.`;
  if (e.aspirations?.length) return `Aspires toward ${e.aspirations[0]}.`;
  return "Building out their profile.";
}

export default function TalentPoolPage() {
  const [term, setTerm] = React.useState("");
  const [avail, setAvail] = React.useState("all");
  const [dept, setDept] = React.useState("");
  const q = useQuery({
    queryKey: ["mkt-employees"],
    queryFn: async () => (await marketplaceApi.employees()).employees as any[],
    refetchInterval: 10000,
  });

  const rows = (q.data ?? [])
    .filter((e) => avail === "all" || (e.availability || "open") === avail)
    .filter((e) => !dept || String(e.department || "") === dept)
    .filter((e) => {
      const t = term.toLowerCase();
      if (!t) return true;
      return [e.name, e.current_title, e.department, ...(e.skills || [])].join(" ").toLowerCase().includes(t);
    });
  const deptOpts = Array.from(new Set((q.data ?? []).map((e) => String(e.department || "")).filter(Boolean))).sort();
  const pg = usePagination(rows, 12);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Talent Pool"
        description="Review, rank, and engage internal talent — powered by AI insights."
        actions={
          <div className="relative w-64">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search name, skill, team…" className="pl-8" />
          </div>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={avail} onValueChange={setAvail}>
          <TabsList>
            <TabsTrigger value="all">Everyone</TabsTrigger>
            <TabsTrigger value="open">Open to move</TabsTrigger>
            <TabsTrigger value="curious">Curious</TabsTrigger>
            <TabsTrigger value="not_looking">Not looking</TabsTrigger>
          </TabsList>
        </Tabs>
        <SelectFilter label="Department" value={dept} onChange={setDept} options={deptOpts} />
      </div>

      <div data-tour="marketplace" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {q.isLoading
          ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-64" />)
          : pg.pageItems.map((e) => <CandidateCard key={e.employee_id} e={e} />)}
      </div>
      {!q.isLoading && rows.length === 0 && (
        <Card className="p-8 text-center text-sm text-muted-foreground">No one matches that filter.</Card>
      )}
      {!q.isLoading && (
        <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="people" />
      )}
    </div>
  );
}

function CandidateCard({ e }: { e: any }) {
  const a = AVAIL[e.availability || "open"] ?? AVAIL.open;
  const skills = [...(e.skills || []), ...(e.inferred_skills || [])];
  const fit = Math.round(e.top_opportunities?.[0]?.score ?? e.profile_completeness ?? 0);
  return (
    <Link href={`/marketplace/talent/${e.employee_id}`}>
      <Card className="hover-lift group flex h-full flex-col p-5">
        {/* header */}
        <div className="flex items-start gap-3">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white shadow-sm"
            style={avatarStyle(e.name || "")}
          >
            {initials(e.name || "")}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-foreground">{e.name}</p>
            <p className="truncate text-sm text-muted-foreground">{e.current_title || "—"}</p>
          </div>
          <Badge variant={a.tone} className="shrink-0">{a.label}</Badge>
        </div>

        {/* stats */}
        <div className="mt-5 grid grid-cols-3 gap-3">
          <div>
            <p className="text-xs text-muted-foreground">Fit</p>
            <p className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">{fit}%</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Skills</p>
            <p className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">{skills.length}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Dept</p>
            <p className="mt-1.5 truncate rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground">{e.department || "—"}</p>
          </div>
        </div>

        {/* AI insights */}
        <div className="mt-5 flex-1 rounded-xl border border-border bg-gradient-to-br from-emerald-500/10 via-plum-500/10 to-jazz-500/10 p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Wand2 className="h-3.5 w-3.5 text-plum-500" /> AI Insights
          </div>
          <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{insightFor(e)}</p>
        </div>
      </Card>
    </Link>
  );
}
