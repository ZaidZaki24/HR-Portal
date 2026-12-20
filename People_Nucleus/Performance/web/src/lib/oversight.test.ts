import { describe, expect, it } from "vitest";

import { NAV_ITEMS } from "./nav";
import {
  auditVerdict,
  countText,
  OVERSIGHT_TOOLS,
  shareText,
  toolsFor,
  type AuditRun,
} from "./oversight";

const run = (changes: Partial<AuditRun>): AuditRun =>
  ({
    id: 1,
    ok: true,
    entries_checked: 1204,
    broken_entry_id: null,
    problem: null,
    ...changes,
  }) as AuditRun;

describe("oversight", () => {
  it("offers each role only its tools", () => {
    const ids = (roles: string[]) => toolsFor(roles).map((t) => t.id);
    expect(ids(["employee", "cpo"])).toEqual([
      "break-glass",
      "acceptance",
      "audit",
      "calculation-checks",
    ]);
    expect(ids(["employee", "compliance"])).toEqual(["break-glass"]);
    expect(ids(["employee", "hrbp"])).toEqual(["break-glass", "acceptance"]);
    expect(ids(["employee", "people_committee"])).toEqual(["acceptance"]);
    expect(ids(["employee", "group_ceo"])).toEqual(["acceptance"]);
    expect(ids(["employee", "line_manager"])).toEqual([]);
  });

  it("shows the destination to exactly the roles with a tool", () => {
    const nav = NAV_ITEMS.find((item) => item.id === "oversight")!;
    const fromTools = new Set(OVERSIGHT_TOOLS.flatMap((t) => t.roles));
    expect(new Set(nav.roles)).toEqual(fromTools);
  });

  it("shows the backend's shares as they are", () => {
    expect(shareText("75.0")).toBe("75.0%");
    expect(shareText(null)).toBe("None yet");
  });

  it("counts with the right word", () => {
    expect(countText(1, "draft")).toBe("1 draft");
    expect(countText(1204, "entry", "entries")).toBe("1,204 entries");
  });

  it("words a check's result", () => {
    expect(auditVerdict(run({}))).toBe("Whole: 1,204 entries checked");
    expect(
      auditVerdict(
        run({
          ok: false,
          broken_entry_id: 812,
          problem: "entry_hash_mismatch",
        }),
      ),
    ).toBe("Broken at entry 812: the entry was changed");
    expect(
      auditVerdict(
        run({ ok: false, broken_entry_id: 9, problem: "prev_hash_mismatch" }),
      ),
    ).toBe("Broken at entry 9: an entry before it was removed or reordered");
  });
});
