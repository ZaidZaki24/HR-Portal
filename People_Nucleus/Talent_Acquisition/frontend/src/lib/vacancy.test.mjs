// Vacancy labels (review: "1 Headcount" / "Replacement" / "Resignation" tags).
// No browser, no framework:   node src/lib/vacancy.test.mjs
// Same cases as backend tests/test_vacancy.py, so the two rules agree.
import assert from "node:assert/strict";
import { vacancy, vacancyShort } from "./vacancy.ts";

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`  PASS  ${name}`); }

test("one replacement because someone resigned", () => {
  const v = vacancy({ headcount: 1, vacancy_type: "replacement", replacement_reason: "resignation", replacement_details: "Ali Khan" });
  assert.deepEqual([v.peopleToHire, v.typeLabel, v.reasonLabel, v.replacing], [1, "Replacement", "Resignation", "Ali Khan"]);
  assert.equal(vacancyShort({ headcount: 1, vacancy_type: "replacement", replacement_reason: "resignation" }), "1 to hire · Replacement (Resignation)");
});

test("three new positions have no reason", () => {
  const v = vacancy({ headcount: "3", vacancy_type: "new_position" });
  assert.deepEqual([v.peopleToHire, v.typeLabel, v.reasonLabel, v.replacing], [3, "New position", null, null]);
});

test("older requisitions map to the right labels", () => {
  const cases = [
    [{ hiring_type: "new_headcount", reason_for_hiring: "New headcount" }, "New position", null],
    [{ hiring_type: "backfill", reason_for_hiring: "Replacement" }, "Replacement", "Not recorded"],
    [{ hiring_type: "resignation", reason_for_hiring: "Replacement" }, "Replacement", "Resignation"],
    [{ hiring_type: "new_headcount", resignation_id: "res_1" }, "Replacement", "Resignation"],
    [{ reason_for_hiring: "Backfill" }, "Replacement", "Not recorded"],
    [{ reason_for_hiring: "Intern/Contractual" }, "Intern / contractual", null],
    [{}, "New position", null],
  ];
  for (const [r, kind, reason] of cases) {
    const v = vacancy(r);
    assert.deepEqual([v.typeLabel, v.reasonLabel], [kind, reason], JSON.stringify(r));
  }
});

test("a reason is kept only for a replacement", () => {
  assert.equal(vacancy({ vacancy_type: "new_position", replacement_reason: "resignation" }).reason, null);
  assert.equal(vacancy({ vacancy_type: "Replacement", replacement_reason: "Transfer or promotion" }).reasonLabel, "Transfer or promotion");
});

console.log(`\n  ${passed}/4 passed`);
