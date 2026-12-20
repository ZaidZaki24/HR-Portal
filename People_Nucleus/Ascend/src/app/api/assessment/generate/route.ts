import { NextResponse } from "next/server";
import { getCompetencies, getQuestions, saveQuestions } from "@/lib/store";
import { apiAdmin } from "@/lib/session";
import { generateAssessmentItems } from "@/lib/agent";
import { chooseType } from "@/lib/assessment";
import { MAX_ITEMS_PER_LEVEL, MAX_ITEMS_PER_REQUEST } from "@/lib/server/diagnostic";
import { validateItem } from "@/lib/question-scoring";
import { QUESTION_TYPES, TIERS_FOR_LEVEL, type QuestionType } from "@/lib/question-types";
import { resolveOrgDepartment } from "@/lib/org-departments";
import type { AssessmentItem, ProficiencyLevel } from "@/lib/types";
import { badJson, readJson } from "@/lib/server/request";
import { LEVELS, MAX_LEVEL } from "@/lib/types";

export const maxDuration = 300;

/**
 * Authoring new assessment items. Generated items are returned for review and
 * only written to the live bank when `commit` is set — a mis-keyed item would
 * mis-measure a real person, so a human sees every item first.
 */
export async function POST(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    competencyId?: string;
    /** Department bank to write for. */
    department?: string;
    /** A format, or "mixed" to balance formats by level. */
    type?: string;
    /** How many items to write at each level, e.g. { "3": 5, "4": 2 }. */
    counts?: Record<string, number>;
    /** Older shape: a list of levels, one item each. */
    difficulties?: number[];
    commit?: AssessmentItem[];
  }>(request);
  if (!body) return badJson();

  // Second call: the administrator approved a set of items.
  if (Array.isArray(body.commit)) {
    const bank = await getQuestions();
    const known = new Set(bank.map((q) => q.id));
    // Re-validated on the way in: the review screen is a client, and an item
    // edited or forged there must not reach a candidate mis-keyed.
    const fresh = body.commit.filter((q) => q.id && !known.has(q.id) && !validateItem(q).length);
    if (!fresh.length) {
      return NextResponse.json({ error: "Nothing new to add." }, { status: 400 });
    }
    await saveQuestions([...bank, ...fresh]);
    return NextResponse.json({ added: fresh.length, total: bank.length + fresh.length });
  }

  const competencies = await getCompetencies();
  const competency = competencies.find((c) => c.id === body.competencyId);
  if (!competency) {
    return NextResponse.json({ error: "Choose a competency to write items for." }, { status: 400 });
  }

  /*
   * Counts per level, clamped. The older `difficulties: [2,3,4]` shape still
   * works and means one item at each of those levels.
   */
  const counts: Partial<Record<ProficiencyLevel, number>> = {};
  if (body.counts && typeof body.counts === "object") {
    for (const level of LEVELS) {
      const asked = Number(body.counts[String(level)] ?? 0);
      if (Number.isFinite(asked) && asked > 0) {
        counts[level] = Math.min(MAX_ITEMS_PER_LEVEL, Math.floor(asked));
      }
    }
  } else {
    for (const d of body.difficulties ?? LEVELS) {
      const level = Math.min(MAX_LEVEL, Math.max(1, Math.round(d))) as ProficiencyLevel;
      counts[level] = (counts[level] ?? 0) + 1;
    }
  }

  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  if (!total) {
    return NextResponse.json({ error: "Choose how many items to write." }, { status: 400 });
  }
  if (total > MAX_ITEMS_PER_REQUEST) {
    return NextResponse.json(
      {
        error: `That is ${total} items in one go. Ask for ${MAX_ITEMS_PER_REQUEST} or fewer — you can run it again to top up.`,
      },
      { status: 400 },
    );
  }

  // Expand counts into one request per item. "mixed" picks a format the
  // level suits, rotating so a batch is not five of the same thing.
  // An org department id, or a family id for the generic banks.
  const { org: orgDepartment, family: department } = resolveOrgDepartment({ explicit: body.department });
  const fixed = body.type && body.type in QUESTION_TYPES ? (body.type as QuestionType) : null;
  const requests: { type: QuestionType; difficulty: ProficiencyLevel }[] = [];
  const used: QuestionType[] = [];
  for (const level of LEVELS) {
    for (let n = 0; n < (counts[level] ?? 0); n++) {
      const tiers = TIERS_FOR_LEVEL[level];
      const type = fixed ?? chooseType({ tier: tiers[n % tiers.length], department, used });
      used.push(type);
      requests.push({ type, difficulty: level });
    }
  }

  const bank = await getQuestions();
  const { items, notice } = await generateAssessmentItems({
    competency,
    requests,
    department,
    orgDepartment,
    existingPrompts: bank.filter((q) => q.competencyId === competency.id).map((q) => q.stem),
    bank,
  });

  return NextResponse.json({
    items,
    notice,
    bankSize: bank.filter((q) => q.competencyId === competency.id).length,
  });
}

/** DELETE — retire an item from the bank. */
export async function DELETE(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }
  const body = await readJson<{ id?: string }>(request);
  if (!body) return badJson();
  const { id } = body;
  const bank = await getQuestions();
  const item = bank.find((q) => q.id === id);
  if (!item) return NextResponse.json({ error: "No such item." }, { status: 404 });

  // The bank is grounding and fallback now, not the paper itself — candidates'
  // questions are written for them — so any item can be retired.
  const remaining = bank.filter((q) => q.id !== id);
  await saveQuestions(remaining);
  return NextResponse.json({ total: remaining.length });
}
