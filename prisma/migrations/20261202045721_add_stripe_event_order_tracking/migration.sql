-- AlterTable
ALTER TABLE "StripeEvent" ADD COLUMN     "stripeCreatedAt" INTEGER,
ADD COLUMN     "subscriptionId" TEXT;

-- CreateIndex
CREATE INDEX "StripeEvent_subscriptionId_stripeCreatedAt_idx" ON "StripeEvent"("subscriptionId", "stripeCreatedAt");
