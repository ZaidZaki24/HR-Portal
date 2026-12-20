import { describe, expect, it } from "vitest";

import {
  duration,
  heatLevel,
  monthLabel,
  nodePage,
  stateSummary,
  treeHref,
} from "./views";

describe("views", () => {
  it("words a person's KPI states", () => {
    expect(stateSummary({ active: 2, submitted: 1, drafted: 1 })).toBe(
      "2 active, 1 waiting for agreement, 1 draft",
    );
    expect(stateSummary({ active: 0, submitted: 0, drafted: 2 })).toBe(
      "2 drafts",
    );
    expect(stateSummary({ active: 0, submitted: 0, drafted: 0 })).toBe(
      "No KPIs yet",
    );
  });

  it("colours a heat-map cell from the backend's share", () => {
    expect(heatLevel(null)).toBe(0);
    expect(heatLevel("0.0")).toBe(1);
    expect(heatLevel("20.0")).toBe(2);
    expect(heatLevel("50.0")).toBe(3);
    expect(heatLevel("100.0")).toBe(4);
  });

  it("links tree nodes to the tree and to their own pages", () => {
    expect(treeHref("scorecard_line", "l1")).toBe("/cascade/scorecard_line/l1");
    expect(nodePage({ type: "kpi", id: "k1" })).toBe("/kpis/k1");
    expect(nodePage({ type: "scorecard_line", id: "l1" }, "s1")).toBe(
      "/scorecards/s1",
    );
    expect(nodePage({ type: "scorecard_line", id: "l1" })).toBeNull();
  });

  it("words durations and months", () => {
    expect(duration(45)).toBe("45 s");
    expect(duration(150)).toBe("2 min 30 s");
    expect(duration(600)).toBe("10 min");
    expect(monthLabel("2026-10-01")).toBe("October 2026");
  });
});
