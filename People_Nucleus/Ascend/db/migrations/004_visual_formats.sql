-- ==========================================================================
-- Eleven hands-on and visual formats: reverse questions, lightning rounds,
-- estimate sliders, priority matrices, highlighting, spreadsheet cells,
-- labelled and clickable diagrams, workplace pictures, stories and
-- architecture reviews. Mirrors src/lib/question-types.ts.
-- ==========================================================================

BEGIN;

ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'reverse_question';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'lightning_round';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'estimate';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'priority_matrix';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'highlight_errors';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'spreadsheet';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'diagram_label';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'diagram_question';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'picture_question';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'story_questions';
ALTER TYPE question_type ADD VALUE IF NOT EXISTS 'architecture_review';

COMMIT;
