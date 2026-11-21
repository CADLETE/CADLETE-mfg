-- CreateEnum
CREATE TYPE "RepeatPartStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateTable
CREATE TABLE "RepeatPart" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "serviceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "partNumber" TEXT,
    "fileId" UUID,
    "specification" JSONB NOT NULL,
    "sourceItemId" UUID,
    "currency" TEXT NOT NULL,
    "priceBreaks" JSONB NOT NULL,
    "leadTimeDays" INTEGER,
    "validUntil" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "status" "RepeatPartStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" UUID NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RepeatPart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RepeatPart_companyId_status_idx" ON "RepeatPart"("companyId", "status");

-- AddForeignKey
ALTER TABLE "RepeatPart" ADD CONSTRAINT "RepeatPart_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
