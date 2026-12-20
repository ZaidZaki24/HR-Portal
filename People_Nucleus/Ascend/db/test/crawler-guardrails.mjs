/* ==================================================================== *
 * Can the content crawler be talked into fetching something it shouldn't?
 *
 *   node --conditions=react-server --experimental-strip-types --no-warnings \
 *        --import ./db/test/register-ts.mjs db/test/crawler-guardrails.mjs
 *
 * The crawler's URLs come from the model. In production this runs with an
 * IAM role attached, so an unguarded fetch tool is a server-side request
 * forgery primitive: one request to 169.254.169.254 and the instance's
 * credentials — which are the credentials for EVERY tenant on the platform,
 * because Bedrock runs on one vendor account — come back as page text.
 *
 * These assertions are the reason that cannot happen. Assertion 4 is the one
 * that matters most: a hostname is not a destination, and only a check made
 * after DNS resolution catches a public-looking name pointing inward.
 * ==================================================================== */

const { fetchPage, searchProvider, searchConfigured, BlockedUrlError } = await import(
  "../../src/lib/server/crawler.ts"
);

let passed = 0;
let failed = 0;

function check(label, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ok    ${label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function expectBlocked(label, url, guardrails = {}) {
  try {
    await fetchPage(url, guardrails);
    check(label, false, "the fetch was allowed");
  } catch (error) {
    check(label, error instanceof BlockedUrlError, `threw ${error.name}: ${error.message}`);
  }
}

console.log("\n=== 1. Cloud metadata and loopback are refused ===");
await expectBlocked(
  "AWS instance metadata (169.254.169.254) — the credential-theft target",
  "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
);
await expectBlocked("loopback by name", "http://localhost:3100/api/state");
await expectBlocked("loopback by address", "http://127.0.0.1:3100/api/state");
await expectBlocked("IPv6 loopback", "http://[::1]:3100/");

console.log("\n=== 2. Private ranges are refused ===");
await expectBlocked("RFC1918 10/8", "http://10.0.0.5/");
await expectBlocked("RFC1918 172.16/12", "http://172.20.1.1/");
await expectBlocked("RFC1918 192.168/16", "http://192.168.1.1/");
await expectBlocked("CGNAT 100.64/10", "http://100.64.0.1/");
await expectBlocked("IPv6 unique-local fc00::/7", "http://[fd00::1]/");
await expectBlocked("IPv6 link-local fe80::/10", "http://[fe80::1]/");

console.log("\n=== 2b. IPv4 smuggled inside IPv6 ===");
console.log("      (new URL() rewrites these to hex, so a dotted-quad check");
console.log("       never sees the address it is meant to be blocking)");
await expectBlocked("IPv4-mapped ::ffff: (metadata)", "http://[::ffff:169.254.169.254]/");
await expectBlocked("IPv4-mapped ::ffff: (loopback)", "http://[::ffff:127.0.0.1]/");
await expectBlocked("NAT64 64:ff9b:: (metadata)", "http://[64:ff9b::169.254.169.254]/");
await expectBlocked("6to4 2002:: (metadata)", "http://[2002:a9fe:a9fe::]/");

console.log("\n=== 3. Non-HTTP schemes and credential URLs are refused ===");
await expectBlocked("file://", "file:///etc/passwd");
await expectBlocked("embedded credentials", "https://user:pass@example.com/");

console.log("\n=== 4. A public NAME that resolves inward is refused ===");
console.log("      (a hostname is not a destination — this is the check a");
console.log("       string-only guard misses)");
// localtest.me and its subdomains are public DNS records that resolve to
// 127.0.0.1. Nothing about the name looks internal.
await expectBlocked("localtest.me resolves to 127.0.0.1", "http://anything.localtest.me/");

console.log("\n=== 5. Administrator source rules are enforced ===");
await expectBlocked(
  "a host outside the whitelist",
  "https://example.com/",
  { allowedHosts: ["coursera.org", "udemy.com"] },
);
await expectBlocked(
  "a blocked host, even when the whitelist would allow it",
  "https://coursera.org/",
  { allowedHosts: ["coursera.org"], blockedHosts: ["coursera.org"] },
);

console.log("\n=== 6. A real public page still fetches ===");
try {
  const page = await fetchPage("https://example.com/");
  check("example.com returns readable text", page.text.length > 0, JSON.stringify(page).slice(0, 120));
  check("the title is extracted", /example/i.test(page.title), page.title);
  check("no markup survives into the text", !page.text.includes("<"), page.text.slice(0, 80));
} catch (error) {
  // A sandbox with no egress is a legitimate reason for this to fail, and it
  // is not a guardrail failure — say so rather than reporting a false alarm.
  console.log(`  skip  example.com unreachable from here (${error.message.slice(0, 60)})`);
}

console.log("\n=== 7. Search provider reporting is honest ===");
check(
  `searchConfigured() agrees with searchProvider() (${searchProvider()})`,
  searchConfigured() === (searchProvider() !== "none"),
);

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
