-- Phase 2 foundations: roles (ConsoleUser replaces Admin), disclosures routed to
-- Employee Relations (Incident, Message.visibility), the consent gate (ConsentNote),
-- an audit trail, an email outbox, stable message numbers, entity scoping.
-- DropForeignKey
ALTER TABLE "TimelinePoint" DROP CONSTRAINT "TimelinePoint_interviewId_fkey";

-- AlterTable
ALTER TABLE "Interview" ADD COLUMN     "entityCode" TEXT;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "seq" SERIAL NOT NULL,
ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT 'record';

-- DropTable
DROP TABLE "TimelinePoint";


-- CreateTable
CREATE TABLE "ConsoleUser" (
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "entityCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "addedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConsoleUser_pkey" PRIMARY KEY ("email")
);

-- Everyone added from the old Admins tab keeps full access
INSERT INTO "ConsoleUser" ("email", "role", "entityCodes", "addedBy", "createdAt", "updatedAt")
SELECT "email", 'group_po', ARRAY[]::TEXT[], "addedBy", "createdAt", CURRENT_TIMESTAMP FROM "Admin";

-- DropTable
DROP TABLE "Admin";

-- CreateTable
CREATE TABLE "Incident" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "messageIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'open',
    "emailedTo" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "emailedAt" TIMESTAMP(3),
    "erNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsentNote" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "messageId" TEXT,
    "textOriginal" TEXT NOT NULL,
    "text" TEXT,
    "textEn" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decidedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "deliveredBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsentNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "meta" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Outbox" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "to" TEXT[],
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Incident_interviewId_idx" ON "Incident"("interviewId");

-- CreateIndex
CREATE INDEX "Incident_status_createdAt_idx" ON "Incident"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ConsentNote_interviewId_audience_key" ON "ConsentNote"("interviewId", "audience");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_idx" ON "AuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "AuditLog_actorEmail_at_idx" ON "AuditLog"("actorEmail", "at");

-- CreateIndex
CREATE INDEX "Outbox_sentAt_createdAt_idx" ON "Outbox"("sentAt", "createdAt");

-- CreateIndex
CREATE INDEX "Interview_status_completedAt_idx" ON "Interview"("status", "completedAt");

-- CreateIndex
CREATE INDEX "Interview_entityCode_idx" ON "Interview"("entityCode");

-- Existing messages get numbers in the order they were said
UPDATE "Message" m SET "seq" = o.rn
FROM (SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt", "id") AS rn FROM "Message") o
WHERE m."id" = o."id";
SELECT setval(pg_get_serial_sequence('"Message"', 'seq'), COALESCE((SELECT MAX("seq") FROM "Message"), 0) + 1, false);

-- CreateIndex
CREATE UNIQUE INDEX "Message_seq_key" ON "Message"("seq");

-- CreateIndex
CREATE INDEX "Message_interviewId_createdAt_idx" ON "Message"("interviewId", "createdAt");

-- AddForeignKey
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsentNote" ADD CONSTRAINT "ConsentNote_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Interviews flagged before this release become incidents for Employee Relations
-- (their individual messages can't be told apart afterwards, so none are marked).
INSERT INTO "Incident" ("id", "interviewId", "type", "summary", "status", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "id", 'unclassified', COALESCE("flagReason", 'Flagged during the interview'), 'open', COALESCE("completedAt", "startedAt"), CURRENT_TIMESTAMP
FROM "Interview" WHERE "isFlagged" = true;
