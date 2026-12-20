"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { ChevronDown, Crown, Eye, EyeOff, Headphones, Pencil, Save, Trash2, Upload } from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  Drawer,
  EmptyState,
  Field,
  Input,
  Modal,
  Segmented,
  Select,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { TrackCover } from "@/components/tempo/TempoParts";
import {
  TEMPO_CATEGORIES,
  TEMPO_FORMATS,
  TEMPO_LEVELS,
  formatDuration,
  hoursLabel,
  type TempoSettings,
  type TempoTrack,
} from "@/lib/tempo";
import type { TempoTrackInsight } from "@/lib/server/tempo";

/* ==================================================================== *
 * Admin → Tempo: the catalogue, uploads, who is listening, and the rules.
 * ==================================================================== */

type Tab = "catalogue" | "upload" | "insights" | "settings";

interface Props {
  tracks: TempoTrack[];
  settings: TempoSettings;
  insights: { perTrack: TempoTrackInsight[]; activeListeners: number; totalSeconds: number };
  people: Record<string, { name: string; email: string; department: string }>;
}

export function TempoAdmin({ tracks, settings, insights, people }: Props) {
  const [tab, setTab] = useState<Tab>("catalogue");
  const byTrack = useMemo(() => new Map(insights.perTrack.map((i) => [i.trackId, i])), [insights]);
  const completions = insights.perTrack.reduce((s, i) => s + i.completions, 0);
  const taken = insights.perTrack.reduce((s, i) => s + i.checkpointsTaken, 0);
  const passed = insights.perTrack.reduce((s, i) => s + i.checkpointsPassed, 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { label: "Titles live", value: String(tracks.filter((t) => !t.hidden).length), hint: `${tracks.filter((t) => t.hidden).length} hidden` },
          { label: "Active listeners", value: insights.activeListeners.toLocaleString() },
          { label: "Time listened", value: hoursLabel(insights.totalSeconds) },
          { label: "Titles finished", value: completions.toLocaleString() },
          { label: "Checkpoint pass rate", value: taken ? `${Math.round((passed / taken) * 100)}%` : "—", hint: `${passed} of ${taken}` },
        ].map((s) => (
          <Card key={s.label} className="p-4">
            <p className="text-label text-muted">{s.label}</p>
            <p className="tnum mt-1 text-title font-semibold">{s.value}</p>
            {s.hint ? <p className="text-label text-subtle">{s.hint}</p> : null}
          </Card>
        ))}
      </div>

      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: "catalogue", label: `Catalogue (${tracks.length})` },
          { value: "upload", label: "Upload a title" },
          { value: "insights", label: "Insights" },
          { value: "settings", label: "Settings" },
        ]}
      />

      {tab === "catalogue" ? <Catalogue tracks={tracks} byTrack={byTrack} /> : null}
      {tab === "upload" ? <UploadForm onDone={() => setTab("catalogue")} /> : null}
      {tab === "insights" ? <Insights tracks={tracks} byTrack={byTrack} people={people} /> : null}
      {tab === "settings" ? <SettingsForm settings={settings} /> : null}
    </div>
  );
}

/* ------------------------------ catalogue ------------------------------ */

