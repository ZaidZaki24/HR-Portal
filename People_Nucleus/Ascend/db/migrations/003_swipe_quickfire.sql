-- ==========================================================================
-- Two fast, low-reading formats: swipe cards (Tier 2) and quick-fire rounds
-- (Tier 3). Mirrors src/lib/question-types.ts.
-- ==========================================================================

BEGIN;

ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'swipe_cards';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'quick_fire';

COMMIT;
