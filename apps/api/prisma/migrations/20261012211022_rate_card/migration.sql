-- CreateEnum
CREATE TYPE "RateCardStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "RateCard" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "RateCardStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "rates" JSONB NOT NULL,
    "problems" JSONB NOT NULL DEFAULT '[]',
    "sourceName" TEXT NOT NULL,
    "importedById" UUID NOT NULL,
    "publishedById" UUID,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RateCard_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RateCard_version_key" ON "RateCard"("version");
