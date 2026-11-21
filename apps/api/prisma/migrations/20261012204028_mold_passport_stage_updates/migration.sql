-- CreateEnum
CREATE TYPE "ToolKind" AS ENUM ('INJECTION_MOLD', 'DIE_CASTING_DIE', 'OTHER');

-- CreateEnum
CREATE TYPE "ToolStatus" AS ENUM ('IN_MANUFACTURE', 'TRIAL', 'ACTIVE', 'MAINTENANCE', 'STORED', 'TRANSFER_REQUESTED', 'TRANSFERRED', 'RETIRED');

-- CreateEnum
CREATE TYPE "ToolEventKind" AS ENUM ('CREATED', 'TRIAL', 'SAMPLES_APPROVED', 'PRODUCTION_RUN', 'MAINTENANCE', 'REPAIR', 'MOVED', 'NOTE', 'TRANSFER_REQUESTED', 'TRANSFERRED', 'RETIRED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentKind" ADD VALUE 'FIRST_ARTICLE_INSPECTION';
ALTER TYPE "DocumentKind" ADD VALUE 'CMM_REPORT';
ALTER TYPE "DocumentKind" ADD VALUE 'DIMENSION_REPORT';
ALTER TYPE "DocumentKind" ADD VALUE 'PRODUCTION_MEDIA';

-- AlterTable
ALTER TABLE "OrderDocument" ADD COLUMN     "eventId" UUID;

-- AlterTable
ALTER TABLE "OrderEvent" ADD COLUMN     "videoUrl" TEXT;

-- CreateTable
CREATE TABLE "Tool" (
    "id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "companyId" UUID NOT NULL,
    "orderId" UUID,
    "quoteRequestId" UUID,
    "kind" "ToolKind" NOT NULL,
    "name" TEXT NOT NULL,
    "partNames" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "material" TEXT,
    "cavities" INTEGER,
    "size" TEXT,
    "weightKg" DECIMAL(10,2),
    "pressTonnage" INTEGER,
    "runner" TEXT,
    "expectedLifeShots" INTEGER,
    "shotCount" INTEGER NOT NULL DEFAULT 0,
    "status" "ToolStatus" NOT NULL DEFAULT 'IN_MANUFACTURE',
    "storageLocation" TEXT,
    "condition" TEXT,
    "ownedSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "internalNotes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tool_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolEvent" (
    "id" UUID NOT NULL,
    "toolId" UUID NOT NULL,
    "kind" "ToolEventKind" NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "shots" INTEGER,
    "isInternal" BOOLEAN NOT NULL DEFAULT false,
    "actorUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ToolEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolPhoto" (
    "toolId" UUID NOT NULL,
    "fileId" UUID NOT NULL,
    "caption" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ToolPhoto_pkey" PRIMARY KEY ("toolId","fileId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tool_reference_key" ON "Tool"("reference");

-- CreateIndex
CREATE INDEX "Tool_companyId_idx" ON "Tool"("companyId");

-- CreateIndex
CREATE INDEX "Tool_orderId_idx" ON "Tool"("orderId");

-- CreateIndex
CREATE INDEX "ToolEvent_toolId_createdAt_idx" ON "ToolEvent"("toolId", "createdAt");

-- AddForeignKey
ALTER TABLE "OrderDocument" ADD CONSTRAINT "OrderDocument_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "OrderEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tool" ADD CONSTRAINT "Tool_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolEvent" ADD CONSTRAINT "ToolEvent_toolId_fkey" FOREIGN KEY ("toolId") REFERENCES "Tool"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ToolPhoto" ADD CONSTRAINT "ToolPhoto_toolId_fkey" FOREIGN KEY ("toolId") REFERENCES "Tool"("id") ON DELETE CASCADE ON UPDATE CASCADE;
