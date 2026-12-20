-- CreateTable
CREATE TABLE "Interview" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_progress',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "isFlagged" BOOLEAN NOT NULL DEFAULT false,
    "flagReason" TEXT,
    "activeDurationSeconds" INTEGER,
    "employeeName" TEXT,
    "employeeTenure" TEXT,
    "coverage" TEXT,
    "primaryCategory" TEXT,
    "primarySubs" TEXT,
    "biggestFactor" TEXT,
    "primaryReasonSignal" TEXT,
    "timelineWindow" TEXT,
    "tippingPoint" TEXT,
    "exploredInternal" TEXT,
    "exploredWhyNot" TEXT,
    "couldChangeDetail" TEXT,
    "nps" INTEGER,
    "npsReasons" TEXT,
    "engagementTrend" TEXT,
    "referFriend" TEXT,
    "boomerang" TEXT,
    "candor" TEXT,
    "destMoveType" TEXT,
    "destIndustry" TEXT,
    "destCompRange" TEXT,
    "destCompany" TEXT,
    "destJobTitle" TEXT,
    "destAttracted" TEXT,
    "raisedWithHR" TEXT,
    "raisedResponse" TEXT,
    "valued" TEXT,
    "likedLeast" TEXT,
    "recommendManager" TEXT,
    "doBetter" TEXT,
    "additional" TEXT,
    "wouldReturn" TEXT,
    "closingEmoji" TEXT,
    "couldChangeMind" TEXT,

    CONSTRAINT "Interview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "categoryTag" TEXT,
    "subcategoryTag" TEXT,
    "sentimentTag" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeepdiveRating" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "categoryKey" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "direction" TEXT,
    "drivingFactor" TEXT,
    "factors" TEXT,
    "note" TEXT,

    CONSTRAINT "DeepdiveRating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimelinePoint" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "positionPct" DOUBLE PRECISION NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "label" TEXT NOT NULL,
    "aiFollowupQuestion" TEXT,
    "employeeResponse" TEXT,

    CONSTRAINT "TimelinePoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RankedReason" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "reasonText" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "RankedReason_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarewellNote" (
    "id" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "FarewellNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminUser" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "hashedPassword" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'admin',

    CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeepdiveRating_interviewId_categoryKey_key" ON "DeepdiveRating"("interviewId", "categoryKey");

-- CreateIndex
CREATE UNIQUE INDEX "FarewellNote_interviewId_key" ON "FarewellNote"("interviewId");

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeepdiveRating" ADD CONSTRAINT "DeepdiveRating_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimelinePoint" ADD CONSTRAINT "TimelinePoint_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RankedReason" ADD CONSTRAINT "RankedReason_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarewellNote" ADD CONSTRAINT "FarewellNote_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

