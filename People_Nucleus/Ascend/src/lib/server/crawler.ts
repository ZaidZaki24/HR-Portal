import "server-only";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";

/* ==================================================================== *
 * The crawler's hands.
 *
 * Anthropic's server-side web_search and web_fetch tools are not available
 * on Bedrock, so content discovery uses tool functions we write ourselves.
 * That is the architecture the platform wanted anyway: the guardrails an HR
 * admin configures — source whitelist, quality threshold, licensing rules —
 * have to be *enforced*, and a guardrail written into a prompt is a request,
 * not a control. Here they are `if` statements the model cannot talk its way
 * past.
 *
 * The security half matters more than it looks. The model chooses the URLs,
 * and in production this runs on an EC2/ECS role. An unguarded fetch tool is
 * a server-side request forgery primitive: ask it to fetch
 * http://169.254.169.254/latest/meta-data/iam/security-credentials/ and it
 * hands back the credentials for every tenant on the platform. So fetching
 * is restricted to public hosts, resolved and checked *after* DNS, and the
 * checks are not skippable by argument.
 * ==================================================================== */

const FETCH_TIMEOUT_MS = 12_000;
const MAX_BYTES = 800_000;
const MAX_TEXT_CHARS = 12_000;

/* ---------------------------- SSRF guard ---------------------------- */

/**
 * Expands an IPv6 address to its eight 16-bit groups.
 *
 * Needed because the checks below cannot be done on the text. `new URL()`
 * canonicalises IPv6 hosts, so `[::ffff:169.254.169.254]` — the metadata
 * address in IPv4-mapped form — arrives as `[::ffff:a9fe:a9fe]`. A guard
 * that pattern-matches dotted quads sees nothing wrong with that and waves
 * the credential-theft URL straight through.
 */
function expandV6(address: string): number[] | null {
  let text = address.toLowerCase();

  // A trailing dotted quad (::ffff:1.2.3.4) becomes two hex groups.
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (tail) {
    const [, a, b, c, d] = tail.map(Number) as unknown as number[];
    const hi = ((a << 8) | b).toString(16);
    const lo = ((c << 8) | d).toString(16);
    text = text.slice(0, tail.index) + `${hi}:${lo}`;
  }

  const [head, rest, ...extra] = text.split("::");
  if (extra.length) return null; // more than one "::" is malformed
  const left = head ? head.split(":").filter(Boolean) : [];
  const right = rest !== undefined ? (rest ? rest.split(":").filter(Boolean) : []) : null;

  const groups =
    right === null
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];

  if (groups.length !== 8) return null;
  const parsed = groups.map((g) => parseInt(g, 16));
  return parsed.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff) ? null : parsed;
}

/** RFC1918, loopback, link-local, CGNAT, and the cloud metadata address. */
function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 6) {
    const g = expandV6(address);
    if (!g) return true; // unparseable — refuse rather than guess

    if (g.every((n) => n === 0)) return true; // ::
    if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local

    // Forms that carry an IPv4 address inside an IPv6 one. Each is a known
    // way to smuggle 169.254.169.254 past a naive check, so the embedded
    // address is extracted and run through the IPv4 rules.
    const asV4 = (hi: number, lo: number) =>
      `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;

    // ::ffff:0:0/96 — IPv4-mapped
    if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) {
      return isPrivateAddress(asV4(g[6], g[7]));
    }
    // 64:ff9b::/96 — NAT64
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0)) {
      return isPrivateAddress(asV4(g[6], g[7]));
    }
    // 2002::/16 — 6to4, which encodes the IPv4 address in the next 32 bits
    if (g[0] === 0x2002) {
      return isPrivateAddress(asV4(g[1], g[2]));
    }
    return false;
  }

  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true; // unparseable — refuse rather than guess
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local, incl. 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export class BlockedUrlError extends Error {
  constructor(url: string, reason: string) {
    super(`Refusing to fetch ${url}: ${reason}`);
    this.name = "BlockedUrlError";
  }
}

/**
 * Resolves the host and rejects anything that is not a public address.
 *
 * The DNS lookup is the point. Checking the hostname string is not enough —
 * a name under the model's (or an attacker's) control can resolve to
 * 169.254.169.254, and a string check would wave it through.
 */
async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError(raw, "not a valid URL");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new BlockedUrlError(raw, `unsupported scheme ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new BlockedUrlError(raw, "embedded credentials");
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new BlockedUrlError(raw, "private or reserved address");
    return url;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    throw new BlockedUrlError(raw, "internal hostname");
  }

  let resolved: { address: string }[];
  try {
    resolved = await lookup(host, { all: true });
  } catch {
    throw new BlockedUrlError(raw, "host does not resolve");
  }
  // EVERY address must be public: one private answer in a round-robin set is
  // enough for an attacker, because we do not control which one is used.
  for (const { address } of resolved) {
    if (isPrivateAddress(address)) {
      throw new BlockedUrlError(raw, `resolves to a private address (${address})`);
    }
  }
  return url;
}

/* --------------------------- Admin guardrails ----------------------- */

export interface CrawlerGuardrails {
  /** When non-empty, only these hosts (and their subdomains) may be fetched. */
  allowedHosts?: string[];
  /** Always refused, even if the allow list would permit them. */
  blockedHosts?: string[];
}

