-- AlterTable
ALTER TABLE "QuoteRequest" ADD COLUMN     "delivery" JSONB,
ADD COLUMN     "deliveryAnsweredAt" TIMESTAMP(3);
