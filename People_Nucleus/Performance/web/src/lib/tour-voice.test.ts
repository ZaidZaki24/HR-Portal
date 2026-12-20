import { describe, expect, it } from "vitest";

import { pickVoices, readingTime } from "./tour-voice";

const voice = (name: string, lang = "en-US") => ({ name, lang });

describe("the walkthrough's voices (A-117)", () => {
  it("gives the narrator and the person different English voices", () => {
    const list = [
      voice("Google Deutsch", "de-DE"),
      voice("Google US English"),
      voice("Google UK English Female", "en-GB"),
      voice("Google UK English Male", "en-GB"),
    ];
    const { narrator, person } = pickVoices(list);
    expect(narrator?.name).toBe("Google UK English Female");
    expect(person?.name).toBe("Google UK English Male");
  });

  it("still finds two when names say nothing about the voice", () => {
    const { narrator, person } = pickVoices([
      voice("English 1"),
      voice("English 2"),
    ]);
    expect(narrator?.name).toBe("English 1");
    expect(person?.name).toBe("English 2");
  });

  it("shares the one voice there is, and has none without English", () => {
    const one = pickVoices([voice("Only one")]);
    expect(one.narrator?.name).toBe("Only one");
    expect(one.person).toBeUndefined();
    expect(pickVoices([voice("Urdu", "ur-PK")])).toEqual({
      narrator: undefined,
      person: undefined,
    });
  });

  it("gives longer words longer to read", () => {
    expect(readingTime("one two three four")).toBeGreaterThan(
      readingTime("one"),
    );
  });
});
