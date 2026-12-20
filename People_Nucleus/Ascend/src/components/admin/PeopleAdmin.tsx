"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, ShieldAlert,
  KeyRound,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Target,
  Trash2,
  UserRound,
} from "lucide-react";
import { PersonSkillsDrawer } from "@/components/skills/console/PersonSkillsDrawer";
import {
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  Spinner,
  useToast,
} from "@/components/ui";
import { formatMinutes } from "@/lib/format";
import type { JobRole } from "@/lib/types";

export interface PersonRow {
  id: string;
  name: string;
  email: string;
  role: "admin" | "learner";
  jobRoleId?: string;
  department: string;
  location: string;
  manager: string;
  avatarInitials: string;
  active: boolean;
  createdAt: string;
  lastSeenAt?: string;
  measured: number;
  assessments: number;
  /** Assessment attempts ended early by proctoring. */
  flagged: number;
  /** Attempts with at least one integrity warning. */
  warned: number;
  plans: number;
  completion: number;
  minutes: number;
  /** The entity they belong to (v2.0 N-12). */
  tenantId?: string;
  /** HR job title and grade (from Nucleus when linked). */
  jobTitle?: string;
  grade?: string;
  /** Who set the job role: matched from HR ("nucleus") or chosen by an administrator ("manual"). */
  jobRoleSource?: "nucleus" | "manual";
}

interface Draft {
  id?: string;
  name: string;
  email: string;
  role: "admin" | "learner";
  jobRoleId: string;
  department: string;
  location: string;
  manager: string;
  password: string;
  active: boolean;
}

const blank = (): Draft => ({
  name: "",
  email: "",
  role: "learner",
  jobRoleId: "",
  department: "",
  location: "",
  manager: "",
  password: "",
  active: true,
});

