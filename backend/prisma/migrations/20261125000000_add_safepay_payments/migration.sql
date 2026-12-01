ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'SAFEPAY';

ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "safepayTrackerId" VARCHAR(255);

CREATE UNIQUE INDEX IF NOT EXISTS "Order_safepayTrackerId_key" ON "Order"("safepayTrackerId");