function Catalogue({ tracks, byTrack }: { tracks: TempoTrack[]; byTrack: Map<string, TempoTrackInsight> }) {
  const router = useRouter();
  const toast = useToast();
  const [editing, setEditing] = useState<TempoTrack | null>(null);
  const [deleting, setDeleting] = useState<TempoTrack | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const patch = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/admin/tempo/tracks", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) throw new Error(data.error);
  };

  const toggleHidden = async (t: TempoTrack) => {
    setBusy(t.id);
    try {
      await patch({ id: t.id, hidden: !t.hidden });
      toast.push({ tone: "success", title: t.hidden ? "Title is live again" : "Title hidden from learners" });
      router.refresh();
    } catch (e) {
      toast.push({ tone: "error", title: "Could not update", body: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(deleting.id);
    try {
      const res = await fetch("/api/admin/tempo/tracks", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: deleting.id }) });
      if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error);
      toast.push({ tone: "success", title: "Title deleted" });
      setDeleting(null);
      router.refresh();
    } catch (e) {
      toast.push({ tone: "error", title: "Could not delete", body: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(null);
    }
  };

  if (!tracks.length) return <EmptyState icon={<Headphones size={20} />} title="No titles yet" description="Upload the first title to start the catalogue." />;

  return (
    <>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left">
            <thead>
              <tr className="border-b border-line text-label uppercase tracking-[0.05em] text-subtle">
                <th className="px-4 py-2.5 font-medium">Title</th>
                <th className="px-4 py-2.5 font-medium">Category</th>
                <th className="px-4 py-2.5 text-right font-medium">Length</th>
                <th className="px-4 py-2.5 text-right font-medium">Listeners</th>
                <th className="px-4 py-2.5 text-right font-medium">Finished</th>
                <th className="px-4 py-2.5 text-right font-medium">Verified</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule-soft">
              {tracks.map((t) => {
                const i = byTrack.get(t.id);
                return (
                  <tr key={t.id} className={clsx(t.hidden && "opacity-55")}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <TrackCover url={t.coverUrl} title={t.title} category={t.category} className="h-11 w-11" rounded="rounded-lg" />
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-1.5 text-support font-semibold">
                            <span className="truncate">{t.title}</span>
                            {t.leader ? (
                              <Badge tone="gold" size="sm">
                                <Crown size={10} /> {t.leader.name}
                              </Badge>
                            ) : null}
                            {t.hidden ? <Badge tone="neutral" size="sm">Hidden</Badge> : null}
                            {t.source === "upload" ? <Badge tone="brand" size="sm">Uploaded</Badge> : null}
                          </p>
                          <p className="truncate text-label text-muted">
                            {t.author} · {t.levelMin}–{t.levelMax}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-support text-muted">{t.category}</td>
                    <td className="tnum px-4 py-3 text-right text-support">{formatDuration(t.durationSeconds)}</td>
                    <td className="tnum px-4 py-3 text-right text-support">{i?.listeners ?? 0}</td>
                    <td className="tnum px-4 py-3 text-right text-support">{i?.completions ?? 0}</td>
                    <td className="tnum px-4 py-3 text-right text-support">{i?.checkpointsPassed ?? 0}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => setEditing(t)} aria-label={`Edit ${t.title}`} className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-fg">
                          <Pencil size={14} />
                        </button>
                        <button type="button" onClick={() => void toggleHidden(t)} disabled={busy === t.id} aria-label={t.hidden ? `Show ${t.title}` : `Hide ${t.title}`} className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-fg">
                          {busy === t.id ? <Spinner /> : t.hidden ? <Eye size={14} /> : <EyeOff size={14} />}
                        </button>
                        <button type="button" onClick={() => setDeleting(t)} aria-label={`Delete ${t.title}`} className="rounded-md p-1.5 text-subtle hover:bg-danger-soft hover:text-danger">
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {editing ? <EditDrawer track={editing} onClose={() => setEditing(null)} save={patch} /> : null}

      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Delete this title?"
        description={deleting ? `"${deleting.title}" leaves the catalogue. Learners' listening history on it is kept. To take it down temporarily, hide it instead.` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void remove()} loading={busy === deleting?.id}>
              <Trash2 size={14} /> Delete
            </Button>
          </div>
        }
      />
    </>
  );
}

function EditDrawer({ track, onClose, save }: { track: TempoTrack; onClose: () => void; save: (body: Record<string, unknown>) => Promise<void> }) {
  const router = useRouter();
  const toast = useToast();
  const [d, setD] = useState({
    title: track.title,
    subtitle: track.subtitle,
    author: track.author,
    category: track.category,
    format: track.format,
    levelMin: track.levelMin,
    levelMax: track.levelMax,
    description: track.description,
    skillTags: track.skillTags.join(", "),
    keyTakeaways: track.keyTakeaways.join("\n"),
    leaderName: track.leader?.name ?? "",
    leaderRole: track.leader?.role ?? "",
    leaderQuote: track.leader?.quote ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof d) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });

  const submit = async () => {
    setBusy(true);
    try {
      await save({
        id: track.id,
        ...d,
        skillTags: d.skillTags.split(",").map((s) => s.trim()).filter(Boolean),
        keyTakeaways: d.keyTakeaways.split("\n").map((s) => s.trim()).filter(Boolean),
      });
      toast.push({ tone: "success", title: "Title updated" });
      onClose();
      router.refresh();
    } catch (e) {
      toast.push({ tone: "error", title: "Could not save", body: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title="Edit title"
      subtitle={track.title}
      width={560}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            <Save size={14} /> Save
          </Button>
        </div>
      }
    >
      <div className="p-6">
        <TrackFields d={d} set={set} />
      </div>
    </Drawer>
  );
}

/* ------------------------------ fields ------------------------------ */

interface FieldValues {
  title: string;
  subtitle: string;
  author: string;
  category: string;
  format: string;
  levelMin: string;
  levelMax: string;
  description: string;
  skillTags: string;
  keyTakeaways: string;
  leaderName: string;
  leaderRole: string;
  leaderQuote: string;
}

function TrackFields({ d, set }: { d: FieldValues; set: (k: keyof FieldValues) => (e: { target: { value: string } }) => void }) {
  return (
    <div className="space-y-4">
      <Field label="Title" htmlFor="tf-title">
        <Input id="tf-title" value={d.title} onChange={set("title")} />
      </Field>
      <Field label="Subtitle" htmlFor="tf-sub" optional>
        <Input id="tf-sub" value={d.subtitle} onChange={set("subtitle")} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Author / speaker" htmlFor="tf-author">
          <Input id="tf-author" value={d.author} onChange={set("author")} />
        </Field>
        <Field label="Category" htmlFor="tf-cat">
          <Select id="tf-cat" value={d.category} onChange={set("category")}>
            {TEMPO_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Format" htmlFor="tf-format">
          <Select id="tf-format" value={d.format} onChange={set("format")}>
            {TEMPO_FORMATS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="For levels from" htmlFor="tf-min">
            <Select id="tf-min" value={d.levelMin} onChange={set("levelMin")}>
              {TEMPO_LEVELS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="to" htmlFor="tf-max">
            <Select id="tf-max" value={d.levelMax} onChange={set("levelMax")}>
              {TEMPO_LEVELS.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      <Field label="Description" htmlFor="tf-desc">
        <Textarea id="tf-desc" rows={3} value={d.description} onChange={set("description")} />
      </Field>
      <Field label="Skill tags" htmlFor="tf-tags" hint="Comma-separated. These drive recommendations." optional>
        <Input id="tf-tags" value={d.skillTags} onChange={set("skillTags")} placeholder="AI Fluency, Prompt Engineering" />
      </Field>
      <Field label="Key takeaways" htmlFor="tf-take" hint="One per line. Also used to write the checkpoint." optional>
        <Textarea id="tf-take" rows={4} value={d.keyTakeaways} onChange={set("keyTakeaways")} />
      </Field>
      <div className="rounded-xl bg-gold-soft/40 p-4 ring-1 ring-[var(--gold-line)]">
        <p className="flex items-center gap-1.5 text-support font-semibold">
          <Crown size={14} className="text-gold" /> Leader recommendation
        </p>
        <p className="mb-3 text-label text-muted">Optional. Titles with one appear under Leader picks and rank higher.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Leader name" htmlFor="tf-ln" optional>
            <Input id="tf-ln" value={d.leaderName} onChange={set("leaderName")} />
          </Field>
          <Field label="Leader role" htmlFor="tf-lr" optional>
            <Input id="tf-lr" value={d.leaderRole} onChange={set("leaderRole")} placeholder="Chief Business Officer, Jazz" />
          </Field>
        </div>
        <Field label="Their recommendation" htmlFor="tf-lq" optional className="mt-3">
          <Textarea id="tf-lq" rows={2} value={d.leaderQuote} onChange={set("leaderQuote")} />
        </Field>
      </div>
    </div>
  );
}

/* ------------------------------ upload ------------------------------ */

function UploadForm({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [d, setD] = useState<FieldValues>({
    title: "",
    subtitle: "",
    author: "",
    category: TEMPO_CATEGORIES[0],
    format: TEMPO_FORMATS[0],
    levelMin: "L1",
    levelMax: "Executive",
    description: "",
    skillTags: "",
    keyTakeaways: "",
    leaderName: "",
    leaderRole: "",
    leaderQuote: "",
  });
  const [audio, setAudio] = useState<File | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  // One preview URL per chosen file, released when it changes.
  const coverPreview = useMemo(() => (cover ? URL.createObjectURL(cover) : null), [cover]);
  useEffect(() => () => {
    if (coverPreview) URL.revokeObjectURL(coverPreview);
  }, [coverPreview]);
  const [voice, setVoice] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof FieldValues) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });

  // Read the length from the file itself rather than asking for it.
  const pickAudio = (file: File | null) => {
    setAudio(file);
    setDuration(null);
    if (!file) return;
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    probe.preload = "metadata";
    probe.onloadedmetadata = () => {
      setDuration(Math.round(probe.duration));
      URL.revokeObjectURL(url);
    };
    probe.src = url;
  };

  const submit = async () => {
    setError(null);
    if (!d.title.trim() || !audio) {
      setError("A title and an audio file are required.");
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      Object.entries(d).forEach(([k, v]) => form.append(k, v));
      form.append("audio", audio);
      form.append("durationSeconds", String(duration ?? 600));
      if (cover) form.append("cover", cover);
      if (voice) form.append("leaderVoice", voice);
      const res = await fetch("/api/admin/tempo/tracks", { method: "POST", body: form });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error);
      toast.push({ tone: "success", title: "Title published", body: "Learners can find it in Tempo now." });
      router.refresh();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const fileBox = (label: string, accept: string, file: File | null, onPick: (f: File | null) => void, hint: string) => (
    <label className="flex cursor-pointer items-center gap-3 rounded-xl bg-sunken p-4 transition-colors hover:bg-surface-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface text-brand">
        <Upload size={17} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-support font-semibold">{label}</span>
        <span className="block truncate text-label text-muted">{file ? file.name : hint}</span>
      </span>
      <input type="file" accept={accept} className="sr-only" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
    </label>
  );

  return (
    <Card className="p-5 sm:p-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <TrackFields d={d} set={set} />
        <div className="space-y-3">
          {fileBox("Audio file", "audio/*", audio, pickAudio, "MP3, M4A, AAC, WAV or OGG — up to 300 MB")}
          {audio ? (
            <p className="px-1 text-label text-muted">
              Length: <span className="tnum font-semibold text-fg">{duration ? formatDuration(duration) : "reading…"}</span>
            </p>
          ) : null}
          {fileBox("Cover image", "image/*", cover, setCover, "Square JPG or PNG works best — optional")}
          {coverPreview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={coverPreview} alt="Cover preview" className="aspect-square w-32 rounded-xl object-cover" />
          ) : null}
          {fileBox("Leader voice note", "audio/*", voice, setVoice, "A short personal recommendation — optional")}
          {error ? <Callout tone="danger">{error}</Callout> : null}
          <Button block size="lg" onClick={() => void submit()} loading={busy} disabled={busy}>
            <Upload size={15} /> Publish to Tempo
          </Button>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------ insights ------------------------------ */

function Insights({
  tracks,
  byTrack,
  people,
}: {
  tracks: TempoTrack[];
  byTrack: Map<string, TempoTrackInsight>;
  people: Props["people"];
}) {
  const [open, setOpen] = useState<string | null>(null);
  const ranked = [...tracks].sort((a, b) => (byTrack.get(b.id)?.seconds ?? 0) - (byTrack.get(a.id)?.seconds ?? 0));
  const max = Math.max(1, ...ranked.map((t) => byTrack.get(t.id)?.seconds ?? 0));
  if (!byTrack.size) return <EmptyState icon={<Headphones size={20} />} title="No listening yet" description="Insights appear as learners start playing titles." />;
  return (
    <Card className="divide-y divide-rule-soft">
      {ranked.map((t) => {
        const i = byTrack.get(t.id);
        const expanded = open === t.id;
        return (
          <div key={t.id} className="px-4 py-3">
            <button type="button" onClick={() => setOpen(expanded ? null : t.id)} aria-expanded={expanded} className="flex w-full items-center gap-3 text-left">
              <TrackCover url={t.coverUrl} title={t.title} category={t.category} className="h-10 w-10" rounded="rounded-lg" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-support font-semibold">{t.title}</span>
                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-sunken">
                  <span className="block h-full rounded-full bg-brand" style={{ width: `${((i?.seconds ?? 0) / max) * 100}%` }} />
                </span>
              </span>
              <span className="tnum w-56 shrink-0 text-right text-label text-muted">
                {i?.listeners ?? 0} listener{(i?.listeners ?? 0) === 1 ? "" : "s"} · {formatDuration(i?.seconds ?? 0)} · {i?.checkpointsPassed ?? 0} verified
              </span>
              <ChevronDown size={15} className={clsx("shrink-0 text-subtle transition-transform", expanded && "rotate-180")} />
            </button>
            {expanded ? (
              i?.listenerRows.length ? (
                <table className="mt-3 w-full text-support">
                  <thead>
                    <tr className="text-label uppercase tracking-[0.05em] text-subtle">
                      <th className="py-1.5 text-left font-medium">Listener</th>
                      <th className="py-1.5 text-left font-medium">Department</th>
                      <th className="py-1.5 text-right font-medium">Listened</th>
                      <th className="py-1.5 text-right font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {i.listenerRows.map((r) => (
                      <tr key={r.userId} className="border-t border-rule-soft">
                        <td className="py-2">{people[r.userId]?.name ?? r.userId}</td>
                        <td className="py-2 text-muted">{people[r.userId]?.department || "—"}</td>
                        <td className="tnum py-2 text-right">{formatDuration(r.seconds)}</td>
                        <td className="py-2 text-right">
                          {r.passed ? (
                            <Badge tone="success" size="sm">Verified</Badge>
                          ) : r.score !== undefined ? (
                            <Badge tone="warning" size="sm">Checkpoint {r.score}/3</Badge>
                          ) : r.completed ? (
                            <Badge tone="brand" size="sm">Finished</Badge>
                          ) : (
                            <Badge tone="neutral" size="sm">In progress</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="mt-2 text-label text-muted">Nobody has listened to this one yet.</p>
              )
            ) : null}
          </div>
        );
      })}
    </Card>
  );
}

/* ------------------------------ settings ------------------------------ */

function SettingsForm({ settings }: { settings: TempoSettings }) {
  const router = useRouter();
  const toast = useToast();
  const [s, setS] = useState({ ...settings, audioCapPct: Math.round(settings.audioCapPct * 100) });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/tempo/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...s, audioCapPct: s.audioCapPct / 100 }),
      });
      if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error);
      toast.push({ tone: "success", title: "Tempo settings saved" });
      router.refresh();
    } catch (e) {
      toast.push({ tone: "error", title: "Could not save", body: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };
  const num = (k: keyof typeof s) => (e: { target: { value: string } }) => setS({ ...s, [k]: Number(e.target.value) });
  return (
    <Card className="max-w-2xl p-5 sm:p-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Annual learning target (hours)" htmlFor="ts-target" hint="Each learner's yearly learning goal.">
          <Input id="ts-target" type="number" min={1} value={s.annualTargetHours} onChange={num("annualTargetHours")} />
        </Field>
        <Field label="Audio share of the target (%)" htmlFor="ts-cap" hint={`Audio can count for up to ${((s.annualTargetHours * s.audioCapPct) / 100).toFixed(1)} hours a year.`}>
          <Input id="ts-cap" type="number" min={5} max={100} value={s.audioCapPct} onChange={num("audioCapPct")} />
        </Field>
        <Field label="Auto-pause after (minutes)" htmlFor="ts-pause" hint="Unbroken listening before Tempo asks if they're still there.">
          <Input id="ts-pause" type="number" min={5} max={180} value={s.autoPauseMinutes} onChange={num("autoPauseMinutes")} />
        </Field>
        <Field label="Checkpoint pass mark (out of 3)" htmlFor="ts-pass">
          <Select id="ts-pass" value={String(s.passMark)} onChange={num("passMark")}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n} correct
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="mt-5 flex justify-end">
        <Button onClick={() => void save()} loading={busy}>
          <Save size={14} /> Save settings
        </Button>
      </div>
    </Card>
  );
}
