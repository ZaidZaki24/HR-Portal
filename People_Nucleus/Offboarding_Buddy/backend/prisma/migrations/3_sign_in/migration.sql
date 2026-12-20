-- Employees sign in with Microsoft: who took each interview.
ALTER TABLE "Interview" ADD COLUMN "employeeEmail" TEXT;
ALTER TABLE "Interview" ADD COLUMN "employeeOid" TEXT;
CREATE INDEX "Interview_employeeOid_idx" ON "Interview"("employeeOid");

-- Admins sign in with a one-time code emailed to them.
CREATE TABLE "AdminCode" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminCode_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AdminCode_email_createdAt_idx" ON "AdminCode"("email", "createdAt");

-- HR admins added from the console by another admin.
CREATE TABLE "Admin" (
    "email" TEXT NOT NULL,
    "addedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Admin_pkey" PRIMARY KEY ("email")
);
