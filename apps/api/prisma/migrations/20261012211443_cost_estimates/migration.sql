-- CreateTable
CREATE TABLE "CostEstimate" (
    "id" UUID NOT NULL,
    "quoteRequestId" UUID NOT NULL,
    "itemId" UUID,
    "process" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "express" BOOLEAN NOT NULL DEFAULT false,
    "inputs" JSONB NOT NULL,
    "geometry" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "rateCardVersion" INTEGER NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CostEstimate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CostEstimate_quoteRequestId_createdAt_idx" ON "CostEstimate"("quoteRequestId", "createdAt");

-- AddForeignKey
ALTER TABLE "CostEstimate" ADD CONSTRAINT "CostEstimate_quoteRequestId_fkey" FOREIGN KEY ("quoteRequestId") REFERENCES "QuoteRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
