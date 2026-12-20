import "server-only";
import { ai } from "./config";
import { PROFICIENCY_LABELS } from "../types";
import type { Competency, ProficiencyLevel } from "../types";

/* ==================================================================== *
 * Content discovery with OpenAI's web search.
 *
 * The OpenAI equivalent of the Claude-native path in websearch.ts: a
 * search-grounded model finds real content and returns citations, so the
 * catalogue is filled from pages that actually exist rather than from the
 * model's memory. Reached when the platform is on the OpenAI provider.
 *
 * Uses the search API model over chat/completions. Citations arrive as
 * message annotations — captured separately from the prose, because a model
 * naming a source in its notes has not thereby proved it visited one.
 * ==================================================================== */

const MODEL = process.env.OPENAI_SEARCH_MODEL ?? "gpt-5-search-api";

export const openaiSearchConfigured = () =>
  ai.provider === "openai" && Boolean(ai.openai.apiKey);

export interface SearchFindings {
  notes: string;
  sources: string[];
  searches: number;
}

interface ChatResponse {
  choices?: {
    message?: {
      content?: string | null;
      annotations?: { url_citation?: { url?: string } }[];
    };
  }[];
  error?: { message?: string };
}

export async function searchForContentOpenAI(input: {
  competency: Competency;
  levelBand: [ProficiencyLevel, ProficiencyLevel];
  existingTitles: string[];
  preferredProviders?: string[];
  maxResults: number;
  allowedDomains?: string[];
  blockedDomains?: string[];
}): Promise<SearchFindings> {
  const { competency, levelBand, existingTitles, preferredProviders, maxResults, allowedDomains, blockedDomains } =
    input;

  const brief = `Find learning content that develops "${competency.name}" for someone moving from ${PROFICIENCY_LABELS[levelBand[0]]} (level ${levelBand[0]}) to ${PROFICIENCY_LABELS[levelBand[1]]} (level ${levelBand[1]}).

WHAT THE COMPETENCY MEANS HERE
${competency.summary}
Sub-skills: ${competency.subSkills.join(", ")}
Level ${levelBand[0]} looks like: ${competency.levelDescriptors[levelBand[0]]}
Level ${levelBand[1]} looks like: ${competency.levelDescriptors[levelBand[1]]}

CONSTRAINTS
- Search for real, currently reachable content: named courses, named books, named articles from credible providers.
${preferredProviders?.length ? `- The organisation licenses these providers, so prefer them: ${preferredProviders.join(", ")}.\n` : ""}- Already in our catalogue, do not return these: ${existingTitles.slice(0, 60).join("; ") || "(catalogue is empty)"}
${allowedDomains?.length ? `- Restrict to these domains: ${allowedDomains.join(", ")}.\n` : ""}${blockedDomains?.length ? `- Never use these domains: ${blockedDomains.join(", ")}.\n` : ""}- Aim for ${maxResults} genuinely different items across formats — not ${maxResults} variations of one course.
- Report only what the search results support. An item you cannot verify is worse than one fewer item.

List what you found: title, provider, URL, roughly how long it takes, and why it suits this level band.`;

  const res = await fetch(`${ai.openai.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ai.openai.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        {
          role: "system",
          content:
            "You are Ascend's content curator for a corporate L&D catalogue. You search the web for learning content and report only what the search results actually support. You never invent a course, provider, URL or duration. If results are thin, return fewer items rather than filling the gap from memory.",
        },
        { role: "user", content: brief },
      ],
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`OpenAI search ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = (await res.json()) as ChatResponse;
  if (data.error) throw new Error(data.error.message ?? "OpenAI search failed.");

  const message = data.choices?.[0]?.message;
  const notes = message?.content ?? "";
  const sources = new Set<string>();
  for (const a of message?.annotations ?? []) {
    if (a.url_citation?.url) sources.add(a.url_citation.url);
  }
  return { notes, sources: [...sources], searches: sources.size ? 1 : 0 };
}
