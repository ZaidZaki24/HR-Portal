import { describe, expect, it } from "vitest";

import {
  SILENCE_STOP_MS,
  initial,
  next,
  remaining,
  sending,
  type ListenEvent,
  type ListenState,
} from "./listening";

const run = (events: ListenEvent[], from: ListenState = initial()) =>
  events.reduce(next, from);

describe("when Alex listens (A-92, A-328)", () => {
  it("starts in standby: nothing heard, nothing sent (L-01)", () => {
    const state = initial();
    expect(state.mode).toBe("standby");
    expect(sending(state)).toBe(false);
  });

  it("listens only on a tap, and sends only then (A-328)", () => {
    const state = run([{ type: "tap", at: 1000 }]);
    expect(state.mode).toBe("listening");
    expect(sending(state)).toBe(true);
  });

  it("stops after 3 seconds of silence (L-02, A-113)", () => {
    const start = run([{ type: "tap", at: 0 }]);
    expect(next(start, { type: "tick", at: SILENCE_STOP_MS - 1 }).mode).toBe(
      "listening",
    );
    const stopped = next(start, { type: "tick", at: SILENCE_STOP_MS });
    expect(stopped.mode).toBe("standby");
    expect(stopped.stopped).toBe("silence");
    expect(sending(stopped)).toBe(false);
  });

  it("does not count noise: only speech events reset the clock (L-03)", () => {
    // The speech detector reports no speech for noise, so no events arrive.
    const state = run([
      { type: "tap", at: 0 },
      { type: "tick", at: 1000 },
      { type: "tick", at: 2000 },
      { type: "tick", at: 3000 },
    ]);
    expect(state.mode).toBe("standby");
  });

  it("keeps listening through a pause shorter than 3 seconds (L-04)", () => {
    const state = run([
      { type: "tap", at: 0 },
      { type: "speech", at: 1500 },
      { type: "tick", at: 3500 }, // a 2 s pause mid-sentence
      { type: "speech", at: 3600 },
      { type: "tick", at: 6000 },
    ]);
    expect(state.mode).toBe("listening");
    expect(remaining(state, 6000)).toBe(600);
  });

  it("pauses the clock while Alex thinks and speaks, then listens again for 3 s (L-05, L-06)", () => {
    const busy = run([
      { type: "tap", at: 0 },
      { type: "speech", at: 500 },
      { type: "busy" },
      { type: "tick", at: 60_000 }, // a long answer: still not stopped
    ]);
    expect(busy.mode).toBe("busy");
    expect(sending(busy)).toBe(true); // so the person can talk over it
    const again = next(busy, { type: "answered", at: 60_000 });
    expect(again.mode).toBe("listening");
    expect(remaining(again, 60_000)).toBe(SILENCE_STOP_MS);
    expect(next(again, { type: "tick", at: 63_000 }).mode).toBe("standby");
  });

  it("stops at once on Stop, listening or speaking (L-07)", () => {
    for (const events of [
      [{ type: "tap", at: 0 }],
      [{ type: "tap", at: 0 }, { type: "busy" }],
    ] as ListenEvent[][]) {
      const state = next(run(events), { type: "stop" });
      expect(state.mode).toBe("standby");
      expect(state.stopped).toBe("stop");
    }
  });

  it("listens again when the person taps while Alex speaks (L-08)", () => {
    const state = run([
      { type: "tap", at: 0 },
      { type: "busy" },
      { type: "tap", at: 9000 },
    ]);
    expect(state.mode).toBe("listening");
    expect(remaining(state, 9000)).toBe(SILENCE_STOP_MS);
  });

  it("hears nothing while the tab is hidden, and is back in standby after (L-15)", () => {
    const hidden = run([{ type: "tap", at: 0 }, { type: "hidden" }]);
    expect(hidden.mode).toBe("paused");
    expect(sending(hidden)).toBe(false);
    expect(next(hidden, { type: "tap", at: 1 }).mode).toBe("paused");
    const shown = next(hidden, { type: "visible" });
    expect(shown.mode).toBe("standby");
    expect(sending(shown)).toBe(false);
  });

  it("hears nothing while the CPO's switch is off (L-13)", () => {
    const off = run([
      { type: "switched", on: false },
      { type: "tap", at: 0 },
    ]);
    expect(off.mode).toBe("paused");
    expect(sending(off)).toBe(false);
    // Showing the tab again does not undo the switch.
    expect(run([{ type: "hidden" }, { type: "visible" }], off).mode).toBe(
      "paused",
    );
    expect(next(off, { type: "switched", on: true }).mode).toBe("standby");
  });

  it("ignores speech outside listening", () => {
    const state = run([{ type: "speech", at: 5 }]);
    expect(state).toEqual(initial());
  });
});
