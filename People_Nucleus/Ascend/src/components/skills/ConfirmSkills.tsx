"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { Check, Sparkles, Trash2, Undo2 } from "lucide-react";
import { Badge, Button, Callout, ErrorState, Skeleton, useToast } from "@/components/ui";
import { Page, PageIntro, StickyActionBar } from "@/components/ui/layout";
import type { DeclarationDraft, ProfileLine } from "@/lib/skills/types";
import { DescriptorPicker, api } from "./shared";

interface Data {
  role: { name: string } | null;
  lines: ProfileLine[];
  draft: DeclarationDraft[];
  confirmed: boolean;
}

type Choice = { level: number | null; removed: boolean; rationale: string; touched: boolean };

/*
 * Declaration (v2.0 C-37, layer S-15): the AI's draft is shown skill by
 * skill; the person confirms, edits or removes each one. Nothing is written
 * until they press confirm, and then each kept skill is declared evidence.
 */
export function ConfirmSkills() {
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [source, setSource] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const fill = (d: Data, draft: DeclarationDraft[]) => {
    const next: Record<string, Choice> = {};
    for (const l of d.lines.filter((x) => x.required)) {
      const dr = draft.find((x) => x.skillId === l.skillId);
      next[l.skillId] = { level: dr?.level ?? l.declaredLevel ?? null, removed: false, rationale: dr?.rationale ?? "", touched: false };
    }
    setChoices(next);
    setSource(draft[0]?.source ?? "");
  };

  const redraft = async (d: Data) => {
    setDrafting(true);
    try {
      const out = await api<{ draft: DeclarationDraft[]; source: string }>("/api/me/skills", { body: { action: "prefill" } });
      fill(d, out.draft);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The draft could not be made.");
    } finally {
      setDrafting(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const d = await api<Data>("/api/me/skills");
        setData(d);
        if (d.draft.length) fill(d, d.draft);
        else await redraft(d);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Your skills could not be loaded.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error) return <Page width="reading"><ErrorState title="Confirm your skills" description={error} /></Page>;
  if (!data) return <Page width="reading" className="space-y-3"><Skeleton height={80} /><Skeleton height={320} /></Page>;

  const lines = data.lines.filter((l) => l.required);
  const done = lines.filter((l) => choices[l.skillId]?.removed || choices[l.skillId]?.level).length;

  const confirm = async () => {
    setSaving(true);
    try {
      await api("/api/me/skills", {
        body: {
          action: "confirm",
          items: lines.map((l) => ({ skillId: l.skillId, level: choices[l.skillId]?.removed ? null : choices[l.skillId]?.level ?? null })),
        },
      });
      toast.push({ tone: "success", title: "Profile confirmed", body: "You can now measure your skills." });
      router.push("/skills");
      router.refresh();
    } catch (e) {
      toast.push({ tone: "error", title: e instanceof Error ? e.message : "Not saved" });
    } finally {
      setSaving(false);
    }
  };

  const set = (id: string, patch: Partial<Choice>) => setChoices((c) => ({ ...c, [id]: { ...c[id], ...patch, touched: true } }));

  return (
    <Page width="reading" className="space-y-5 pb-28">
      <PageIntro
        eyebrow="My skills"
        title="Confirm your skills"
        description={`These are the skills ${data.role ? `${/^[aeiou]/i.test(data.role.name) ? "an" : "a"} ${data.role.name}` : "a person in your role"} needs. We drafted a level for each from your role and learning history — check each one, change it if it is wrong, or remove a skill you do not use. This takes a few minutes.`}
      />
      {data.confirmed ? (
        <Callout tone="info">You confirmed your profile before. Confirming again records your claims as of today.</Callout>
      ) : null}
      {drafting ? (
        <Callout tone="ai" icon={<Sparkles size={16} />} title="Drafting your skills">Reading your role and history…</Callout>
      ) : source ? (
        <p className="flex items-center gap-2 text-xs text-muted">
          <Sparkles size={13} /> {source === "ai" ? "Draft written by AI — a starting point, not a judgement." : "Draft set one level below your role's targets."}
          <button type="button" className="underline" onClick={() => redraft(data)}>Redraft</button>
        </p>
      ) : null}

      <ul className="space-y-3">
        {lines.map((l) => {
          const c = choices[l.skillId];
          if (!c) return null;
          const isOpen = openId === l.skillId;
          return (
            <li key={l.skillId} className={clsx("card p-4", c.removed && "opacity-60")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">
                    {l.skillName} {l.critical ? <Badge tone="danger" size="sm">Critical</Badge> : null}
                  </p>
                  <p className="text-sm text-muted">
                    {c.removed ? "Removed — you do not use this skill." : c.level ? `P${c.level}: ${l.descriptors[String(c.level)] ?? ""}` : "Pick a level."}
                  </p>
                  {c.rationale && !c.touched && !c.removed ? <p className="mt-1 text-xs text-ai">Why this draft: {c.rationale}</p> : null}
                </div>
                <div className="flex shrink-0 gap-2">
                  {c.removed ? (
                    <Button size="sm" variant="ghost" onClick={() => set(l.skillId, { removed: false })}><Undo2 size={13} /> Keep</Button>
                  ) : (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => setOpenId(isOpen ? null : l.skillId)}>{isOpen ? "Done" : "Change"}</Button>
                      <Button size="sm" variant="ghost" aria-label={`Remove ${l.skillName}`} onClick={() => set(l.skillId, { removed: true })}><Trash2 size={13} /></Button>
                    </>
                  )}
                </div>
              </div>
              {isOpen && !c.removed ? (
                <div className="mt-3">
                  <DescriptorPicker name={`c-${l.skillId}`} descriptors={l.descriptors} value={c.level} target={l.target} onChange={(n) => set(l.skillId, { level: n })} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <StickyActionBar>
        <p className="text-sm text-muted">{done} of {lines.length} ready</p>
        <Button onClick={confirm} loading={saving} disabled={drafting || done < lines.length || !lines.length}>
          <Check size={15} /> Confirm my skills
        </Button>
      </StickyActionBar>
    </Page>
  );
}
