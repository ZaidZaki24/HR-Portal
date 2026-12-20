"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Briefcase, CheckCircle2, ArrowRight, MapPin, Building2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { authApi, getSession, setSession } from "@/lib/api";
import { toast } from "sonner";

// After CNIC login we hold the person's applications in sessionStorage so a
// refresh doesn't lose them (the token identifies the person, not the role).
export default function RolesPage() {
  const router = useRouter();
  const [person, setPerson] = React.useState<any>(null);
  const [apps, setApps] = React.useState<any[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!getSession()) { router.replace("/login"); return; }
    const cached = sessionStorage.getItem("moxiv_apps");
    if (cached) {
      const p = JSON.parse(cached);
      setPerson(p.person); setApps(p.applications);
    } else {
      router.replace("/login");
    }
  }, [router]);

  async function start(app: any) {
    if (app.state === "COMPLETED") return;
    setBusy(app.candidate_id);
    try {
      const r: any = await authApi.selectRole(app.candidate_id);
      setSession(r.session);
      sessionStorage.setItem("moxiv_role", JSON.stringify({
        title: r.job_title, total: r.total_questions,
      }));
      router.push(`/session/${r.candidate_id}`);
    } catch {
      toast.error("Could not open this interview");
    } finally { setBusy(null); }
  }

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <div className="w-full max-w-2xl rounded-3xl border border-white/15 bg-white/70 p-10 shadow-2xl backdrop-blur-2xl dark:bg-slate-900/60 sm:p-12">
        <div>
          <h1 className="text-4xl font-semibold tracking-tight">
            Welcome{person?.name ? `, ${person.name.split(" ")[0]}` : ""}
          </h1>
          <p className="mt-2 text-base text-muted-foreground">
            {person?.headline}
            {person?.current_company ? ` · ${person.current_company}` : ""}
          </p>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
            {person?.location && <span className="flex items-center gap-1"><MapPin className="h-3 w-3" /> {person.location}</span>}
            {person?.cnic && <span className="flex items-center gap-1"><Building2 className="h-3 w-3" /> CNIC {person.cnic}</span>}
          </div>
        </div>

        <div className="mt-8">
          <p className="mb-3 text-sm font-medium">
            Your applications ({apps.length})
          </p>
          <div className="space-y-3">
            {apps.map((a) => {
              const done = a.state === "COMPLETED";
              return (
                <Card key={a.candidate_id} className="flex items-center gap-4 p-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-[hsl(316_74%_36%)] text-primary-foreground">
                    <Briefcase className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{a.job_title}</p>
                    <p className="text-xs text-muted-foreground">
                      {a.technical_domain} · applied {a.applied_at} · via {a.source}
                    </p>
                  </div>
                  {done ? (
                    <Badge variant="success" className="gap-1">
                      <CheckCircle2 className="h-3 w-3" /> Completed
                    </Badge>
                  ) : (
                    <Button size="sm" onClick={() => start(a)} disabled={busy === a.candidate_id}>
                      {busy === a.candidate_id ? "Opening…" : a.state === "IN_PROGRESS" ? "Resume" : "Start interview"}
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  )}
                </Card>
              );
            })}
            {apps.length === 0 && (
              <Card className="p-6 text-center text-sm text-muted-foreground">
                No applications found for this CNIC.
              </Card>
            )}
          </div>
        </div>

        <p className="text-center text-xs text-muted-foreground">
          Applied for a role you don't see here? It may still be processing.
        </p>
      </div>
    </div>
  );
}
