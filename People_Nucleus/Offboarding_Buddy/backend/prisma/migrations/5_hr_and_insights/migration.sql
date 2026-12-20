-- AlterTable
ALTER TABLE "Interview" ADD COLUMN     "codingError" TEXT,
ADD COLUMN     "codingStatus" TEXT,
ADD COLUMN     "hrEmployeeNo" TEXT;

-- CreateTable
CREATE TABLE "HrEmployee" (
    "employeeNo" TEXT NOT NULL,
    "workEmail" TEXT,
    "name" TEXT NOT NULL,
    "entityCode" TEXT NOT NULL,
    "department" TEXT,
    "team" TEXT,
    "teamSize" INTEGER,
    "jobTitle" TEXT,
    "grade" TEXT,
    "skillFamily" TEXT,
    "criticalRole" BOOLEAN NOT NULL DEFAULT false,
    "hireDate" TIMESTAMP(3),
    "managerNo" TEXT,
    "managerName" TEXT,
    "managerEmail" TEXT,
    "managerSince" TIMESTAMP(3),
    "lastPromotionDate" TIMESTAMP(3),
    "ratings" JSONB,
    "lastPayChangeDate" TIMESTAMP(3),
    "lastPayChangePct" DOUBLE PRECISION,
    "lastPayChangeType" TEXT,
    "batchId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HrEmployee_pkey" PRIMARY KEY ("employeeNo")
);

-- CreateTable
CREATE TABLE "HrEvent" (
    "id" TEXT NOT NULL,
    "employeeNo" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "detail" TEXT,
    "batchId" TEXT,

    CONSTRAINT "HrEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrSeparation" (
    "employeeNo" TEXT NOT NULL,
    "resignationDate" TIMESTAMP(3) NOT NULL,
    "lastDay" TIMESTAMP(3),
    "voluntary" BOOLEAN NOT NULL DEFAULT true,
    "regrettable" BOOLEAN,
    "regrettableReason" TEXT,
    "counterOfferDate" TIMESTAMP(3),
    "counterOfferPct" DOUBLE PRECISION,
    "counterOfferResult" TEXT,
    "batchId" TEXT,

    CONSTRAINT "HrSeparation_pkey" PRIMARY KEY ("employeeNo")
);

-- CreateTable
CREATE TABLE "CompCycle" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "entityCode" TEXT,
    "batchId" TEXT,

    CONSTRAINT "CompCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HrImportBatch" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'preview',
    "summary" JSONB NOT NULL,
    "problems" JSONB NOT NULL,
    "rows" JSONB NOT NULL,
    "before" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "committedAt" TIMESTAMP(3),
    "rolledBackAt" TIMESTAMP(3),

    CONSTRAINT "HrImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExitCoding" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "model" TEXT,
    "promptVersion" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExitCoding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "entityCode" TEXT,
    "title" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'watch',
    "detail" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "emailedAt" TIMESTAMP(3),
    "firstSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HrEmployee_workEmail_key" ON "HrEmployee"("workEmail");

-- CreateIndex
CREATE INDEX "HrEmployee_entityCode_idx" ON "HrEmployee"("entityCode");

-- CreateIndex
CREATE INDEX "HrEmployee_managerNo_idx" ON "HrEmployee"("managerNo");

-- CreateIndex
CREATE INDEX "HrEmployee_team_idx" ON "HrEmployee"("team");

-- CreateIndex
CREATE INDEX "HrEvent_employeeNo_date_idx" ON "HrEvent"("employeeNo", "date");

-- CreateIndex
CREATE INDEX "HrEvent_batchId_idx" ON "HrEvent"("batchId");

-- CreateIndex
CREATE INDEX "HrSeparation_resignationDate_idx" ON "HrSeparation"("resignationDate");

-- CreateIndex
CREATE INDEX "CompCycle_kind_date_idx" ON "CompCycle"("kind", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ExitCoding_interviewId_version_key" ON "ExitCoding"("interviewId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Alert_key_key" ON "Alert"("key");

-- CreateIndex
CREATE INDEX "Alert_status_entityCode_idx" ON "Alert"("status", "entityCode");

-- CreateIndex
CREATE INDEX "Interview_hrEmployeeNo_idx" ON "Interview"("hrEmployeeNo");

-- AddForeignKey
ALTER TABLE "ExitCoding" ADD CONSTRAINT "ExitCoding_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

