DROP INDEX IF EXISTS "Order_stripeSessionId_key";

ALTER TABLE "Order" DROP COLUMN IF EXISTS "stripeSessionId";
