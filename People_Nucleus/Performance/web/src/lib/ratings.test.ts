import { describe, expect, it } from "vitest";

import {
  acknowledgeChangeSchema,
  adjustmentSchema,
  answersFrom,
  assessmentDefaults,
  assessmentLabels,
  assessmentSchema,
  closeConcernSchema,
  closeFlagSchema,
  commentLengthText,
  concernSchema,
  concernText,
  consultationSchema,
  decisionSchema,
  departmentStepText,
  disputeStatusLabel,
  disputeSummaryRows,
  exclusionSchema,
  giveLabel,
  giveSchema,
  kpiStatusLabel,
  leaveSchema,
  myStageText,
  panelSchema,
  reasonCodesFor,
  rulingSchema,
  scoreText,
  scrutinyText,
  sendBackText,
  statementSchema,
  tabsFor,
  timeBoxStateLabel,
  unitStepText,
  waitingTexts,
  windowText,
  yearText,
  type Concern,
  type Criteria,
  type DepartmentStep,
  type Dispute,
  type KpiScore,
  type MyRating,
  type RatingsOverview,
  type Scrutiny,
  type SendBack,
  type TimeBox,
  type UnitStep,
} from "./ratings";

function overview(changes: Partial<RatingsOverview> = {}): RatingsOverview {
  return {
    plan_year: 2026,
    years: [2026],
    set_up: true,
    window: null,
    window_open: false,
    criteria_set: true,
    slider_set: true,
    locked: false,
    released: false,
    release_on: null,
    dispute_days: 10,
    comment_min_chars: 50,
    rated: false,
    sees_people: false,
    sees_cycle: false,
    sees_disputes: false,
    sees_calibration: false,
    sees_fairness: false,
    handovers_to_write: [],
    waiting: {
      consultations: 0,
      sent_back: 0,
      adjustments_to_answer: 0,
      adjustments_to_rule: 0,
      acknowledgements: 0,
      concerns_to_close: 0,
      flags_to_close: 0,
      panels_to_appoint: 0,
      statements_to_give: 0,
      outcomes_to_record: 0,
    },
    ...changes,
  };
}

const CRITERIA: Criteria = {
  version: 1,
  criteria: [
    { code: "C1", name: "Customer first", description: null },
    { code: "C2", name: "Own it", description: "Takes ownership." },
  ],
  levels: [
    { code: "below", name: "Below" },
    { code: "meets", name: "Meets" },
    { code: "above", name: "Above" },
  ],
};

describe("the Ratings tabs", () => {
  it("shows only what the API says this person may open", () => {
    expect(tabsFor(overview())).toEqual([]);
    expect(tabsFor(overview({ rated: true }))).toEqual(["mine"]);
    expect(
      tabsFor(
        overview({
          rated: true,
          sees_people: true,
          sees_cycle: true,
          sees_calibration: true,
          sees_disputes: true,
        }),
      ),
    ).toEqual(["mine", "people", "cycle", "calibration", "disputes"]);
    // The People Committee reads the fairness test and nothing else here.
    expect(tabsFor(overview({ sees_fairness: true }))).toEqual(["fairness"]);
  });
});

describe("the year and the window", () => {
  it("takes open, locked and released from the API, never from today", () => {
    expect(windowText(overview())).toBe("The rating window is not set.");
    const window = { opens: "2026-11-01", closes: "2027-01-31" };
    expect(windowText(overview({ window, window_open: true }))).toBe(
      "Rating window open: 1 Nov 2026 to 31 Jan 2027.",
    );
    expect(windowText(overview({ window }))).toBe(
      "Rating window closed (1 Nov 2026 to 31 Jan 2027).",
    );
    expect(yearText(overview())).toBe(
      "2026 ratings are open. No release date yet.",
    );
    expect(
      yearText(
        overview({ locked: true, released: true, release_on: "2027-03-15" }),
      ),
    ).toBe("2026 ratings are locked. Released on 15 Mar 2027.");
    expect(yearText(overview({ set_up: false }))).toBe(
      "Plan year 2026 is not set up.",
    );
  });

  it("tells the person only that theirs is in progress before the release", () => {
    const mine = { stage: "in_progress" } as MyRating;
    expect(myStageText(mine, "2027-03-15")).toBe(
      "Your rating is in progress. You see it from 15 Mar 2027.",
    );
    expect(myStageText(mine, null)).toBe(
      "Your rating is in progress. You see it once the CPO releases it.",
    );
  });
});

