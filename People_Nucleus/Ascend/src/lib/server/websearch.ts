import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { PROFICIENCY_LABELS } from "../types";
import type { Competency, ProficiencyLevel } from "../types";

/* ==================================================================== *
 * Content discovery with Claude's own web search.
 *
 * This is the one call in the platform that does NOT go through Bedrock,
 * and the reason is not preference: Bedrock rejects the server-side tools
 * outright.
 *
 *   web_search_20260209  ->  400 tool type is not supported for this model
 *   web_search_20250305  ->  400 tool type is not supported for this model
 *   web_fetch_20260209   ->  400 tool type is not supported for this model
 *
 * Verified against ap-southeast-2 with this account's credentials. So
 * discovery — and only discovery — uses the first-party API, where the
 * search runs on Anthropic's infrastructure and the model reads real pages
 * rather than recalling courses from training data.
 *
 * Everything else (plans, diagnostics, evaluation, the coach, analytics)
 * stays on Bedrock. This module is reached only when ANTHROPIC_API_KEY is
 * set; without it, discovery falls back to the self-coded crawler in
 * crawler.ts, which needs a search-provider key instead.
 * ==================================================================== */

const MODEL = process.env.ANTHROPIC_DISCOVERY_MODEL ?? "claude-opus-5";

export const nativeSearchConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

export interface SearchFindings {
  /** The model's curation notes, to be shaped into catalogue rows. */
  notes: string;
  /** Every URL the search actually returned, for the audit trail. */
  sources: string[];
  searches: number;
}

/**
 * Searches the live web for learning content and reports what the results
 * support.
 *
 * The URLs are captured separately from the prose. An administrator
 * approving a catalogue entry needs to see where it came from, and a model
 * that names a source in its notes has not thereby proved it visited one.
 */
export async function searchForContent(input: {
  competency: Competency;
  levelBand: [ProficiencyLevel, ProficiencyLevel];
  existingTitles: string[];
  preferredProviders?: string[];
  maxResults: number;
  allowedDomains?: string[];
  blockedDomains?: string[];
}): Promise<SearchFindings> {
  const {
    competency,
    levelBand,
    existingTitles,
    preferredProviders,
    maxResults,
    allowedDomains,
    blockedDomains,
  } = input;

  const brief = `Find learning content that develops "${competency.name}" for someone moving from ${PROFICIENCY_LABELS[levelBand[0]]} (level ${levelBand[0]}) to ${PROFICIENCY_LABELS[levelBand[1]]} (level ${levelBand[1]}).

WHAT THE COMPETENCY MEANS HERE
${competency.summary}
Sub-skills: ${competency.subSkills.join(", ")}
Level ${levelBand[0]} looks like: ${competency.levelDescriptors[levelBand[0]]}
Level ${levelBand[1]} looks like: ${competency.levelDescriptors[levelBand[1]]}

CONSTRAINTS
- Search for real, currently reachable content: named courses, named books, named articles from credible providers.
${preferredProviders?.length ? `- The organisation licenses these providers, so prefer them: ${preferredProviders.join(", ")}.\n` : ""}- Already in our catalogue, do not return these: ${existingTitles.slice(0, 60).join("; ") || "(catalogue is empty)"}
- Aim for ${maxResults} genuinely different items across formats — not ${maxResults} variations of one course.
- Skip anything the search results do not actually support. An item you cannot verify is worse than one fewer item.

Search now, then list what you found: title, provider, URL, roughly how long it takes, and why it suits this level band.`;

  const response = await getClient().messages.create({
    model: MODEL,
    max_tokens: 8000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    tools: [
      {
        type: "web_search_20260209",
        name: "web_search",
        max_uses: 8,
        // The administrator's source rules, enforced by the search tool
        // itself rather than asked for in the prompt.
        ...(allowedDomains?.length ? { allowed_domains: allowedDomains } : {}),
        ...(blockedDomains?.length ? { blocked_domains: blockedDomains } : {}),
      } as never,
    ],
    system:
      "You are Ascend's content curator for a corporate L&D catalogue. You search the web for learning content and report only what the search results actually support. You never invent a course, a provider, a URL or a duration. If the results are thin, say so and return fewer items rather than filling the gap from memory.",
    messages: [{ role: "user", content: brief }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("The search request was declined.");
  }

  const sources = new Set<string>();
  let searches = 0;
  for (const block of response.content) {
    if (block.type === "server_tool_use") searches += 1;
    if (block.type === "web_search_tool_result") {
      const content = (block as { content?: unknown }).content;
      if (Array.isArray(content)) {
        for (const item of content as { url?: string }[]) {
          if (item?.url) sources.add(item.url);
        }
      }
    }
  }

  const notes = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  return { notes, sources: [...sources], searches };
}
