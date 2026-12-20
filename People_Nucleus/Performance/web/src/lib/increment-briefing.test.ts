import { describe, expect, it } from "vitest";

import {
  FLAG_KIND_LABELS,
  anyFlagged,
  flagsOf,
  notCoveredText,
  othersText,
  sentencesOf,
  sourcesOf,
  type BriefingFlag,
  type PayReviewBriefing,
} from "./increment-briefing";

const FACTS = "The sheet's recommendations and changes";
const FLAGS = "The year's increment flags";

function person(ref: string, name: string) {
  return { person_ref: ref, display_name: name };
}

function briefing(over: Partial<PayReviewBriefing> = {}): PayReviewBriefing {
  return {
    plan_year: 2026,
    sheet_id: "s1",
    enabled: true,
    off_message: null,
    final: false,
    sentences: [
      { kind: "facts", text: "This sheet has 2 people.", source: FACTS },
      {
        kind: "facts",
        text: "No recommendation has been changed.",
        source: FACTS,
      },
      {
        kind: "flags",
        text: "Nobody on this sheet is flagged.",
        source: FLAGS,
      },
    ],
    note: null,
    flags: [],
    not_covered: 0,
    flag_rules: null,
    ...over,
  };
}

function flag(over: Partial<BriefingFlag> = {}): BriefingFlag {
  return {
    person: person("P011", "Fatima Zaidi"),
    kind: "gets_less",
    words:
      "gets less than someone with a lower rating in the same compa-ratio band",
    cr: null,
    others: [],
    others_total: 0,
    ...over,
  };
}

describe("the briefing's sentences", () => {
  it("groups them by kind in the order written", () => {
    const b = briefing();
    expect(sentencesOf(b, "facts").map((s) => s.text)).toEqual([
      "This sheet has 2 people.",
      "No recommendation has been changed.",
    ]);
    expect(sentencesOf(b, "flags")).toHaveLength(1);
  });

  it("lists each source once, in the order first used", () => {
    expect(sourcesOf(briefing())).toEqual([FACTS, FLAGS]);
    expect(sourcesOf(briefing({ sentences: [] }))).toEqual([]);
  });
});

describe("the other side of an odd award", () => {
  it("has none for the compa-ratio flags", () => {
    expect(othersText(flag({ kind: "far_apart" }))).toBeNull();
    expect(othersText(flag({ kind: "under_the_line" }))).toBeNull();
  });

  it("has none when there is no other side", () => {
    expect(othersText(flag({ others_total: 0 }))).toBeNull();
  });

  it("says someone, never a name, when the caller may not read their pay", () => {
    expect(othersText(flag({ others_total: 1 }))).toBe(
      "Compared with someone whose pay you may not see",
    );
    expect(othersText(flag({ others_total: 3 }))).toBe(
      "Compared with 3 people whose pay you may not see",
    );
  });

  it("names those the API named and counts the rest", () => {
    const named = [person("P021", "Hamza Ali")];
    expect(othersText(flag({ others: named, others_total: 1 }))).toBe(
      "Compared with Hamza Ali",
    );
    expect(othersText(flag({ others: named, others_total: 2 }))).toBe(
      "Compared with Hamza Ali and 1 other whose pay you may not see",
    );
    expect(othersText(flag({ others: named, others_total: 4 }))).toBe(
      "Compared with Hamza Ali and 3 others whose pay you may not see",
    );
  });
});

describe("what the briefing leaves out", () => {
  it("says how many people it did not cover", () => {
    expect(notCoveredText(briefing())).toBeNull();
    expect(notCoveredText(briefing({ not_covered: 1 }))).toBe(
      "1 person on this sheet whose pay you may not see, left out of the briefing.",
    );
    expect(notCoveredText(briefing({ not_covered: 2 }))).toBe(
      "2 people on this sheet whose pay you may not see, left out of the briefing.",
    );
  });
});

describe("the flags", () => {
  it("are named in words, never by colour alone", () => {
    expect(FLAG_KIND_LABELS).toEqual({
      far_apart: "Far from peers",
      under_the_line: "Under the line",
      gets_less: "Gets less",
      gets_more: "Gets more",
    });
  });

  it("are found per person and in total", () => {
    const a = flag();
    const b = flag({ person: person("P012", "Ali Raza"), kind: "far_apart" });
    const c = flag({ kind: "under_the_line" });
    const found = briefing({ flags: [a, b, c] });
    expect(anyFlagged(found)).toBe(true);
    expect(anyFlagged(briefing())).toBe(false);
    expect(flagsOf(found, "P011")).toEqual([a, c]);
    expect(flagsOf(found, "P999")).toEqual([]);
  });
});
