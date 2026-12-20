-- ==========================================================================
-- Tiered question formats.
--
-- An assessment item is no longer "a stem and some options". It has a tier
-- (text, activity, simulation), one of thirty-one formats, and the material
-- that format needs: on-screen assets, a timeline of events for simulations
-- that move, a branch graph for choices that lead somewhere, and a rubric for
-- written answers. Each lives in its own column rather than one blob so a
-- query can ask "which simulations had no timeline" without parsing JSON.
--
-- The application's source of truth for the shapes is src/lib/types.ts
-- (AssessmentItem and friends); the format list mirrors
-- src/lib/question-types.ts and must be extended there first.
-- ==========================================================================

BEGIN;

CREATE TYPE question_tier AS ENUM ('text', 'activity', 'simulation');

CREATE TYPE question_type AS ENUM (
  -- Tier 1 — simple text
  'single_best', 'multi_select', 'true_false_reason', 'situational_judgment',
  'short_answer', 'fill_blank', 'odd_one_out',
  -- Tier 2 — activity screen
  'scenario_mcq', 'ranking', 'inbox_triage', 'document_review',
  'data_interpretation', 'chat_reply', 'matching', 'categorize', 'hotspot',
  'form_fill', 'spot_difference', 'code_debug', 'code_output', 'code_fill',
  'code_order',
  -- Tier 3 — animated simulation
  'live_inbox', 'live_chat', 'live_dashboard', 'timed_decision',
  'branching_story', 'meeting_sim', 'live_code_run', 'resource_juggling',
  'phone_call'
);

-- Existing rows used free text for three pre-tier kinds; map them onto the
-- formats they became.
ALTER TABLE assessment_item
  ALTER COLUMN question_type TYPE question_type USING (
    CASE question_type
      WHEN 'single'   THEN 'single_best'
      WHEN 'multiple' THEN 'multi_select'
      WHEN 'scenario' THEN 'scenario_mcq'
      ELSE question_type
    END
  )::question_type;

ALTER TABLE assessment_item
  ADD COLUMN tier            question_tier,
  -- Department bank the item was written for: sales, support, hr, …
  ADD COLUMN department      text,
  -- Code, tables, charts, emails, chat turns, documents, screens, forms,
  -- dashboard metrics, allocation targets.
  ADD COLUMN assets          jsonb,
  -- Tier 3: events with timestamps — a message at 5s, a metric alert at 12s,
  -- a decision moment at 20s.
  ADD COLUMN timeline        jsonb,
  -- Branching formats: nodes, each choice mapped to the next node, scored.
  ADD COLUMN branches        jsonb,
  -- Written answers: criteria with points, a model answer, key terms.
  ADD COLUMN scoring_rubric  jsonb,
  -- Where the item came from: written for this run, the approved bank, or a seed.
  ADD COLUMN source          text CHECK (source IN ('generated', 'bank', 'seed'));

UPDATE assessment_item SET tier = CASE
  WHEN question_type IN ('single_best', 'multi_select', 'true_false_reason', 'situational_judgment',
                         'short_answer', 'fill_blank', 'odd_one_out') THEN 'text'::question_tier
  WHEN question_type IN ('live_inbox', 'live_chat', 'live_dashboard', 'timed_decision', 'branching_story',
                         'meeting_sim', 'live_code_run', 'resource_juggling', 'phone_call') THEN 'simulation'::question_tier
  ELSE 'activity'::question_tier
END;

ALTER TABLE assessment_item ALTER COLUMN tier SET NOT NULL;

-- A simulation that moves must carry its clock, and a written answer its
-- rubric; an item missing either cannot be scored.
ALTER TABLE assessment_item
  ADD CONSTRAINT assessment_item_timeline_for_timed CHECK (
    question_type NOT IN ('live_inbox', 'timed_decision', 'meeting_sim', 'phone_call')
    OR timeline IS NOT NULL
  ),
  ADD CONSTRAINT assessment_item_branches_for_branching CHECK (
    question_type NOT IN ('live_chat', 'branching_story', 'meeting_sim', 'phone_call')
    OR branches IS NOT NULL
  ),
  ADD CONSTRAINT assessment_item_rubric_for_written CHECK (
    question_type <> 'short_answer' OR scoring_rubric IS NOT NULL
  );

CREATE INDEX assessment_item_format_idx ON assessment_item (tenant_id, tier, question_type);

-- Partial credit: a response's score is 0..1 rather than right/wrong.
ALTER TABLE assessment_response
  ADD CONSTRAINT assessment_response_score_range CHECK (score IS NULL OR (score >= 0 AND score <= 1));

COMMIT;