export function PeopleAdmin({
  people,
  roles,
  currentAdminId,
  emailSignIn = false,
  linked = false,
}: {
  people: PersonRow[];
  roles: JobRole[];
  currentAdminId: string;
  /** People and roles come from Nucleus (NUCLEUS_LINK). */
  linked?: boolean;
  /** Learners sign in with their work email alone; only administrators need a password. */
  emailSignIn?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "admin" | "learner" | "unassigned" | "inactive">("all");
  const [tenantFilter, setTenantFilter] = useState("");
  const [profileOf, setProfileOf] = useState<PersonRow | null>(null);
  const tenantIds = useMemo(() => [...new Set(people.map((p) => p.tenantId ?? "jazz"))].sort(), [people]);
  const [syncing, setSyncing] = useState(false);

  /** Pulls every active employee from the Microsoft directory. */
  const syncDirectory = async () => {
    setSyncing(true);
    try {
      const response = await fetch("/api/admin/people/sync", { method: "POST" });
      const data = (await response.json()) as {
        error?: string;
        total?: number;
        added?: number;
        updated?: number;
        deactivated?: number;
        roles?: Record<string, number> | null;
      };
      if (!response.ok) {
        toast.push({ tone: "error", title: "Directory sync failed", body: data.error });
        return;
      }
      const r = data.roles;
      const matched = r ? (r["title+grade+division"] ?? 0) + (r["title+grade"] ?? 0) + (r.title ?? 0) : 0;
      toast.push({
        tone: "success",
        title: `${data.total?.toLocaleString()} people synced from ${linked ? "Nucleus" : "Microsoft Teams"}`,
        body:
          `${data.added} added · ${data.updated} updated · ${data.deactivated} deactivated` +
          (r ? ` · roles: ${matched} matched, ${(r.none ?? 0) + (r["no-title"] ?? 0)} no match, ${r.ambiguous ?? 0} ambiguous, ${r.manual ?? 0} set by hand` : ""),
      });
      router.refresh();
    } finally {
      setSyncing(false);
    }
  };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PersonRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const roleName = (id?: string) => roles.find((r) => r.id === id)?.name;
  const roleGrade = (id?: string) => roles.find((r) => r.id === id)?.grade;
  const roleSkills = (id?: string) => roles.find((r) => r.id === id)?.requirements.length ?? 0;

  const active = useMemo(() => people.filter((p) => p.active), [people]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return people.filter((p) => {
      // Inactive accounts (left Jazz, or not listed by Nucleus) only under their own filter.
      if ((roleFilter === "inactive") !== !p.active) return false;
      if (roleFilter === "admin" && p.role !== "admin") return false;
      if (roleFilter === "learner" && p.role !== "learner") return false;
      if (roleFilter === "unassigned" && (p.jobRoleId || p.role === "admin")) return false;
      if (tenantFilter && (p.tenantId ?? "jazz") !== tenantFilter) return false;
      if (!needle) return true;
      return [p.name, p.email, p.department, p.jobTitle ?? "", p.grade ?? "", roleName(p.jobRoleId) ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [people, query, roleFilter, roles]);

  // The whole directory is thousands of people; render a page at a time and
  // let search narrow it, rather than painting every row at once.
  const PAGE = 50;
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [query, roleFilter]);
  const visible = filtered.slice(0, shown);

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const editing = Boolean(draft.id);
      const response = await fetch("/api/admin/people", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: draft.id,
          name: draft.name,
          email: draft.email,
          role: draft.role,
          jobRoleId: draft.jobRoleId || (editing ? null : undefined),
          department: draft.department,
          location: draft.location,
          manager: draft.manager,
          password: draft.password || undefined,
          active: draft.active,
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "That could not be saved.");
        return;
      }
      toast.push({
        tone: "success",
        title: editing ? `${draft.name} updated` : `${draft.name} added`,
        body: editing
          ? undefined
          : emailSignIn && draft.role === "learner"
            ? "They can sign in with their work email and will be asked to take an assessment first."
            : "They can sign in with the password you set and will be asked to take an assessment first.",
      });
      setDraft(null);
      router.refresh();
    } catch {
      setError("The connection dropped before that could be saved.");
    } finally {
      setSaving(false);
    }
  };

  const act = async (
    person: PersonRow,
    body: Record<string, unknown>,
    success: string,
  ) => {
    setBusyId(person.id);
    try {
      const response = await fetch("/api/admin/people", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: person.id, ...body }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.push({ tone: "error", title: "That did not work", body: data.error });
        return;
      }
      toast.push({ tone: "success", title: success });
      router.refresh();
    } catch {
      toast.push({ tone: "error", title: "The connection dropped." });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!confirmDelete) return;
    setBusyId(confirmDelete.id);
    try {
      const response = await fetch("/api/admin/people", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: confirmDelete.id }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.push({ tone: "error", title: "Could not remove", body: data.error });
        return;
      }
      toast.push({ tone: "success", title: `${confirmDelete.name} removed` });
      setConfirmDelete(null);
      router.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const departments = [...new Set(people.map((p) => p.department).filter(Boolean))];

  return (
    <div className="space-y-5">
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by name, email, department or role"
          leading={<Search size={14} />}
          aria-label="Search people"
          className="sm:max-w-sm"
        />
        <Select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)}
          aria-label="Filter"
          className="sm:w-52"
        >
          <option value="all">Everyone ({active.length})</option>
          <option value="learner">Learners ({active.filter((p) => p.role === "learner").length})</option>
          <option value="admin">Administrators ({active.filter((p) => p.role === "admin").length})</option>
          <option value="unassigned">
            No job role ({active.filter((p) => p.role === "learner" && !p.jobRoleId).length})
          </option>
          <option value="inactive">Inactive ({people.length - active.length})</option>
        </Select>
        {tenantIds.length > 1 ? (
          <Select value={tenantFilter} onChange={(e) => setTenantFilter(e.target.value)} aria-label="Tenant" className="sm:w-44">
            <option value="">All entities</option>
            {tenantIds.map((t) => (
              <option key={t} value={t}>{t} ({people.filter((p) => (p.tenantId ?? "jazz") === t).length})</option>
            ))}
          </Select>
        ) : null}
        <Button className="sm:ml-auto" variant="secondary" onClick={() => void syncDirectory()} disabled={syncing}>
          {syncing ? <Spinner /> : <RefreshCw size={14} />} {syncing ? "Syncing…" : linked ? "Sync from Nucleus" : "Sync from Microsoft Teams"}
        </Button>
        <Button onClick={() => setDraft(blank())}>
          <Plus size={14} /> Add person
        </Button>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<UserRound size={20} />}
          title="Nobody matches that"
          description="Clear the search or widen the filter."
        />
      ) : (
        <Card variant="raised" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left">
              <thead>
                <tr className="border-b border-line text-label uppercase tracking-[0.05em] text-subtle">
                  <th className="px-4 py-2.5 font-medium">Person</th>
                  <th className="px-4 py-2.5 font-medium">Job role</th>
                  <th className="px-4 py-2.5 font-medium">Department</th>
                  <th className="px-4 py-2.5 text-right font-medium">Measured</th>
                  <th className="px-4 py-2.5 text-right font-medium">Journeys</th>
                  <th className="px-4 py-2.5 text-right font-medium">Time</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p.id} className="border-b border-line last:border-0 hover:bg-sunken/60">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <Avatar
                          initials={p.avatarInitials}
                          size={30}
                          tone={p.role === "admin" ? "inverse" : "brand"}
                        />
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-support font-medium">
                            <span className="truncate">{p.name}</span>
                            {p.role === "admin" ? (
                              <Badge tone="ai">
                                <ShieldCheck size={10} /> Admin
                              </Badge>
                            ) : null}
                            {!p.active ? <Badge tone="neutral">Inactive</Badge> : null}
                            {p.flagged ? (
                              <Badge tone="danger">
                                <ShieldAlert size={10} /> {p.flagged} flagged attempt{p.flagged === 1 ? "" : "s"}
                              </Badge>
                            ) : p.warned ? (
                              <Badge tone="warning">
                                <ShieldAlert size={10} /> Integrity warnings
                              </Badge>
                            ) : null}
                          </p>
                          <p className="truncate text-label text-muted">{p.email}</p>
                          {p.jobTitle || p.grade ? (
                            <p className="truncate text-label text-subtle">
                              {[p.jobTitle, p.grade].filter(Boolean).join(" · ")}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-support">
                      {p.jobRoleId ? (
                        roleName(p.jobRoleId) ? (
                          <span className="flex flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-1.5">
                              {roleName(p.jobRoleId)}
                              {roleGrade(p.jobRoleId) ? (
                                <Badge tone="neutral" size="sm">
                                  {roleGrade(p.jobRoleId)}
                                </Badge>
                              ) : null}
                            </span>
                            <span className="text-label text-subtle">
                              {roleSkills(p.jobRoleId)} skill{roleSkills(p.jobRoleId) === 1 ? "" : "s"}
                              {p.jobRoleSource === "nucleus" ? " · from HR title" : p.jobRoleSource === "manual" ? " · set by admin" : ""}
                            </span>
                          </span>
                        ) : (
                          <span className="text-warning">Role deleted</span>
                        )
                      ) : (
                        <span className="flex flex-col gap-0.5">
                          <span className="text-subtle">—</span>
                          {linked && p.jobTitle && p.jobRoleSource !== "manual" ? (
                            <span className="text-label text-warning">No skills-taxonomy role for this title · assign one</span>
                          ) : null}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-support text-muted">
                      {p.department || "—"}
                      {p.tenantId && p.tenantId !== "jazz" ? <Badge tone="outline" size="sm" className="ml-1.5">{p.tenantId}</Badge> : null}
                    </td>
                    <td className="tnum px-4 py-3 text-right text-support">
                      {p.measured || <span className="text-subtle">0</span>}
                    </td>
                    <td className="tnum px-4 py-3 text-right text-support">
                      {p.plans ? `${p.plans} · ${p.completion}%` : <span className="text-subtle">—</span>}
                    </td>
                    <td className="tnum px-4 py-3 text-right text-support text-muted">
                      {p.minutes ? formatMinutes(p.minutes) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {busyId === p.id ? <Spinner /> : null}
                        <button
                          type="button"
                          title="Skills profile and evidence"
                          aria-label={`${p.name}'s skills profile`}
                          onClick={() => setProfileOf(p)}
                          className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-fg"
                        >
                          <Target size={14} />
                        </button>
                        <button
                          type="button"
                          title="Edit"
                          aria-label={`Edit ${p.name}`}
                          onClick={() =>
                            setDraft({
                              id: p.id,
                              name: p.name,
                              email: p.email,
                              role: p.role,
                              jobRoleId: p.jobRoleId ?? "",
                              department: p.department,
                              location: p.location,
                              manager: p.manager,
                              password: "",
                              active: p.active,
                            })
                          }
                          className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-fg"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          title="Reset learning progress"
                          aria-label={`Reset ${p.name}'s learning progress`}
                          onClick={() =>
                            void act(p, { resetProgress: true }, `${p.name}'s progress reset`)
                          }
                          className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-fg"
                        >
                          <RotateCcw size={14} />
                        </button>
                        {p.id === currentAdminId ? null : (
                          <button
                            type="button"
                            title="Remove"
                            aria-label={`Remove ${p.name}`}
                            onClick={() => setConfirmDelete(p)}
                            className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-label text-muted">
            <span className="tnum">
              Showing {visible.length.toLocaleString()} of {filtered.length.toLocaleString()}
              {filtered.length > visible.length ? " — search by name, email or department to find someone" : ""}
            </span>
            {filtered.length > visible.length ? (
              <Button size="sm" variant="secondary" onClick={() => setShown((n) => n + PAGE * 4)}>
                Show more
              </Button>
            ) : null}
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(draft)}
        onClose={() => {
          setDraft(null);
          setError(null);
        }}
        title={draft?.id ? `Edit ${draft.name}` : "Add a person"}
        description={
          draft?.id
            ? "Changing their job role changes the competencies and target levels they are measured against."
            : "They will be able to sign in immediately and will be asked to take an assessment before any plan is generated."
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving || !draft?.name || !draft?.email}>
              {saving ? <Spinner /> : null}
              {draft?.id ? "Save changes" : "Add person"}
            </Button>
          </>
        }
      >
        {draft ? (
          <div className="space-y-4">
            {error ? <Callout tone="danger">{error}</Callout> : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" htmlFor="p-name">
                <Input
                  id="p-name"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Ayesha Noor"
                />
              </Field>
              <Field label="Work email" htmlFor="p-email">
                <Input
                  id="p-email"
                  type="email"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                  placeholder="name@jazz.com.pk"
                />
              </Field>
              <Field label="Access level" htmlFor="p-role">
                <Select
                  id="p-role"
                  value={draft.role}
                  onChange={(e) => setDraft({ ...draft, role: e.target.value as "admin" | "learner" })}
                >
                  <option value="learner">Learner — their own learning only</option>
                  <option value="admin">Administrator — full platform control</option>
                </Select>
              </Field>
              <Field
                label="Job role"
                htmlFor="p-jobrole"
                hint="Sets which skills they are expected to hold, and at what level."
                optional
              >
                <Select
                  id="p-jobrole"
                  value={draft.jobRoleId}
                  onChange={(e) => setDraft({ ...draft, jobRoleId: e.target.value })}
                >
                  <option value="">No job role</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                      {r.grade ? ` (${r.grade})` : ""}{r.tenantId ? ` · ${r.tenantId}` : ""} — {r.requirements.length} skills
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Department" htmlFor="p-dept" optional>
                <Input
                  id="p-dept"
                  list="departments"
                  value={draft.department}
                  onChange={(e) => setDraft({ ...draft, department: e.target.value })}
                  placeholder="Commercial"
                />
                <datalist id="departments">
                  {departments.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </Field>
              <Field label="Location" htmlFor="p-loc" optional>
                <Input
                  id="p-loc"
                  value={draft.location}
                  onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                  placeholder="Islamabad, Pakistan"
                />
              </Field>
              <Field label="Manager" htmlFor="p-mgr" optional>
                <Input
                  id="p-mgr"
                  value={draft.manager}
                  onChange={(e) => setDraft({ ...draft, manager: e.target.value })}
                />
              </Field>
              <Field
                label={draft.id ? "New password" : "Password"}
                htmlFor="p-pw"
                hint={
                  emailSignIn && draft.role === "learner"
                    ? "Not needed — learners sign in with their work email."
                    : draft.id
                      ? "Leave blank to keep their current password."
                      : "At least 8 characters. Share it with them directly."
                }
                optional={Boolean(draft.id) || (emailSignIn && draft.role === "learner")}
              >
                <Input
                  id="p-pw"
                  type="text"
                  autoComplete="new-password"
                  value={draft.password}
                  onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                  leading={<KeyRound size={14} />}
                  placeholder={draft.id ? "Unchanged" : "at least 8 characters"}
                />
              </Field>
            </div>
            {draft.id ? (
              <label className="flex items-center gap-2.5 rounded-lg bg-sunken px-3 py-2.5 text-support">
                <input
                  type="checkbox"
                  checked={draft.active}
                  onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                  className="h-4 w-4 accent-[var(--brand)]"
                />
                Account is active — an inactive account cannot sign in, but its learning record is
                kept.
              </label>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={`Remove ${confirmDelete?.name ?? ""}?`}
        description="Their account and their entire learning record — assessments, journeys and completions — are deleted. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
              Keep account
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              Remove permanently
            </Button>
          </>
        }
      >
        {confirmDelete ? (
          <p className="text-support text-muted">
            {confirmDelete.assessments} assessment{confirmDelete.assessments === 1 ? "" : "s"},{" "}
            {confirmDelete.plans} journey{confirmDelete.plans === 1 ? "" : "s"} and{" "}
            {formatMinutes(confirmDelete.minutes)} of recorded learning will be removed with them. If
            you only want to stop them signing in, edit the account and clear “active” instead.
          </p>
        ) : null}
      </Modal>
      <PersonSkillsDrawer person={profileOf} onClose={() => setProfileOf(null)} />
    </div>
  );
}
