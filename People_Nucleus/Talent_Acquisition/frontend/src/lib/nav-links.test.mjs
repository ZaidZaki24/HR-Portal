// "Came from" links (review: return to the filtered list, not a stray page).
// No browser, no framework:   node src/lib/nav-links.test.mjs
import assert from "node:assert/strict";
import { safeFrom, withFrom } from "./nav-links.ts";

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`  PASS  ${name}`); }

test("only paths inside Nucleus are kept", () => {
  assert.equal(safeFrom("/candidates?job=j1"), "/candidates?job=j1");
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "", null]) {
    assert.equal(safeFrom(bad), null, String(bad));
  }
});

test("a link carries the filtered list and its name", () => {
  const href = withFrom("/candidates/c1", "/candidates?job=j1&stage=Applied", "AI Engineer candidates");
  const sp = new URLSearchParams(href.split("?")[1]);
  assert.equal(href.split("?")[0], "/candidates/c1");
  assert.equal(sp.get("from"), "/candidates?job=j1&stage=Applied");
  assert.equal(sp.get("fromLabel"), "AI Engineer candidates");
});

test("an existing query (the assessment tab) is kept", () => {
  const sp = new URLSearchParams(withFrom("/candidates/c1?tab=ai-interview", "/candidates", "candidates").split("?")[1]);
  assert.equal(sp.get("tab"), "ai-interview");
  assert.equal(sp.get("from"), "/candidates");
});

test("an unsafe origin leaves the link untouched", () => {
  assert.equal(withFrom("/candidates/c1", "https://evil.example", "x"), "/candidates/c1");
});

console.log(`\n  ${passed}/4 passed`);
