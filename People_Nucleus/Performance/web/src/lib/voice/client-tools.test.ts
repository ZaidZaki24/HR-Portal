import { describe, expect, it } from "vitest";

import { sourceList, uiTarget } from "./client-tools";

describe("uiTarget (the assistant's screen moves, A-87)", () => {
  it("opens only the portal's own pages", () => {
    expect(uiTarget({ kind: "open", target: "/team" })).toBe("/team");
    expect(uiTarget({ kind: "open", target: "/?year=2039" })).toBe(
      "/?year=2039",
    );
    expect(uiTarget({ kind: "open", target: "/dev" })).toBeNull();
    // A-115: Settings, for the CPO's refused changes.
    expect(uiTarget({ kind: "open", target: "/settings" })).toBe("/settings");
    // A-173: Pay data, where reference files are loaded and checked.
    expect(uiTarget({ kind: "open", target: "/pay-data" })).toBe("/pay-data");
    // A-188: Pay, a person's record or the holds, and one Pay data file.
    expect(uiTarget({ kind: "open", target: "/pay?person=P012" })).toBe(
      "/pay?person=P012",
    );
    expect(uiTarget({ kind: "open", target: "/pay?tab=holds" })).toBe(
      "/pay?tab=holds",
    );
    // A-212: the bonus, one person's in a year.
    expect(
      uiTarget({
        kind: "open",
        target: "/pay?tab=bonus&year=2026&person=P012",
      }),
    ).toBe("/pay?tab=bonus&year=2026&person=P012");
    // A-305: the year's committee packs (status only by voice).
    expect(uiTarget({ kind: "open", target: "/pay?tab=packs&year=2026" })).toBe(
      "/pay?tab=packs&year=2026",
    );
    // A-200: Ratings, one person's or the cycle.
    expect(
      uiTarget({
        kind: "open",
        target: "/ratings?tab=people&year=2026&person=P012",
      }),
    ).toBe("/ratings?tab=people&year=2026&person=P012");
    expect(uiTarget({ kind: "open", target: "/ratings/2026" })).toBeNull();
    const upload = "/pay-data/benchmarks/0b6a3c1e-9f2d-4c1b-8a7e-2d4f6b8c0e1a";
    expect(uiTarget({ kind: "open", target: upload })).toBe(upload);
    expect(
      uiTarget({ kind: "open", target: "/pay-data/benchmarks/../../settings" }),
    ).toBeNull();
    expect(
      uiTarget({ kind: "open", target: "https://evil.example" }),
    ).toBeNull();
    expect(uiTarget({ kind: "open", target: "//evil.example/x" })).toBeNull();
    expect(uiTarget({ kind: "open", target: "/team/../settings" })).toBeNull();
  });

  it("refuses script addresses, odd encodings and unknown kinds (VH-3)", () => {
    for (const target of [
      "javascript:alert(1)",
      " javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "/\\evil.example",
      "/%2e%2e/settings",
      "/team%2F..%2Fsettings",
      "\u0000/team",
    ]) {
      expect(uiTarget({ kind: "open", target }), target).toBeNull();
    }
    expect(uiTarget({ kind: "navigate_away", target: "/team" })).toBeNull();
  });

  it("opens a scorecard's page, and a card's own page, but nothing else", () => {
    const id = "0b8f6f7e-7b0e-4a39-9d9e-6c3f5d2a1b11";
    expect(uiTarget({ kind: "open", target: `/scorecards/${id}` })).toBe(
      `/scorecards/${id}`,
    );
    expect(uiTarget({ kind: "open", target: "/scorecards/new" })).toBeNull();
    // A-150: a scorecard's forecast section and the ELT notes; no other section.
    expect(
      uiTarget({ kind: "open", target: `/scorecards/${id}#forecast` }),
    ).toBe(`/scorecards/${id}#forecast`);
    expect(
      uiTarget({ kind: "open", target: `/scorecards/${id}#elsewhere` }),
    ).toBe(`/scorecards/${id}`);
    expect(uiTarget({ kind: "open", target: "/team#forecast" })).toBe("/team");
    // A-220: the Past years section, on My performance and Ratings only.
    expect(uiTarget({ kind: "open", target: "/?owner=P024#past-years" })).toBe(
      "/?owner=P024#past-years",
    );
    expect(
      uiTarget({
        kind: "open",
        target: "/ratings?tab=people&person=P024#past-years",
      }),
    ).toBe("/ratings?tab=people&person=P024#past-years");
    expect(uiTarget({ kind: "open", target: "/team#past-years" })).toBe(
      "/team",
    );
    expect(
      uiTarget({
        kind: "open",
        target: "/scorecards/forecast-notes?year=2027",
      }),
    ).toBe("/scorecards/forecast-notes?year=2027");
    // A-161: the plan year's reward rules and the calculation checks.
    expect(uiTarget({ kind: "open", target: "/reward-rules/2027" })).toBe(
      "/reward-rules/2027",
    );
    expect(uiTarget({ kind: "open", target: "/reward-rules/checks" })).toBe(
      "/reward-rules/checks",
    );
    expect(
      uiTarget({ kind: "open", target: "/reward-rules/20270" }),
    ).toBeNull();
    expect(
      uiTarget({
        kind: "show_card",
        target: "x.y",
        words: `/scorecards/${id}`,
      }),
    ).toBe(`/scorecards/${id}`);
    expect(
      uiTarget({
        kind: "show_card",
        target: "x.y",
        words: "/scorecards?year=2027",
      }),
    ).toBe("/scorecards?year=2027");
    expect(
      uiTarget({ kind: "show_card", target: "x.y", words: "/settings" }),
    ).toBeNull();
    // A-115: a check-in's page, and the lists a card's item lives in.
    expect(uiTarget({ kind: "open", target: `/check-ins/${id}` })).toBe(
      `/check-ins/${id}`,
    );
    expect(uiTarget({ kind: "open", target: "/check-ins/x" })).toBeNull();
    for (const words of [
      `/check-ins/${id}`,
      "/team",
      "/feedback",
      "/notifications",
    ]) {
      expect(uiTarget({ kind: "show_card", target: "x.y", words }), words).toBe(
        words,
      );
    }
    expect(
      uiTarget({ kind: "show_card", target: "x.y", words: "/oversight" }),
    ).toBeNull();
  });

  it("focuses a person in the people graph, in the plan year shown", () => {
    expect(uiTarget({ kind: "focus_person", target: "P012" }, 2039)).toBe(
      "/organisation?view=people&person=P012&year=2039",
    );
    expect(uiTarget({ kind: "focus_person", target: "P012?x=1" })).toBeNull();
  });

  it("opens forms with the person's words, never anything else", () => {
    expect(
      uiTarget({
        kind: "draft_kpi",
        target: "/kpis/new?year=2039",
        words: "Sign 400 merchants by June",
      }),
    ).toBe("/kpis/new?year=2039&words=Sign%20400%20merchants%20by%20June");
    expect(
      uiTarget({ kind: "draft_kpi", target: "/team", words: "x" }),
    ).toBeNull();
    expect(
      uiTarget({ kind: "give_feedback", target: "P013", words: "Great work" }),
    ).toBe("/feedback/new?about=P013&text=Great%20work");
    expect(uiTarget({ kind: "book_check_in", target: "P012" })).toBe(
      "/check-ins/new?employee=P012",
    );
    expect(uiTarget({ kind: "approve_all", target: "/team" })).toBeNull();
  });
});

describe("cards (step 2)", () => {
  it("opens the card's KPI page beside it, and nothing else", () => {
    const id = "0a765bc2-4603-4c50-8b6c-04047b6df152";
    expect(
      uiTarget({
        kind: "show_card",
        target: "signed.card",
        words: `/kpis/${id}`,
      }),
    ).toBe(`/kpis/${id}`);
    expect(
      uiTarget({ kind: "show_card", target: "x", words: "/settings" }),
    ).toBeNull();
    expect(uiTarget({ kind: "dismiss", target: "" })).toBeNull();
  });
});

describe("sourceList", () => {
  it("reads both shapes and keeps a few", () => {
    expect(sourceList(["A", " B "])).toEqual(["A", "B"]);
    expect(sourceList("A | B")).toEqual(["A", "B"]);
    expect(sourceList(undefined)).toEqual([]);
  });
});
