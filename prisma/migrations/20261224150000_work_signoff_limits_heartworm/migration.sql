-- CreateEnum
CREATE TYPE "WorkStatus" AS ENUM ('REQUESTED', 'DONE', 'NOT_DONE');

-- AlterTable: how many cats/dogs the hospital can take (null = no limit)
ALTER TABLE "Event" ADD COLUMN "maxCats" INTEGER,
ADD COLUMN "maxDogs" INTEGER;

-- AlterTable: work sign-off
ALTER TABLE "Charge" ADD COLUMN "workAt" TIMESTAMP(3),
ADD COLUMN "workById" TEXT,
ADD COLUMN "workByName" TEXT,
ADD COLUMN "workStatus" "WorkStatus";

-- AlterTable: heartworm SNAP result
ALTER TABLE "Animal" ADD COLUMN "heartwormPositiveFor" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "heartwormResult" TEXT,
ADD COLUMN "heartwormResultAt" TIMESTAMP(3);

-- Existing price-list charges. From now on these are billed once staff sign the work off,
-- so bills that are already finished must not change: anything on a finished animal, a closed
-- event, or a bill that has been paid counts as done. The rest waits for sign-off.
UPDATE "Charge" c
SET "workStatus" = CASE
  WHEN EXISTS (SELECT 1 FROM "Animal" a WHERE a."id" = c."animalId" AND a."status" IN ('COMPLETED', 'READY_FOR_PICKUP', 'PICKED_UP'))
    OR EXISTS (SELECT 1 FROM "Event" e WHERE e."id" = c."eventId" AND e."status" = 'CLOSED')
    OR EXISTS (SELECT 1 FROM "Payment" p WHERE p."organizationId" = c."organizationId" AND p."eventId" = c."eventId" AND p."status" = 'PAID')
  THEN 'DONE'::"WorkStatus" ELSE 'REQUESTED'::"WorkStatus" END
WHERE c."priceRuleCode" IS NOT NULL AND c."animalId" IS NOT NULL;

-- Extra vaccines the clinic can add at drop-off. Off until an admin sets a price in Settings > Prices.
INSERT INTO "PriceRule" ("id", "code", "description", "species", "sex", "amountCents", "active", "updatedAt") VALUES
  (gen_random_uuid()::text, 'FELV_VACCINE', 'Feline leukemia (FeLV) vaccine', 'CAT', NULL, 0, false, now()),
  (gen_random_uuid()::text, 'BORDETELLA_VACCINE', 'Bordetella (kennel cough) vaccine', 'DOG', NULL, 0, false, now())
ON CONFLICT ("code") DO NOTHING;
