-- CreateEnum
CREATE TYPE "FindingSeverity" AS ENUM ('MUST_FIX', 'SUGGESTION');

-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('OPEN', 'ANSWERED', 'RESOLVED', 'WAIVED');

-- CreateEnum
CREATE TYPE "FindingReply" AS ENUM ('WILL_REVISE', 'KEEP_AS_IS', 'QUESTION');

-- CreateTable
CREATE TABLE "ReviewFinding" (
    "id" UUID NOT NULL,
    "quoteRequestId" UUID NOT NULL,
    "itemId" UUID,
    "severity" "FindingSeverity" NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "status" "FindingStatus" NOT NULL DEFAULT 'OPEN',
    "sharedAt" TIMESTAMP(3),
    "raisedOnRevision" INTEGER NOT NULL DEFAULT 1,
    "reply" "FindingReply",
    "replyNote" TEXT,
    "repliedAt" TIMESTAMP(3),
    "repliedById" UUID,
    "createdById" UUID NOT NULL,
    "closedById" UUID,
    "closedAt" TIMESTAMP(3),
    "closeNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReviewFinding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReviewFinding_quoteRequestId_status_idx" ON "ReviewFinding"("quoteRequestId", "status");

-- AddForeignKey
ALTER TABLE "ReviewFinding" ADD CONSTRAINT "ReviewFinding_quoteRequestId_fkey" FOREIGN KEY ("quoteRequestId") REFERENCES "QuoteRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewFinding" ADD CONSTRAINT "ReviewFinding_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "QuoteRequestItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
