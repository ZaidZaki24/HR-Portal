import type { components } from "@/lib/api/schema";

/**
 * The Oversight screens (plan 3C): break-glass, the monthly AI acceptance
 * report and the audit-chain check. Formatting only: every figure is worked
 * out by the backend, and the backend decides who sees each one.
 */

export type AcceptanceReport = components["schemas"]["AcceptanceReport"];
export type AcceptanceRow = components["schemas"]["AcceptanceCounts"];
export type EntityRow = components["schemas"]["EntityAcceptance"];
export type ManagerRow = components["schemas"]["ManagerAcceptance"];
export type AuditCheckList = components["schemas"]["AuditCheckList"];
export type AuditRun = components["schemas"]["AuditCheckOut"];

export type OversightTool = {
  id: "break-glass" | "acceptance" | "audit" | "calculation-checks";
  label: string;
  href: string;
  description: string;
  roles: readonly string[];
};

/** Where each tool is offered; the backend decides what each one shows. */
export const OVERSIGHT_TOOLS: readonly OversightTool[] = [
  {
    id: "break-glass",
    label: "Break-glass access",
    href: "/oversight/break-glass",
    description:
      "Ask for, approve or end time-limited access to one person's goals for an investigation.",
    // R-08: HRBP or Compliance asks; the CPO approves.
    roles: ["hrbp", "compliance", "cpo"],
  },
  {
    id: "acceptance",
    label: "AI acceptance",
    href: "/oversight/acceptance",
    description:
      "How often people accept, edit or reject the AI agents' drafts, month by month.",
    // R-09, A-26.
    roles: ["people_committee", "cpo", "group_ceo", "hrbp"],
  },
  {
    id: "audit",
    label: "Audit log",
    href: "/oversight/audit",
    description:
      "The daily check that no audit entry has been changed or removed.",
    // A-28.
    roles: ["cpo"],
  },
  {
    id: "calculation-checks",
    label: "Calculation checks",
    href: "/reward-rules/checks",
    description:
      "The nightly check that stored calculations still give the same result.",
    // A-162: Rewards and the CPO; Rewards reaches it from Reward rules.
    roles: ["cpo"],
  },
];

export function toolsFor(roles: readonly string[]): OversightTool[] {
  return OVERSIGHT_TOOLS.filter((tool) =>
    tool.roles.some((role) => roles.includes(role)),
  );
}

/** "75.0%"; "None yet" while no draft has an outcome. */
export function shareText(percent: string | null): string {
  return percent === null ? "None yet" : `${percent}%`;
}

const COUNT = new Intl.NumberFormat("en-GB");

/** "1 draft", "1,204 drafts"; "1 entry", "12 entries". */
export function countText(
  count: number,
  one: string,
  many = `${one}s`,
): string {
  return `${COUNT.format(count)} ${count === 1 ? one : many}`;
}

/** One run of the audit-chain check, in words. */
export function auditVerdict(run: AuditRun): string {
  const checked = countText(run.entries_checked, "entry", "entries");
  if (run.ok) return `Whole: ${checked} checked`;
  return `Broken at entry ${run.broken_entry_id}: ${run.problem === "prev_hash_mismatch" ? "an entry before it was removed or reordered" : "the entry was changed"}`;
}
