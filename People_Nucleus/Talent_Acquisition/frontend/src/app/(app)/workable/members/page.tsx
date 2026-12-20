"use client";
/** Workable — recruiters and hiring team, plus the account's reference data. */
import * as React from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { workableApi } from "@/lib/api";

export default function WorkableMembersPage() {
  const [members, setMembers] = React.useState<any[]>([]);
  const [settings, setSettings] = React.useState<any>(null);

  React.useEffect(() => {
    workableApi.members().then((r: any) => setMembers(r || [])).catch(() => {});
    workableApi.settings().then(setSettings).catch(() => {});
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Team &amp; settings</h1>
        <p className="mt-1 text-muted-foreground">
          {members.length.toLocaleString()} people with Workable access
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <div className="border-b px-5 py-4"><h2 className="font-medium">Members</h2></div>
          <div className="max-h-[560px] overflow-auto">
            <table className="w-full text-sm">
              <tbody>
                {members.map((m: any, i: number) => (
                  <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-2.5">
                      <p className="font-medium">{m.name || "—"}</p>
                      <p className="text-xs text-muted-foreground">{m.email}</p>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Badge variant="outline">{m.role || "—"}</Badge>
                      {m.active === "false" && (
                        <Badge className="ml-2 bg-muted text-muted-foreground">inactive</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-4">
          {[
            { title: "Pipeline stages", rows: settings?.stages, render: (s: any) => `${s.name} (${s.kind})` },
            { title: "Disqualification reasons", rows: settings?.disqualification_reasons, render: (s: any) => s.reason },
            { title: "Custom attributes", rows: settings?.custom_attributes, render: (s: any) => `${s.label} · ${s.type}` },
            { title: "Webhooks", rows: settings?.webhooks, render: (s: any) => `${s.event} → ${s.target}` },
          ].map((sec) => (
            <Card key={sec.title} className="p-5">
              <h2 className="font-medium">{sec.title}</h2>
              <div className="mt-3 space-y-1.5">
                {(sec.rows || []).map((r: any, i: number) => (
                  <p key={i} className="truncate text-sm text-muted-foreground">{sec.render(r)}</p>
                ))}
                {!(sec.rows || []).length && (
                  <p className="text-sm text-muted-foreground">—</p>
                )}
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
