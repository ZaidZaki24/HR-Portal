import { describe, expect, it, vi } from "vitest";

import {
  endedByItself,
  sessionGuard,
  voiceStartProblem,
} from "./session-guard";

describe("sessionGuard (the voice call ends with the panel)", () => {
  it("starts once and ends once", () => {
    const guard = sessionGuard();
    const begin = vi.fn();
    const finish = vi.fn();
    expect(guard.start(begin)).toBe(true);
    expect(guard.start(begin)).toBe(false);
    guard.end(finish);
    guard.end(finish);
    guard.unmount(finish);
    expect(begin).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("ends a started call when the panel closes", () => {
    const guard = sessionGuard();
    const finish = vi.fn();
    guard.mount();
    guard.start(() => {});
    guard.unmount(finish);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("survives strict mode's unmount and remount before the start", () => {
    const guard = sessionGuard();
    const finish = vi.fn();
    guard.mount();
    guard.unmount(finish);
    guard.mount();
    expect(finish).not.toHaveBeenCalled();
    expect(guard.start(() => {})).toBe(true);
    guard.unmount(finish);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it("does not start a call after the panel has closed", () => {
    const guard = sessionGuard();
    const begin = vi.fn();
    guard.mount();
    guard.unmount(() => {});
    expect(guard.start(begin)).toBe(false);
    expect(begin).not.toHaveBeenCalled();
  });

  it("ends nothing after a failed start", () => {
    const guard = sessionGuard();
    const finish = vi.fn();
    guard.start(() => {});
    guard.failed();
    guard.unmount(finish);
    expect(finish).not.toHaveBeenCalled();
  });
});

describe("voiceStartProblem (a failed start, said plainly)", () => {
  it("names a blocked microphone", () => {
    const denied = Object.assign(new Error("Permission denied"), {
      name: "NotAllowedError",
    });
    expect(voiceStartProblem(denied.message, denied)).toMatch(
      /microphone is blocked/,
    );
    expect(voiceStartProblem("Permission dismissed")).toMatch(/blocked/);
  });

  it("names a missing microphone", () => {
    const missing = Object.assign(new Error("Requested device not found"), {
      name: "NotFoundError",
    });
    expect(voiceStartProblem(missing.message, missing)).toMatch(
      /No microphone/,
    );
  });

  it("names a rejected token", () => {
    expect(voiceStartProblem("Invalid conversation token")).toMatch(
      /session has expired/,
    );
  });

  it("falls back to typing for anything else, without the raw error", () => {
    const said = voiceStartProblem("ICE failed: 0xdeadbeef");
    expect(said).toBe("Voice could not start. You can keep typing.");
  });
});

describe("a call that ended by itself", () => {
  it("reconnects after ElevenLabs' time limit or a dropped connection", () => {
    expect(endedByItself({ reason: "agent" })).toBe(true);
    expect(endedByItself({ reason: "error" })).toBe(true);
  });
  it("stays closed when the person ended it", () => {
    expect(endedByItself({ reason: "user" })).toBe(false);
  });
});
