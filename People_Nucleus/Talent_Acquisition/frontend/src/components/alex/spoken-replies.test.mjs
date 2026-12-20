// Spoken replies setting. No browser, no network, no test framework:
//   node src/components/alex/spoken-replies.test.mjs
import assert from "node:assert/strict";
import { prefKey, readSpokenReplies, writeSpokenReplies, shouldSpeak, readingMs } from "./spoken-replies.ts";

function memoryStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`  PASS  ${name}`); }

test("written replies are the default", () => {
  assert.equal(readSpokenReplies("hr@jazz.com.pk", memoryStore()), false);
  assert.equal(readSpokenReplies(null, memoryStore()), false);
  assert.equal(readSpokenReplies("x", null), false, "no storage at all still means written");
});

test("the choice is remembered, per user", () => {
  const s = memoryStore();
  writeSpokenReplies(true, "Sara@Jazz.com.pk", s);
  assert.equal(readSpokenReplies("sara@jazz.com.pk", s), true, "same person, any case");
  assert.equal(readSpokenReplies("omar@jazz.com.pk", s), false, "someone else on this laptop keeps theirs");
  writeSpokenReplies(false, "sara@jazz.com.pk", s);
  assert.equal(readSpokenReplies("sara@jazz.com.pk", s), false, "turning it off is remembered too");
  assert.notEqual(prefKey("a"), prefKey("b"));
});

test("storage that throws never breaks Alex", () => {
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.equal(readSpokenReplies("a", broken), false);
  writeSpokenReplies(true, "a", broken);
});

test("typed and spoken questions both follow the setting", () => {
  for (const askedBy of ["typed", "voice"]) {
    assert.equal(shouldSpeak(false, askedBy), false, `spoken replies off, ${askedBy} question: written only`);
    assert.equal(shouldSpeak(true, askedBy), true, `spoken replies on, ${askedBy} question: read aloud`);
  }
});

test("a written answer stays up long enough to read", () => {
  assert.equal(readingMs(""), 4000);
  assert.equal(readingMs("Okay, cancelled."), 4000);
  const long = Array(60).fill("word").join(" ");
  assert.ok(readingMs(long) >= 18000);
  assert.equal(readingMs(Array(500).fill("w").join(" ")), 30000);
});

console.log(`\n  ${passed}/5 passed`);
