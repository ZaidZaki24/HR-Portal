import { describe, expect, it } from "vitest";

import {
  answeredText,
  askSchema,
  excerpt,
  fromText,
  giveBody,
  giveSchema,
  kindLabel,
  listRows,
  upwardStatusText,
  type FeedbackItem,
  type GiveValues,
  type UpwardView,
} from "./feedback";

const ALI = { person_ref: "P012", display_name: "Ali Raza" };
const ZAINAB = { person_ref: "P013", display_name: "Zainab Hussain" };

function item(overrides: Partial<FeedbackItem>): FeedbackItem {
  return {
    id: "f1",
    kind: "peer",
    about: ALI,
    giver: ZAINAB,
    show_name: true,
    kpi: null,
    text: "Helpful in the merchant drive.",
    created_at: "2026-10-11T09:00:00Z",
    request_id: null,
    upward_round: null,
    given_by_me: false,
    ...overrides,
  };
}

describe("who feedback is from", () => {
  it("names the giver, or says the name is not shown (A-48)", () => {
    expect(fromText(item({}))).toBe("Zainab Hussain");
    expect(fromText(item({ giver: null, show_name: false }))).toBe(
      "Name not shown",
    );
  });

  it("is you for what you gave, and the person for a self-reflection", () => {
    expect(fromText(item({ given_by_me: true }))).toBe("You");
    expect(fromText(item({ kind: "self_reflection", giver: ALI }))).toBe(
      "Ali Raza",
    );
  });

  it("labels each kind in plain words", () => {
    expect(kindLabel("upward")).toBe("Upward feedback");
    expect(kindLabel("something_new")).toBe("something_new");
  });
});

describe("excerpts", () => {
  it("keeps short text whole and cuts long text on one line", () => {
    expect(excerpt("Clear  plan.\nGood follow-through.")).toBe(
      "Clear plan. Good follow-through.",
    );
    const long = excerpt("a".repeat(200), 20);
    expect(long).toHaveLength(20);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("the combined upward view (A-47)", () => {
  const view = (overrides: Partial<UpwardView>): UpwardView => ({
    manager: ALI,
    round: "2026-H2",
    answers: 0,
    min_answers: 3,
    texts: null,
    rounds: ["2026-H2"],
    open_round: null,
    ...overrides,
  });

  it("says how many more answers are needed below three", () => {
    expect(upwardStatusText(view({ answers: 0 }))).toContain(
      "You see the answers once 3 more people answer",
    );
    expect(upwardStatusText(view({ answers: 2 }))).toContain(
      "2 people have answered in 2026-H2. You see the answers once 1 more person answers.",
    );
  });

  it("says the answers are shown together once ready", () => {
    expect(
      upwardStatusText(view({ answers: 4, texts: ["a", "b", "c", "d"] })),
    ).toContain("without names");
    expect(upwardStatusText(view({ round: null }))).toBe(
      "No upward feedback round yet.",
    );
  });
});

describe("requests", () => {
  it("counts the answers", () => {
    expect(
      answeredText({
        asked: [
          { person: ALI, answered: true },
          { person: ZAINAB, answered: false },
        ],
      }),
    ).toBe("1 of 2 answered");
  });
});

describe("My performance's list (A-59)", () => {
  it("lists KPIs first, then feedback, each with its own row id", () => {
    const rows = listRows(
      [{ id: "k1" }],
      [item({ id: "f1" }), item({ id: "f2" })],
    );
    expect(rows.map((r) => [r.type, r.id])).toEqual([
      ["kpi", "kpi-k1"],
      ["feedback", "feedback-f1"],
      ["feedback", "feedback-f2"],
    ]);
  });
});

describe("the give form", () => {
  const values = (overrides: Partial<GiveValues>): GiveValues => ({
    kind: "peer",
    about: "P012",
    text: "Helpful.",
    kpi_id: "",
    show_name: "true",
    request_id: "",
    ...overrides,
  });

  it("sends the name choice for a peer only (A-48)", () => {
    expect(giveBody(values({ show_name: "false" })).show_name).toBe(false);
    expect(
      giveBody(values({ kind: "manager", show_name: "true" })).show_name,
    ).toBeNull();
  });

  it("leaves a blank KPI and request out", () => {
    const body = giveBody(values({}));
    expect([body.kpi_id, body.request_id]).toEqual([null, null]);
  });

  it("needs a kind and some text; the rest is the backend's", () => {
    expect(giveSchema.safeParse(values({ text: "  " })).success).toBe(false);
    expect(giveSchema.safeParse(values({ kind: "" })).success).toBe(false);
    expect(giveSchema.safeParse(values({})).success).toBe(true);
  });

  it("needs at least one person to ask", () => {
    expect(
      askSchema.safeParse({ kpi_id: "k1", person_refs: [], message: "" })
        .success,
    ).toBe(false);
    expect(
      askSchema.safeParse({ kpi_id: "k1", person_refs: ["P013"], message: "" })
        .success,
    ).toBe(true);
  });
});
