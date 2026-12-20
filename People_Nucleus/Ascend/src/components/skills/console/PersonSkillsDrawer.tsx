"use client";

import { useEffect, useState } from "react";
import { Drawer, Skeleton } from "@/components/ui";
import { KIND_LABEL, type Evidence, type PersonProfile, type ProfileLine } from "@/lib/skills/types";
import { LevelText, TierBadge, api, shortDate } from "../shared";

/* v2.0 A-40: a person's profile by tier and their evidence history. */
export function PersonSkillsDrawer({ person, onClose }: { person: { id: string; name: string } | null; onClose: () => void }) {
  const [data, setData] = useState<(PersonProfile & { lines: (ProfileLine & { evidence?: Evidence[] })[] }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setError(null);
    if (!person) return;
    api<typeof data>(`/api/admin/skills/person/${encodeURIComponent(person.id)}`).then(setData).catch((e) => setError(e.message));
  }, [person]);
  return (
    <Drawer open={Boolean(person)} onClose={onClose} width={560} title={person?.name ?? ""} subtitle={data ? `${data.role?.name ?? "No role"} · ${data.person.tenantId} · ${data.person.profileConfirmedAt ? `confirmed ${shortDate(data.person.profileConfirmedAt)}` : "profile not confirmed"}` : undefined}>
      {error ? <p className="text-sm text-danger">{error}</p> : !data ? <Skeleton height={300} /> : (
        <div className="space-y-4">
          {data.lines.length ? data.lines.map((l) => (
            <div key={l.skillId} className="rounded-lg p-3 shadow-[inset_0_0_0_1px_var(--line)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{l.skillName}{l.critical ? <span className="ml-2 text-xs text-danger">Critical</span> : null}</span>
                <span className="flex items-center gap-2 text-sm"><LevelText level={l.level} /> <TierBadge tier={l.tier} /></span>
              </div>
              <p className="text-xs text-muted">Target {l.target ? `P${l.target}` : "—"} · confidence {l.confidence}{l.remeasureDue ? " · due for re-measure" : ""}</p>
              {l.evidence?.length ? (
                <ul className="mt-2 space-y-1 text-xs">
                  {l.evidence.map((e) => (
                    <li key={e.id} className={e.supersededBy ? "line-through opacity-60" : ""}>
                      {shortDate(e.observedAt)} · {KIND_LABEL[e.kind]} · {e.level ? `P${e.level}` : `+${e.confidenceDelta}`} · {e.actorName ?? e.actor}{e.reason ? ` · “${e.reason}”` : ""}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-1 text-xs text-subtle">No evidence yet.</p>}
            </div>
          )) : <p className="text-sm text-muted">No skills on this profile yet — assign a role with requirements.</p>}
        </div>
      )}
    </Drawer>
  );
}