const hostMatches = (hostname: string, pattern: string) => {
  const p = pattern.toLowerCase().replace(/^\*\./, "").replace(/^https?:\/\//, "").split("/")[0];
  const h = hostname.toLowerCase();
  return h === p || h.endsWith(`.${p}`);
};

function assertAllowed(url: URL, guardrails: CrawlerGuardrails) {
  // Deny wins over allow. An administrator who blocks a host has said "not
  // this one" more specifically than any allow list says "these".
  if (guardrails.blockedHosts?.some((p) => hostMatches(url.hostname, p))) {
    throw new BlockedUrlError(url.href, "host is on this organisation's block list");
  }
  if (guardrails.allowedHosts?.length && !guardrails.allowedHosts.some((p) => hostMatches(url.hostname, p))) {
    throw new BlockedUrlError(
      url.href,
      "host is not on this organisation's source whitelist",
    );
  }
}

/* ------------------------------ Search ------------------------------ */

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

type SearchProvider = "brave" | "serper" | "google" | "none";

export function searchProvider(): SearchProvider {
  if (process.env.BRAVE_SEARCH_API_KEY) return "brave";
  if (process.env.SERPER_API_KEY) return "serper";
  if (process.env.GOOGLE_CSE_ID && process.env.GOOGLE_CSE_KEY) return "google";
  return "none";
}

export const searchConfigured = () => searchProvider() !== "none";

/**
 * Web search through whichever provider is configured.
 *
 * There is deliberately no "let the model answer from memory" fallback. This
 * feeds a content catalogue an organisation will spend real training budget
 * against; a plausible-sounding course that does not exist is worse than an
 * empty result, because nobody checks a filled-in catalogue.
 */
export async function searchWeb(query: string, limit = 8): Promise<SearchHit[]> {
  const provider = searchProvider();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    if (provider === "brave") {
      const url = new URL("https://api.search.brave.com/res/v1/web/search");
      url.searchParams.set("q", query);
      url.searchParams.set("count", String(Math.min(limit, 20)));
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "X-Subscription-Token": process.env.BRAVE_SEARCH_API_KEY!,
        },
      });
      if (!response.ok) throw new Error(`Brave search returned ${response.status}`);
      const body = (await response.json()) as {
        web?: { results?: { title?: string; url?: string; description?: string }[] };
      };
      return (body.web?.results ?? [])
        .filter((r) => r.url)
        .slice(0, limit)
        .map((r) => ({ title: r.title ?? "", url: r.url!, snippet: r.description ?? "" }));
    }

    if (provider === "serper") {
      const response = await fetch("https://google.serper.dev/search", {
        method: "POST",
        signal: controller.signal,
        headers: { "X-API-KEY": process.env.SERPER_API_KEY!, "Content-Type": "application/json" },
        body: JSON.stringify({ q: query, num: Math.min(limit, 20) }),
      });
      if (!response.ok) throw new Error(`Serper returned ${response.status}`);
      const body = (await response.json()) as {
        organic?: { title?: string; link?: string; snippet?: string }[];
      };
      return (body.organic ?? [])
        .filter((r) => r.link)
        .slice(0, limit)
        .map((r) => ({ title: r.title ?? "", url: r.link!, snippet: r.snippet ?? "" }));
    }

    if (provider === "google") {
      const url = new URL("https://www.googleapis.com/customsearch/v1");
      url.searchParams.set("key", process.env.GOOGLE_CSE_KEY!);
      url.searchParams.set("cx", process.env.GOOGLE_CSE_ID!);
      url.searchParams.set("q", query);
      url.searchParams.set("num", String(Math.min(limit, 10)));
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Google CSE returned ${response.status}`);
      const body = (await response.json()) as {
        items?: { title?: string; link?: string; snippet?: string }[];
      };
      return (body.items ?? [])
        .filter((r) => r.link)
        .slice(0, limit)
        .map((r) => ({ title: r.title ?? "", url: r.link!, snippet: r.snippet ?? "" }));
    }

    throw new Error(
      "No web search provider is configured. Set BRAVE_SEARCH_API_KEY, SERPER_API_KEY, " +
        "or GOOGLE_CSE_ID and GOOGLE_CSE_KEY.",
    );
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ Fetching ---------------------------- */

/** Crude but adequate HTML-to-text. Enough to confirm a page is what it claims. */
function htmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface FetchedPage {
  url: string;
  title: string;
  text: string;
  truncated: boolean;
}

/**
 * Fetches one page, having proved the host is public and permitted.
 *
 * Redirects are followed manually so each hop is re-checked: `redirect:
 * "follow"` would let a public URL bounce to a private one inside the
 * runtime, after our only check had already passed.
 */
export async function fetchPage(
  raw: string,
  guardrails: CrawlerGuardrails = {},
): Promise<FetchedPage> {
  let current = raw;

  for (let hop = 0; hop < 5; hop++) {
    const url = await assertPublicUrl(current);
    assertAllowed(url, guardrails);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        redirect: "manual",
        headers: {
          // Identifies the crawler honestly, so a site owner who wants to
          // block it can.
          "User-Agent": "AscendLXP-ContentCrawler/1.0 (+corporate L&D catalogue)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new BlockedUrlError(current, `redirect with no location`);
      current = new URL(location, url).href;
      continue;
    }
    if (!response.ok) {
      throw new Error(`${url.href} returned ${response.status}`);
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!/text\/html|text\/plain|application\/xhtml/i.test(contentType)) {
      throw new Error(`${url.href} is ${contentType || "an unknown type"}, not a readable page`);
    }

    // Read with a hard cap rather than trusting content-length, which a
    // server can understate.
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_BYTES) {
            await reader.cancel();
            break;
          }
          chunks.push(value);
        }
      }
    }

    const html = new TextDecoder().decode(
      chunks.length === 1 ? chunks[0] : Buffer.concat(chunks.map((c) => Buffer.from(c))),
    );
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? url.hostname;
    const text = htmlToText(html);

    return {
      url: url.href,
      title: title.slice(0, 200),
      text: text.slice(0, MAX_TEXT_CHARS),
      truncated: text.length > MAX_TEXT_CHARS || total > MAX_BYTES,
    };
  }

  throw new BlockedUrlError(raw, "too many redirects");
}
