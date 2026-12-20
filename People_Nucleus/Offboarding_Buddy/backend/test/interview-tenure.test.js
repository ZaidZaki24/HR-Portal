/* POST /api/interview/start must validate employeeTenure (a number of years from
   the welcome screen) instead of storing whatever string is sent. Guards the
   assessment finding where employeeTenure = ' OR '1'='1'-- was accepted. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, wipe, call } = require("./helpers");

test.before(async () => { await start(); await wipe(); });
test.after(async () => { await wipe(); await stop(); });

test("interview start rejects a non-numeric / injection tenure, accepts a real number", async () => {
  const bad = async v => assert.equal((await call("/interview/start", { method: "POST", body: { employeeTenure: v, language: "en" } })).status, 400, `expected 400 for ${JSON.stringify(v)}`);
  const ok = async v => assert.equal((await call("/interview/start", { method: "POST", body: { employeeTenure: v, language: "en" } })).status, 200, `expected 200 for ${JSON.stringify(v)}`);

  // the exact probe from the assessment, plus everything else that isn't 0-60 whole years
  await bad("' OR '1'='1'--");
  await bad("abc");
  await bad("999");
  await bad("61");      // just over the range
  await bad("-5");      // negative
  await bad("5.5");     // not a whole number
  await bad("1e2");     // scientific notation (= 100)
  await bad("  7  OR 1 "); // digits hidden in a string

  // whole numbers in range start the interview, boundaries included
  await ok("0");
  await ok("5");
  await ok("60");
  // tenure is optional (the form requires it, but the API treats absent as "not given")
  assert.equal((await call("/interview/start", { method: "POST", body: { language: "en" } })).status, 200);
});
