import { describe, expect, it } from "vitest";

import {
  alignmentOrder,
  attentionBelow,
  goalHref,
  goalLabel,
  lineLabel,
  peopleGraph,
  servesText,
  treeNode,
  type Alignment,
  type TheirKpi,
  type YourGoal,
} from "./organisation";
import type { TeamRow } from "./views";

function row(
  ref: string,
  name: string,
  manager: [string, string] | null,
  extra: Partial<TeamRow> = {},
): TeamRow {
  return {
    person: { person_ref: ref, display_name: name },
    manager: manager
      ? { person_ref: manager[0], display_name: manager[1] }
      : null,
    unit_name: "JazzCash",
    drafted: 0,
    submitted: 0,
    active: 1,
    allocated_percent: "60",
    overdue: [],
    feedback_count: 0,
    last_check_in: null,
    can_book_check_in: true,
    ...extra,
  };
}

const fatima = {
  person_ref: "P011",
  display_name: "Fatima Zaidi",
  unit_name: "JazzCash",
  reporting_line: [
    { person_ref: "P010", display_name: "Usman Tariq", unit_name: "JazzCash" },
    { person_ref: "P004", display_name: "Omar Farooq", unit_name: "JazzCash" },
  ],
};

describe("peopleGraph", () => {
  it("hangs a manager's reports under them and the line above them", () => {
    const graph = peopleGraph(fatima, [
      row("P012", "Ali Raza", ["P011", "Fatima Zaidi"]),
      row("P013", "Zainab", ["P011", "Fatima Zaidi"]),
    ]);
    expect(graph.roots).toEqual(["P004"]);
    expect(graph.children.P004).toEqual(["P010"]);
    expect(graph.children.P010).toEqual(["P011"]);
    expect(graph.children.P011).toEqual(["P012", "P013"]);
    expect(graph.nodes.P011.me).toBe(true);
    expect(graph.nodes.P010.kind).toBe("above");
    expect(graph.nodes.P010.href).toBeNull();
    expect(graph.nodes.P012.href).toBe("/?owner=P012");
    // Their goals may be read, so clicking them opens the alignment (A-85);
    // the viewer and the line above them do not.
    expect(graph.nodes.P012.align).toBe(true);
    expect(graph.nodes.P012.canBook).toBe(true);
    expect(graph.nodes.P011.align).toBeUndefined();
    expect(graph.nodes.P010.align).toBeUndefined();
    expect(new Set(graph.open)).toEqual(new Set(["P004", "P010", "P011"]));
  });

  it("gives an employee with no team only themselves and the line above", () => {
    const graph = peopleGraph(
      {
        person_ref: "P012",
        display_name: "Ali Raza",
        unit_name: "JazzCash",
        reporting_line: [
          {
            person_ref: "P011",
            display_name: "Fatima Zaidi",
            unit_name: "JazzCash",
          },
        ],
      },
      [],
    );
    expect(Object.keys(graph.nodes).sort()).toEqual(["P011", "P012"]);
    expect(graph.children.P011).toEqual(["P012"]);
  });

  it("starts a branch whose manager is out of view at the top", () => {
    const graph = peopleGraph({ ...fatima, reporting_line: [] }, [
      row("P099", "Somebody Else", ["P500", "Out Of Scope"]),
    ]);
    expect(graph.roots.sort()).toEqual(["P011", "P099"]);
    expect(graph.nodes.P500).toBeUndefined();
  });

  it("counts overdue work below a person, for tinting their branch", () => {
    const graph = peopleGraph(fatima, [
      row("P012", "Ali Raza", ["P011", "Fatima Zaidi"], {
        overdue: [
          {
            code: "waiting_agreement",
            kpi_id: "k1",
            kpi_name: "Cut onboarding time",
            since: "2027-01-02",
            text: "Waiting for agreement for 7 working days",
          },
        ],
      }),
    ]);
    expect(graph.nodes.P012.status?.text).toBe("1 overdue");
    expect(attentionBelow(graph, "P011")).toBe(1);
    expect(attentionBelow(graph, "P004")).toBe(1);
  });
});