describe("words for what the API sent", () => {
  it("shows a score as sent, never rounded or worked out", () => {
    expect(scoreText("108.00")).toBe("108.00%");
    expect(scoreText(null)).toBe("No score yet");
  });

  it("names a KPI's state and the give step in words", () => {
    expect(kpiStatusLabel({ status: "level_missing" } as KpiScore)).toBe(
      "Waiting for the manager's level",
    );
    expect(kpiStatusLabel({ status: null } as KpiScore)).toBe("Not counted");
    expect(giveLabel("proposal")).toBe("Propose the rating");
    expect(giveLabel("department")).toBe("Save at department calibration");
    expect(giveLabel("unit")).toBe("Save at division calibration");
    expect(giveLabel("elt")).toBe("Save at the leadership table");
    expect(giveLabel(null)).toBe("Save the rating");
  });

  it("counts a unit's and a department's step without naming anyone", () => {
    const unit = {
      rated: 6,
      waiting: 1,
      proposed: 5,
      calibrated: 0,
    } as UnitStep;
    expect(unitStepText(unit)).toBe(
      "6 people rated, 1 with the manager or the head of department, 5 at division calibration",
    );
    const department = {
      rated: 4,
      waiting: 1,
      at_department: 3,
      approved: 0,
    } as DepartmentStep;
    expect(departmentStepText(department)).toBe(
      "4 people rated, 1 with their manager, 3 waiting for your approval",
    );
  });

  it("says what waits for this person, in counts only", () => {
    expect(waitingTexts(overview())).toEqual([]);
    expect(
      waitingTexts(
        overview({
          waiting: {
            consultations: 2,
            sent_back: 1,
            adjustments_to_answer: 0,
            adjustments_to_rule: 1,
            acknowledgements: 1,
            concerns_to_close: 2,
            flags_to_close: 3,
            panels_to_appoint: 2,
            statements_to_give: 1,
            outcomes_to_record: 1,
          },
        }),
      ),
    ).toEqual([
      "2 changes by the head of department to your team wait for your answer.",
      "A rating was sent back to you.",
      "A proposed change waits for your ruling.",
      "A change waits for your acknowledgement as the HRBP.",
      "2 of the HRBP's concerns wait for you to close them.",
      "3 flags wait for you to close them.",
      "2 disputes wait for you to appoint their panels.",
      "A dispute waits for your statement as the manager.",
      "A dispute waits for its outcome from you.",
    ]);
  });

  it("says who acknowledged a change and where a concern waits", () => {
    expect(scrutinyText({ acknowledged_by: null } as Scrutiny)).toBe(
      "Waiting for the HRBP's acknowledgement",
    );
    expect(
      scrutinyText({
        acknowledged_by: { display_name: "Rabia Anwar" },
      } as Scrutiny),
    ).toBe("Acknowledged by Rabia Anwar");
    expect(
      concernText({
        closed_by: null,
        for_stage_words: "Division calibration",
      } as Concern),
    ).toBe("Waiting at division calibration");
    expect(
      concernText({
        closed_by: { display_name: "Usman Tariq" },
        for_stage_words: "Division calibration",
      } as Concern),
    ).toBe("Closed by Usman Tariq");
  });

  it("names whom a rating went back to", () => {
    expect(sendBackText({ to_stage: "proposal" } as SendBack)).toBe(
      "Sent back to the manager",
    );
    expect(sendBackText({ to_stage: "department" } as SendBack)).toBe(
      "Sent back to the head of department",
    );
  });

  it("shows the comment's length with the API's minimum as a hint", () => {
    expect(commentLengthText(1)).toBe("1 character");
    expect(commentLengthText(12, 50)).toBe("12 characters; at least 50");
  });
});

