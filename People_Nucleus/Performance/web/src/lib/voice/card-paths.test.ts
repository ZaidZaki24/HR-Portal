import { describe, expect, it } from "vitest";

import { cardMayCall } from "./card-paths";

const id = "0b8f6f7e-7b0e-4a39-9d9e-6c3f5d2a1b11";

describe("cardMayCall (what a voice card may change, A-87, A-115)", () => {
  it("allows each change a card prepares, with its own method", () => {
    for (const [method, path] of [
      ["POST", `/perf/kpis/${id}/agree`],
      ["POST", `/perf/kpis/${id}/request-change`],
      ["POST", `/perf/kpis/${id}/submit`],
      ["POST", `/perf/kpis/${id}/changes`],
      ["PUT", `/perf/kpis/${id}/progress/2027-03-01`],
      ["PATCH", `/perf/kpis/${id}`],
      ["POST", "/scorecards"],
      ["POST", `/scorecards/${id}/lines`],
      ["POST", `/scorecards/${id}/publish`],
      ["POST", "/perf/feedback"],
      ["POST", "/perf/feedback-requests"],
      ["POST", "/perf/check-ins"],
      ["POST", `/perf/check-ins/${id}/reschedule`],
      ["POST", `/perf/check-ins/${id}/confirm`],
      ["POST", `/perf/team-kpis/${id}/give`],
      ["POST", `/notifications/${id}/read`],
    ]) {
      expect(cardMayCall(method, path), `${method} ${path}`).toBe(true);
    }
  });

  it("refuses everything that is never by voice, and the wrong method", () => {
    for (const [method, path] of [
      ["POST", `/break-glass/${id}/approve`],
      ["PUT", "/settings/agent_enabled.voice"],
      ["POST", `/perf/check-ins/${id}/consent`],
      ["POST", `/perf/check-ins/${id}/held`],
      ["PUT", `/perf/check-ins/${id}/summary`],
      ["POST", `/perf/kpis/${id}/discard`],
      ["DELETE", `/scorecards/${id}/lines/${id}`],
      ["PATCH", `/perf/kpis/${id}/agree`],
      ["GET", "/perf/feedback"],
      ["POST", `/perf/kpis/${id}/agree/../../settings`],
      ["POST", "/perf/feedback?x=1"],
      ["POST", `/perf/kpis/not-an-id/agree`],
    ]) {
      expect(cardMayCall(method, path), `${method} ${path}`).toBe(false);
    }
  });
});
