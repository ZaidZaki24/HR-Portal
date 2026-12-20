import { describe, expect, it } from "vitest";

import { navTransition, transitionTypes } from "./transitions";

describe("navTransition", () => {
  it("goes forward into a record from a list", () => {
    expect(navTransition("/", "/kpis/k1")).toBe("nav-forward");
    expect(navTransition("/team", "/?owner=P012&year=2027")).toBe(
      "nav-forward",
    );
    expect(navTransition("/scorecards", "/scorecards/s1")).toBe("nav-forward");
  });

  it("goes back up within a destination", () => {
    expect(navTransition("/kpis/k1", "/?year=2027")).toBe("nav-back");
    expect(navTransition("/scorecards/s1", "/scorecards")).toBe("nav-back");
  });

  it("goes back whenever the link is a way back", () => {
    expect(navTransition("/kpis/k1", "/team", "back")).toBe("nav-back");
  });

  it("slides to another destination from its side in the navigation", () => {
    expect(navTransition("/", "/team", "nav")).toBe("nav-lateral-right");
    expect(navTransition("/organisation", "/feedback", "nav")).toBe(
      "nav-lateral-left",
    );
  });

  it("treats a destination's own tab, pressed inside it, as back", () => {
    expect(navTransition("/kpis/k1", "/", "nav")).toBe("nav-back");
  });

  it("names nothing for the same page or an unknown one", () => {
    expect(navTransition("/feedback", "/feedback?tab=asked")).toBeNull();
    expect(navTransition("/status", "/team", "nav")).toBeNull();
    expect(transitionTypes("/team", "/team/")).toBeUndefined();
  });
});
