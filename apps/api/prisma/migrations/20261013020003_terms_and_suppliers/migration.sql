-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "advancePct" INTEGER,
ADD COLUMN     "paymentDays" INTEGER,
ADD COLUMN     "paymentNote" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "paymentDays" INTEGER,
ADD COLUMN     "routingNote" TEXT,
ADD COLUMN     "supplierCost" DECIMAL(14,2),
ADD COLUMN     "supplierCurrency" TEXT,
ADD COLUMN     "supplierDueAt" TIMESTAMP(3),
ADD COLUMN     "supplierId" UUID,
ADD COLUMN     "supplierPo" TEXT;

-- CreateTable
CREATE TABLE "Supplier" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT,
    "country" TEXT NOT NULL DEFAULT 'IN',
    "services" TEXT[],
    "contactName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "ndaSigned" BOOLEAN NOT NULL DEFAULT false,
    "ndaUntil" TIMESTAMP(3),
    "rating" INTEGER,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Order_supplierId_idx" ON "Order"("supplierId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
