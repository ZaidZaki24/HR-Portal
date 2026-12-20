/**
 * Alex's rules-first command parser: plain, unmistakable commands about the
 * board that is open ("move sara khan to shortlist", "reject usman tariq",
 * "run shortlisting", "how many are in the longlist") become an action right
 * here, matched against the roles and candidates the page already knows, with
 * no interpreter call. Anything it is not sure of returns null and goes to the
 * interpreter as before, so no command loses what Alex can do with it.
 *
 * No app imports, so it runs (and is tested) on its own: node alex-rules.test.ts
 */
type Action = { tool: string; args: Record<string, any>; say?: string };

export const STAGE_LABEL: Record<string, string> = {
  APPLIED: "Applied", LONGLIST: "Longlist", SHORTLIST: "Shortlist",
  CULTURE_QUOTIENT: "Culture Quotient Assessment", INTERVIEW_1: "AI Interview (Moxiv)",
  INTERVIEW_2: "Panel Interview", REJECTED: "Not selected",
};

export const norm = (s?: string) =>
  (s || "").toLowerCase().replace(/\[demo\]/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

export function normStage(raw?: string): string | null {
  if (!raw) return null;
  const s = raw.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  if (STAGE_LABEL[s]) return s;
  const t = (raw || "").toLowerCase();
  // Speech-to-text writes numbers as words: "round two", "second round", "2nd interview".
  const second = /\b(round\s*(2|two)|r2|second|2nd)\b/.test(t);
  const first = /\b(round\s*(1|one)|r1|first|1st|l1)\b/.test(t);
  if (/panel|final/.test(t) || (second && /interview|round/.test(t))) return "INTERVIEW_2";
  if (/\bai\b|moxiv|interview/.test(t) || (first && /round|interview/.test(t))) return "INTERVIEW_1";
  if (/culture|\bc\s?q\b/.test(t)) return "CULTURE_QUOTIENT";
  if (/short/.test(t)) return "SHORTLIST";
  if (/long/.test(t)) return "LONGLIST";
  if (/(reject|not\s*select|disqualif)/.test(t)) return "REJECTED";
  if (/appl/.test(t)) return "APPLIED";
  return null;
}

// Speech-to-text spells names its own way ("sarah" for Sara, "hamsa" for Hamza):
// a word matches when it is one or two edits away, scaled to its length.
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const allowed = Math.max(a.length, b.length) >= 7 ? 2 : Math.max(a.length, b.length) >= 4 ? 1 : 0;
  if (!allowed || Math.abs(a.length - b.length) > allowed) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length] <= allowed;
}

export type RuleKnown = {
  jobs: string[];          // live role titles
  names: string[];         // candidates on the board that is open
  currentJob?: string;     // that board's role
};

// Two requests in one breath, a percentage, a number, a question or a
// correction need judgement: the interpreter handles those.
const NEEDS_AI = /\b(and|but|then|also|after|before|percent|top|not|don|dont|why|what|which|if)\b|\d/;
const FILLER = /^(?:(?:hey|ok|okay|um+|uh+|so|like|alex|please|can you|could you|would you|just)\s+)+|\s+please$/g;

/** The live role this phrase names, if it names exactly one. */
function knownJob(phrase: string, jobs: string[]): string | null {
  const n = norm(phrase.replace(/\b(role|position|job|pipeline|board)\b/g, ""));
  if (!n) return null;
  const hits = jobs.filter((j) => norm(j) === n);
  return hits.length === 1 ? hits[0] : null;
}

/** The one candidate on the board whose name every spoken word matches. */
function knownName(phrase: string, names: string[]): string | null {
  const said = norm(phrase).split(" ").filter(Boolean);
  if (!said.length || said.length > 4) return null;
  const people = [...new Set(names)].filter((nm) => {
    const words = norm(nm).split(" ");
    return said.every((t) => words.some((w) => w === t || (t.length > 2 && sameWord(t, w))));
  });
  return people.length === 1 ? people[0] : null;
}

/** A stage named outright (not "interview" on its own, which has two rounds). */
function knownStage(phrase: string): string | null {
  const t = norm(phrase).replace(/ (stage|column)$/, "");
  if (!t || t.split(" ").length > 4 || /^interviews?$/.test(t)) return null;
  return normStage(t);
}

export function ruleParse(transcript: string, known: RuleKnown): Action | null {
  // Punctuation is a question or a list: leave it to the interpreter.
  if (/[?,%]/.test(transcript)) return null;
  const s = norm(transcript).replace(FILLER, "").trim();
  if (!s || s.split(" ").length > 10 || NEEDS_AI.test(s)) return null;
  const forJob = (phrase?: string) => (phrase ? knownJob(phrase, known.jobs) : known.currentJob || null);
  let m: RegExpMatchArray | null;

  if ((m = s.match(/^(?:run|start)(?: the)? shortlisting(?: agent)?(?: for(?: the)? (.+))?$/))) {
    const job = forJob(m[1]);
    return job ? { tool: "run_shortlisting", args: { job }, say: `Running the shortlisting agent for ${job}.` } : null;
  }
  if ((m = s.match(/^undo(?: the)?(?: last)? shortlist(?:ing)?(?: for(?: the)? (.+))?$/))) {
    const job = forJob(m[1]);
    return job ? { tool: "undo_shortlisting", args: { job }, say: `Undoing the shortlist for ${job}.` } : null;
  }
  if ((m = s.match(/^(?:open|show)(?: me)?(?: the)? (?:pipeline|board) (?:for|of)(?: the)? (.+)$/))) {
    // A role that isn't live may be one to create: the interpreter decides that.
    const job = knownJob(m[1], known.jobs);
    return job ? { tool: "open_pipeline", args: { job }, say: `Opening the pipeline for ${job}.` } : null;
  }
  if (!known.currentJob) return null;
  if ((m = s.match(/^(?:move|put|push)(?: candidate)? (.+?) (?:to|into|in|on)(?: the)? (.+)$/))) {
    const name = knownName(m[1], known.names), stage = knownStage(m[2]);
    return name && stage
      ? { tool: "move_candidate", args: { job: known.currentJob, candidate_name: name, to_stage: stage }, say: `Moving ${name} to ${STAGE_LABEL[stage]}.` }
      : null;
  }
  if ((m = s.match(/^(?:reject|disqualify)(?: candidate)? (.+)$/))) {
    const name = knownName(m[1], known.names);
    return name
      ? { tool: "move_candidate", args: { job: known.currentJob, candidate_name: name, to_stage: "REJECTED" }, say: `Moving ${name} to Not selected.` }
      : null;
  }
  if ((m = s.match(/^how many(?: candidates| people| applicants)?(?: are)?(?: there)? (?:in|on|at)(?: the)? (.+)$/))) {
    const stage = knownStage(m[1]);
    return stage ? { tool: "count_stage", args: { job: known.currentJob, stage } } : null;
  }
  return null;
}
