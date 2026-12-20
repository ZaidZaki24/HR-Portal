"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Pencil, Plus, Target, Trash2, Users } from "lucide-react";
import {
  Badge,
  Button,
  Callout,
  Card,
  Chip,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { PROFICIENCY_LABELS } from "@/lib/types";
import { DEPARTMENTS, resolveDepartment } from "@/lib/question-types";
import { DIVISIONS, ORG_DEPARTMENTS } from "@/lib/org-departments";
import type { Competency, JobRole, ProficiencyLevel } from "@/lib/types";
import { LEVELS } from "@/lib/types";

interface Requirement {
  competencyId: string;
  targetLevel: ProficiencyLevel;
  critical: boolean;
}

interface Draft {
  id?: string;
  name: string;
  family: string;
  description: string;
  /** Department question bank; "" infers it from the family. */
  department: string;
  requirements: Requirement[];
}

interface NewCompetency {
  name: string;
  domain: string;
  subSkills: string;
}

const blank = (): Draft => ({ name: "", family: "", description: "", department: "", requirements: [] });
const blankCompetency = (): NewCompetency => ({ name: "", domain: "", subSkills: "" });

export function RolesAdmin({
  roles,
  competencies,
  headcount,
}: {
  roles: JobRole[];
  competencies: Competency[];
  headcount: Record<string, number>;
}) {
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<JobRole | null>(null);

  // Competencies created inside this modal, before the page has refreshed.
  // Held locally so a newly-added one is selectable immediately — a round
  // trip through router.refresh() would close over a stale `competencies`
  // prop and lose the half-filled role the admin is in the middle of.
  const [added, setAdded] = useState<Competency[]>([]);
  const [newCompetency, setNewCompetency] = useState<NewCompetency | null>(null);
  const [addingCompetency, setAddingCompetency] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const catalogue = [...competencies, ...added.filter((a) => !competencies.some((c) => c.id === a.id))];
  const byId = new Map(catalogue.map((c) => [c.id, c]));

  const closeDraft = () => {
    setDraft(null);
    setError(null);
    setNewCompetency(null);
    setAddError(null);
  };

  const createCompetency = async () => {
    if (!newCompetency || !draft) return;
    setAddingCompetency(true);
    setAddError(null);
    try {
      const response = await fetch("/api/framework", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newCompetency.name,
          domain: newCompetency.domain,
          // Newlines and semicolons only. Splitting on commas shreds a
          // pasted description — "design, train, fine-tune" becomes three
          // sub-skills — and the diagnostic then spreads its questions
          // across fragments instead of topics.
          subSkills: newCompetency.subSkills
            .split(/[;\n]/)
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      const data = (await response.json()) as { competency?: Competency; error?: string };
      if (!response.ok || !data.competency) {
        setAddError(data.error ?? "That competency could not be added.");
        return;
      }
      // Added to the framework AND ticked on this role — adding one here
      // always means you want it, so making the admin tick it again would
      // just be a step that can be forgotten.
      setAdded((prev) => [...prev, data.competency!]);
      setDraft({
        ...draft,
        requirements: [
          ...draft.requirements,
          { competencyId: data.competency.id, targetLevel: 3, critical: false },
        ],
      });
      setNewCompetency(null);
    } catch {
      setAddError("The connection dropped before that could be added.");
    } finally {
      setAddingCompetency(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/roles", {
        method: draft.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "That could not be saved.");
        return;
      }
      const count = draft.requirements.length;
      toast.push({
        tone: "success",
        title: draft.id ? `${draft.name} updated` : `${draft.name} created`,
        body: `Everyone in this role now inherits ${count} competenc${count === 1 ? "y" : "ies"}.`,
      });
      setAdded([]);
      closeDraft();
      router.refresh();
    } catch {
      setError("The connection dropped before that could be saved.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!confirmDelete) return;
    const response = await fetch("/api/admin/roles", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: confirmDelete.id }),
    });
    const data = (await response.json()) as { error?: string };
    if (!response.ok) {
      toast.push({ tone: "error", title: "Could not delete the role", body: data.error });
      return;
    }
    toast.push({ tone: "success", title: `${confirmDelete.name} deleted` });
    setConfirmDelete(null);
    router.refresh();
  };

  const toggleRequirement = (competencyId: string) => {
    if (!draft) return;
    const existing = draft.requirements.find((r) => r.competencyId === competencyId);
    setDraft({
      ...draft,
      requirements: existing
        ? draft.requirements.filter((r) => r.competencyId !== competencyId)
        : [...draft.requirements, { competencyId, targetLevel: 3, critical: false }],
    });
  };

  const updateRequirement = (competencyId: string, patch: Partial<Requirement>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      requirements: draft.requirements.map((r) =>
        r.competencyId === competencyId ? { ...r, ...patch } : r,
      ),
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Roles & competencies"
        title="The competency model, per role"
        actions={
          <Button onClick={() => setDraft(blank())}>
            <Plus size={14} /> New role
          </Button>
        }
      />

      {roles.length === 0 ? (
        <EmptyState
          icon={<Target size={20} />}
          title="No job roles yet"
          description="Create the first role and choose which competencies it requires. Until a learner has a role, the platform has no target to measure them against."
          action={
            <Button onClick={() => setDraft(blank())}>
              <Plus size={14} /> Create a role
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {roles.map((role) => {
            const people = headcount[role.id] ?? 0;
            const missing = role.requirements.filter((r) => !byId.has(r.competencyId));
            return (
              <Card key={role.id} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-body font-semibold tracking-[-0.01em]">{role.name}</h3>
                      <Badge tone="neutral">{role.family}</Badge>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-label text-muted">
                      <Users size={12} />
                      {people} {people === 1 ? "person" : "people"}
                      <span className="text-subtle">·</span>
                      {role.requirements.length} competenc
                      {role.requirements.length === 1 ? "y" : "ies"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Edit ${role.name}`}
                      onClick={() =>
                        setDraft({
                          id: role.id,
                          name: role.name,
                          family: role.family,
                          description: role.description,
                          department: role.department ?? "",
                          requirements: role.requirements.map((r) => ({ ...r })),
                        })
                      }
                      className="rounded-md p-1.5 text-muted hover:bg-sunken hover:text-fg"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${role.name}`}
                      onClick={() => setConfirmDelete(role)}
                      className="rounded-md p-1.5 text-muted hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {role.description ? (
                  <p className="mt-2 text-support leading-relaxed text-muted">{role.description}</p>
                ) : null}

                {missing.length ? (
                  <Callout tone="warning" className="mt-3" icon={<AlertTriangle size={14} />}>
                    {missing.length} requirement{missing.length === 1 ? "" : "s"} point at a
                    competency that no longer exists in the framework. Edit the role to clear them.
                  </Callout>
                ) : null}

                {role.requirements.length ? (
                  // Names only. The target level still drives measurement and
                  // planning — it is set in the editor and shown there — but on
                  // a card that exists to answer "what does this role need?"
                  // a meter per row is noise. Critical stays, because it is the
                  // one distinction that changes what the planner does first.
                  <ul className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                    {role.requirements
                      .slice()
                      .sort((a, b) => Number(b.critical) - Number(a.critical))
                      .map((r) => (
                        <li key={r.competencyId}>
                          <Chip as="span" tone={r.critical ? "brand" : "default"}>
                            {byId.get(r.competencyId)?.name ?? r.competencyId}
                            {/* Spelled out, not just tinted — colour alone
                                would not carry this to everyone. */}
                            {r.critical ? (
                              <span className="text-[10px] font-semibold uppercase tracking-[0.06em] opacity-70">
                                Critical
                              </span>
                            ) : null}
                          </Chip>
                        </li>
                      ))}
                  </ul>
                ) : (
                  <p className="mt-4 border-t border-line pt-4 text-support text-warning">
                    No competencies set. Learners in this role have nothing to be measured against.
                  </p>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(draft)}
        onClose={closeDraft}
        size="lg"
        title={draft?.id ? `Edit ${draft.name}` : "New job role"}
        description="Everyone assigned this role inherits the competencies below at the level set here. Mark a competency critical when someone cannot do the job without it — the planner closes critical gaps first."
        footer={
          <>
            <Button variant="ghost" onClick={closeDraft}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving || !draft?.name.trim()}>
              {saving ? <Spinner /> : null}
              {draft?.id ? "Save role" : "Create role"}
            </Button>
          </>
        }
      >
        {draft ? (
          <div className="space-y-5">
            {error ? <Callout tone="danger">{error}</Callout> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Role name" htmlFor="r-name">
                <Input
                  id="r-name"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Commercial Manager"
                />
              </Field>
              <Field label="Job family" htmlFor="r-family" optional>
                <Input
                  id="r-family"
                  value={draft.family}
                  onChange={(e) => setDraft({ ...draft, family: e.target.value })}
                  placeholder="Commercial"
                />
              </Field>
            </div>

            <Field
              label="Department (for assessment questions)"
              htmlFor="r-dept"
              hint={`Questions are written around this department's real work. Automatic currently picks ${resolveDepartment({ roleText: `${draft.family} ${draft.name} ${draft.description}` }).name}.`}
            >
              <Select id="r-dept" value={draft.department} onChange={(e) => setDraft({ ...draft, department: e.target.value })}>
                <option value="">Automatic — from the job family</option>
                {DIVISIONS.map((division) => (
                  <optgroup key={division} label={division}>
                    {ORG_DEPARTMENTS.filter((x) => x.division === division).map((x) => (
                      <option key={x.id} value={x.id}>{x.name}</option>
                    ))}
                  </optgroup>
                ))}
                <optgroup label="Generic banks">
                  {DEPARTMENTS.map((x) => (
                    <option key={x.id} value={x.id}>{x.name}</option>
                  ))}
                </optgroup>
              </Select>
            </Field>

            <Field label="What this role is accountable for" htmlFor="r-desc" optional>
              <Textarea
                id="r-desc"
                rows={2}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                placeholder="Owns revenue for a product line, including pricing decisions and the commercial case for new propositions."
              />
            </Field>

            <div>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="text-support font-medium">Functional competencies</span>
                <span className="text-label text-muted">
                  {draft.requirements.length} of {catalogue.length} selected
                </span>
              </div>

              {catalogue.length === 0 ? (
                <p className="rounded-md px-3 py-4 text-support text-muted shadow-[inset_0_0_0_1px_var(--line-strong)]">
                  The framework is empty. Add the first competency below — a role with none gives
                  the assessment nothing to measure.
                </p>
              ) : null}

              <ul className="divide-y divide-rule-soft overflow-hidden rounded-md shadow-[inset_0_0_0_1px_var(--line-strong)]">
                {catalogue.map((c) => {
                  const req = draft.requirements.find((r) => r.competencyId === c.id);
                  return (
                    <li key={c.id} className={req ? "bg-brand-soft/40" : ""}>
                      <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                        <label className="flex min-w-0 flex-1 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={Boolean(req)}
                            onChange={() => toggleRequirement(c.id)}
                            className="h-4 w-4 shrink-0 accent-[var(--brand)]"
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-support font-medium">{c.name}</span>
                            <span className="block truncate text-label text-muted">
                              {c.domain}
                            </span>
                          </span>
                        </label>

                        {req ? (
                          <div className="flex items-center gap-3">
                            <label className="flex items-center gap-2">
                              <span className="text-label text-muted">Target</span>
                              <select
                                value={req.targetLevel}
                                onChange={(e) =>
                                  updateRequirement(c.id, {
                                    targetLevel: Number(e.target.value) as ProficiencyLevel,
                                  })
                                }
                                aria-label={`Target level for ${c.name}`}
                                className="h-8 rounded-md bg-surface px-2 text-support shadow-[inset_0_0_0_1px_var(--line-strong)]"
                              >
                                {LEVELS.map((l) => (
                                  <option key={l} value={l}>
                                    {l} · {PROFICIENCY_LABELS[l]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="flex items-center gap-1.5 text-label text-muted">
                              <input
                                type="checkbox"
                                checked={req.critical}
                                onChange={(e) =>
                                  updateRequirement(c.id, { critical: e.target.checked })
                                }
                                className="h-3.5 w-3.5 accent-[var(--danger)]"
                              />
                              Critical
                            </label>
                          </div>
                        ) : null}
                      </div>
                      {req ? (
                        <p className="px-3 pb-2.5 pl-[34px] text-label leading-relaxed text-muted">
                          Level {req.targetLevel}: {c.levelDescriptors[req.targetLevel]}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              {/* Defining a role is the moment an admin discovers the
                  framework is missing something. Sending them to another
                  screen at that point loses the half-filled role. */}
              {newCompetency ? (
                <div className="mt-3 space-y-3 rounded-md bg-sunken p-3 shadow-[inset_0_0_0_1px_var(--line-strong)]">
                  {addError ? <Callout tone="danger">{addError}</Callout> : null}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Competency name" htmlFor="c-name">
                      <Input
                        id="c-name"
                        autoFocus
                        value={newCompetency.name}
                        onChange={(e) =>
                          setNewCompetency({ ...newCompetency, name: e.target.value })
                        }
                        placeholder="Pricing Strategy"
                      />
                    </Field>
                    <Field label="Domain" htmlFor="c-domain" optional>
                      <Input
                        id="c-domain"
                        value={newCompetency.domain}
                        onChange={(e) =>
                          setNewCompetency({ ...newCompetency, domain: e.target.value })
                        }
                        placeholder="Commercial"
                      />
                    </Field>
                  </div>
                  <Field
                    label="Sub-skills"
                    htmlFor="c-subskills"
                    hint="One per line. Each is a distinct topic the diagnostic can test on its own — that is how a plan targets the part someone is actually missing instead of the whole competency. Do not paste level descriptions here."
                  >
                    <Textarea
                      id="c-subskills"
                      rows={4}
                      value={newCompetency.subSkills}
                      onChange={(e) =>
                        setNewCompetency({ ...newCompetency, subSkills: e.target.value })
                      }
                      placeholder={"Price elasticity\nMargin modelling\nCompetitor benchmarking\nDiscount governance"}
                    />
                  </Field>
                  <p className="text-label leading-relaxed text-muted">
                    Level descriptors are drafted for you and can be refined in Framework &
                    content. Refine them before this competency is assessed for real.
                  </p>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setNewCompetency(null);
                        setAddError(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={() => void createCompetency()}
                      disabled={addingCompetency || !newCompetency.name.trim()}
                    >
                      {addingCompetency ? <Spinner /> : null}
                      Add competency
                    </Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setNewCompetency(blankCompetency())}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md py-2.5 text-support font-medium text-brand shadow-[inset_0_0_0_1px_var(--line-strong)] hover:bg-brand-soft"
                >
                  <Plus size={14} /> Define a new competency
                </button>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title={`Delete ${confirmDelete?.name ?? ""}?`}
        description="The role and its competency requirements are removed. Learning plans already generated are not affected."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
              Keep role
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              Delete role
            </Button>
          </>
        }
      />
    </div>
  );
}