describe("the guardrail forms (plan R3-2D slice 2)", () => {
  it("closes a flag as acted on or dismissed, with one line", () => {
    const close = (outcome: string, note: string) =>
      closeFlagSchema.safeParse({ outcome, note });
    expect(close("dismissed", "Seen at calibration.").success).toBe(true);
    expect(close("acted_on", " Asked two peers. ").data).toEqual({
      outcome: "acted_on",
      note: "Asked two peers.",
    });
    expect(close("", "Seen.").success).toBe(false);
    expect(close("ignored", "Seen.").success).toBe(false);
    expect(close("dismissed", " ").success).toBe(false);
    expect(close("dismissed", "Asked.\nTwo answered.").success).toBe(false);
    expect(close("dismissed", "x".repeat(301)).success).toBe(false);
  });

  it("needs a concern and a closing note; an acknowledgement's comment is optional", () => {
    expect(concernSchema.safeParse({ concern: " " }).success).toBe(false);
    expect(concernSchema.safeParse({ concern: "Q4 ignored." }).success).toBe(
      true,
    );
    expect(closeConcernSchema.safeParse({ note: "" }).success).toBe(false);
    expect(acknowledgeChangeSchema.safeParse({ comment: "" }).data).toEqual({
      comment: undefined,
    });
  });
});

describe("the rating forms", () => {
  it("asks for a rating, a reason code and a comment", () => {
    const give = (code: string, reason_code: string, reason: string) =>
      giveSchema.safeParse({ code, reason_code, reason }).success;
    expect(give("ME", "EVID-KPI", "Met")).toBe(true);
    expect(give("ME", "EVID-KPI", " ")).toBe(false);
    expect(give("ME", "", "Met")).toBe(false);
    expect(give("ME", "SENDBACK", "Met")).toBe(false);
    expect(give("XX", "EVID-KPI", "x")).toBe(false);
  });

  it("offers a proposal the evidence and scope codes only", () => {
    expect(reasonCodesFor("proposal")).toEqual([
      "EVID-KPI",
      "EVID-HOW",
      "EVID-NEW",
      "SCOPE",
    ]);
    expect(reasonCodesFor("department")).toContain("DIST");
  });

  it("sends an answer, a proposed change and a ruling as the API takes them", () => {
    expect(
      consultationSchema.parse({ agree: "false", comment: "Not agreed." }),
    ).toEqual({ agree: false, comment: "Not agreed." });
    expect(consultationSchema.parse({ agree: "true", comment: "" })).toEqual({
      agree: true,
      comment: undefined,
    });
    expect(
      consultationSchema.safeParse({ agree: "", comment: "" }).success,
    ).toBe(false);
    expect(
      adjustmentSchema.safeParse({
        code: "EE",
        reason_code: "CONSIST",
        comment: "In line with peers.",
      }).success,
    ).toBe(true);
    expect(rulingSchema.parse({ uphold: "true", comment: "Upheld." })).toEqual({
      uphold: true,
      comment: "Upheld.",
    });
  });

  it("sends leaving out or bringing back as a yes or no", () => {
    expect(
      exclusionSchema.parse({ excluded: "true", reason: "Joined late" }),
    ).toEqual({ excluded: true, reason: "Joined late" });
    expect(exclusionSchema.parse({ excluded: "false", reason: "x" })).toEqual({
      excluded: false,
      reason: "x",
    });
  });

  it("leaves the new rating to the backend's rule", () => {
    expect(
      decisionSchema.parse({ outcome: "stands", code: "", reason: "x" }),
    ).toEqual({ outcome: "stands", code: undefined, reason: "x" });
    expect(
      decisionSchema.safeParse({ outcome: "changed", code: "Z", reason: "x" })
        .success,
    ).toBe(false);
  });

  it("asks for the kind of leave and both days", () => {
    expect(
      leaveSchema.safeParse({
        person_ref: "P012",
        kind: "medical",
        starts_on: "2026-05-01",
        ends_on: "",
        note: "",
      }).success,
    ).toBe(false);
  });
});

