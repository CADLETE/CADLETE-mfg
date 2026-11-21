-- CreateEnum
CREATE TYPE "PaymentRoute" AS ENUM ('ONLINE', 'BANK_TRANSFER', 'PURCHASE_ORDER');

-- CreateEnum
CREATE TYPE "DocumentKind" AS ENUM ('PURCHASE_ORDER', 'PROFORMA_INVOICE', 'INVOICE', 'PACKING_LIST', 'INSPECTION_REPORT', 'MATERIAL_CERTIFICATE', 'CONFORMANCE_CERTIFICATE', 'SAMPLE_MEDIA', 'SHIPPING_DOCUMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "SampleStatus" AS ENUM ('WAITING', 'APPROVED', 'CHANGES_REQUESTED');

-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'SAMPLE_APPROVAL';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "billing" JSONB,
ADD COLUMN     "deliveryNote" TEXT,
ADD COLUMN     "paymentRoute" "PaymentRoute";

-- CreateTable
CREATE TABLE "OrderDocument" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "kind" "DocumentKind" NOT NULL,
    "title" TEXT NOT NULL,
    "fileId" UUID NOT NULL,
    "sampleId" UUID,
    "fromCustomer" BOOLEAN NOT NULL DEFAULT false,
    "visibleToCustomer" BOOLEAN NOT NULL DEFAULT true,
    "uploadedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "carrier" TEXT NOT NULL,
    "trackingNumber" TEXT,
    "trackingUrl" TEXT,
    "shippedAt" TIMESTAMP(3) NOT NULL,
    "deliveredAt" TIMESTAMP(3),
    "note" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderSample" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "round" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "videoUrl" TEXT,
    "status" "SampleStatus" NOT NULL DEFAULT 'WAITING',
    "customerNote" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedById" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderSample_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrderDocument_orderId_idx" ON "OrderDocument"("orderId");

-- CreateIndex
CREATE INDEX "Shipment_orderId_idx" ON "Shipment"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderSample_orderId_round_key" ON "OrderSample"("orderId", "round");

-- AddForeignKey
ALTER TABLE "OrderDocument" ADD CONSTRAINT "OrderDocument_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderDocument" ADD CONSTRAINT "OrderDocument_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "OrderSample"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderSample" ADD CONSTRAINT "OrderSample_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
