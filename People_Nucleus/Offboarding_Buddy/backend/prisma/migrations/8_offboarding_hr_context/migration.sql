-- Personalised exit interview: the HR context Jazzmin pulls from Nucleus at /start
-- (division, grade, region, tenure, line manager, HRBP), stored as JSON text.
ALTER TABLE "Interview" ADD COLUMN "hrContext" TEXT;