describe("the how form (A-191)", () => {
  it("labels each criterion's level and comment", () => {
    expect(assessmentLabels(CRITERIA)).toEqual({
      "answers.0.level": "Customer first: level",
      "answers.0.comment": "Customer first: comment",
      "answers.1.level": "Own it: level",
      "answers.1.comment": "Own it: comment",
    });
  });

  it("starts from the saved answers, in the criteria's order", () => {
    const saved = {
      kind: "self" as const,
      author: { person_ref: "P012", display_name: "Ali Raza" },
      saved_at: "2026-11-02T10:00:00Z",
      criteria_version: 1,
      answers: [
        {
          criterion: "C2",
          criterion_name: "Own it",
          level: "gone",
          level_name: "Gone",
          comment: "Old level",
        },
        {
          criterion: "C1",
          criterion_name: "Customer first",
          level: "meets",
          level_name: "Meets",
          comment: "Good",
        },
      ],
    };
    expect(assessmentDefaults(CRITERIA, saved)).toEqual({
      answers: [
        { criterion: "C1", level: "meets", comment: "Good" },
        // A level the criteria no longer offer starts blank.
        { criterion: "C2", level: "", comment: "Old level" },
      ],
    });
    expect(assessmentDefaults(CRITERIA, null).answers[1]).toEqual({
      criterion: "C2",
      level: "",
      comment: "",
    });
  });

  it("needs a level and a comment for every criterion, then sends them in order", () => {
    expect(
      assessmentSchema.safeParse({
        answers: [{ criterion: "C1", level: "meets", comment: "" }],
      }).success,
    ).toBe(false);
    const sent: Record<string, string> = {
      "answers.0.criterion": "C1",
      "answers.0.level": "meets",
      "answers.0.comment": "Good",
      "answers.1.criterion": "C2",
      "answers.1.level": "above",
      "answers.1.comment": "Owns it",
    };
    expect(answersFrom({ get: (name) => sent[name] ?? "" }, 2)).toEqual([
      { criterion: "C1", level: "meets", comment: "Good" },
      { criterion: "C2", level: "above", comment: "Owns it" },
    ]);
  });
});

describe("disputes and time-boxes (plan R3-2D slice 3, A-319, A-321)", () => {
  it("shows a dispute's state in the API's words", () => {
    const dispute = {
      status: "raised",
      status_words: "With the Group CEO",
    } as Dispute;
    expect(disputeStatusLabel(dispute)).toBe("With the Group CEO");
  });

  it("lists the year's disputes in total, never a name", () => {
    expect(
      disputeSummaryRows({
        raised: 3,
        waiting_for_panel: 1,
        with_panel: 0,
        upheld: 1,
        amended: 1,
        by_group_ceo: 1,
      }),
    ).toEqual([
      { label: "Raised", value: 3 },
      { label: "Waiting for a panel", value: 1 },
      { label: "With the panel", value: 0 },
      { label: "Upheld", value: 1 },
      { label: "Amended", value: 1 },
      { label: "Decided by the Group CEO", value: 1 },
    ]);
  });

  it("words a stage's clock, never colour alone", () => {
    const box = (state: TimeBox["state"]) => ({ state }) as TimeBox;
    expect(timeBoxStateLabel(box("on_time"))).toBe("Within its time-box");
    expect(timeBoxStateLabel(box("overdue"))).toBe("Past its time-box");
    expect(timeBoxStateLabel(box("escalated"))).toMatch(
      /next level and the CPO/,
    );
  });

  it("asks for both panel members and a statement", () => {
    expect(
      panelSchema.safeParse({ hrbp_ref: "P031", leader_ref: "" }).success,
    ).toBe(false);
    expect(
      panelSchema.safeParse({ hrbp_ref: "P031", leader_ref: "P015" }).success,
    ).toBe(true);
    expect(statementSchema.safeParse({ statement: "" }).success).toBe(false);
    expect(
      statementSchema.safeParse({ statement: "x".repeat(4001) }).success,
    ).toBe(false);
    expect(
      statementSchema.safeParse({ statement: "I rated what landed." }).success,
    ).toBe(true);
  });
});
