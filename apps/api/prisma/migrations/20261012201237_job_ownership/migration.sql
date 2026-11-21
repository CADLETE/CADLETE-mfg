-- AlterTable
ALTER TABLE "QuoteRequest" ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "firstQuoteAt" TIMESTAMP(3),
ADD COLUMN     "firstReplyAt" TIMESTAMP(3),
ADD COLUMN     "quoteDueAt" TIMESTAMP(3),
ADD COLUMN     "quoteEscalatedAt" TIMESTAMP(3),
ADD COLUMN     "replyDueAt" TIMESTAMP(3),
ADD COLUMN     "replyEscalatedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "EngineerProfile" (
    "userId" UUID NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'DFM Engineer',
    "services" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "maxOpenJobs" INTEGER NOT NULL DEFAULT 12,
    "autoAssign" BOOLEAN NOT NULL DEFAULT true,
    "awayFrom" TIMESTAMP(3),
    "awayUntil" TIMESTAMP(3),
    "coverUserId" UUID,
    "customerPhone" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EngineerProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "QuoteRequest_assignedToId_status_idx" ON "QuoteRequest"("assignedToId", "status");

-- AddForeignKey
ALTER TABLE "EngineerProfile" ADD CONSTRAINT "EngineerProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