describe("treeNode", () => {
  it("words a KPI from the tree, linking to its page", () => {
    const node = treeNode({
      type: "kpi",
      id: "k1",
      name: "Cut onboarding time",
      owner: { person_ref: "P012", display_name: "Ali Raza" },
      status: "submitted",
      weight_percent: "32",
      children_count: 0,
      progress_percent: "75.0",
    });
    expect(node.id).toBe("kpi:k1");
    expect(node.progress).toBe("75.0");
    expect(node.facts).toContainEqual(["Progress", "75.0% of target"]);
    expect(node.status).toEqual({
      text: "Waiting for agreement",
      tone: "warning",
    });
    expect(node.href).toBe("/kpis/k1");
    expect(node.below).toBe(0);
    expect(node.weight).toBe("32%");
  });
});

describe("alignment (A-85)", () => {
  const goal = (type: YourGoal["type"], id: string, name: string) => ({
    type,
    id,
    name,
    status: null,
    weight_percent: null,
    progress_percent: null,
  });
  const theirs = (id: string, feeds: ReturnType<typeof goal>[]): TheirKpi => ({
    id,
    name: `KPI ${id}`,
    kpi_type: "quant_up",
    status: "active",
    unit: null,
    target: "400",
    weight_percent: "20",
    progress_percent: null,
    latest_actual: null,
    latest_period: null,
    path: [],
    feeds,
  });
  const own = goal("kpi", "g1", "Merchant growth");
  const team = goal("team_kpi", "g2", "Lahore merchants");
  const alignment: Alignment = {
    person: { person_ref: "P012", display_name: "Ali Raza" },
    plan_year: 2027,
    linked_weight_percent: "40",
    allocated_percent: "60",
    yours: [own, team],
    theirs: [
      theirs("loose", []),
      theirs("team", [team]),
      theirs("both", [team, own]),
    ],
  };

  it("orders their KPIs by the goal they serve, loose ones last", () => {
    expect(alignmentOrder(alignment).map((kpi) => kpi.id)).toEqual([
      "both",
      "team",
      "loose",
    ]);
  });

  it("says in words which of your goals each KPI serves", () => {
    expect(servesText(theirs("x", []))).toBe("Not under any of your goals.");
    expect(servesText(theirs("x", [own]))).toBe(
      "Serves your KPI Merchant growth.",
    );
    expect(servesText(theirs("x", [team, own]))).toBe(
      "Serves your team KPI Lahore merchants and your KPI Merchant growth.",
    );
    expect(goalLabel(team)).toBe("Team KPI you gave");
    expect(goalLabel(own)).toBe("Your KPI");
  });

  it("names a line of a scorecard you enter as one of your goals (A-116)", () => {
    const line = goal("scorecard_line", "l1", "Future Ready Talent");
    expect(goalLabel(line)).toBe("Your scorecard line");
    expect(servesText(theirs("x", [line]))).toBe(
      "Serves your scorecard line Future Ready Talent.",
    );
    expect(goalHref(line)).toBe("/cascade/scorecard_line/l1");
    expect(goalHref(own)).toBe("/kpis/g1");
    expect(goalHref(team)).toBe("/team/team-kpis/g2");
  });
});

describe("what each person above the viewer is to them (A-105)", () => {
  it("names the manager first, then the titles the API gives", () => {
    expect(lineLabel(0, ["Manager"])).toBe("Your manager");
    expect(lineLabel(0, ["Manager", "HOD"])).toBe("Your manager · HOD");
    expect(lineLabel(1, ["HOD"])).toBe("HOD");
    expect(lineLabel(2, [])).toBe("Your line");
    expect(lineLabel(3, ["Divisional head"])).toBe("Divisional head");
    expect(lineLabel(4, ["CEO"])).toBe("CEO");
  });
});
