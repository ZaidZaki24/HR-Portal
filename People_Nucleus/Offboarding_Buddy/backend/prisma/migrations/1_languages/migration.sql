-- Multilingual interviews: the language an interview ran in, and an English
-- line under each message for HR. Existing interviews were all in English.
ALTER TABLE "Interview" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "Message" ADD COLUMN "textEn" TEXT;
