-- CT voucher credits. A voucher # on an animal adds a negative line to the rescue's bill;
-- LVH bills the state for these amounts monthly. Amounts start at $0 and are set by an
-- admin under Settings > Prices (changing them updates vouchers already entered).
INSERT INTO "PriceRule" ("id", "code", "description", "species", "sex", "amountCents", "active", "updatedAt") VALUES
  (gen_random_uuid()::text, 'CT_VOUCHER_CAT_SPAY', 'CT voucher credit (feline spay)', 'CAT', 'FEMALE', 0, true, now()),
  (gen_random_uuid()::text, 'CT_VOUCHER_CAT_NEUTER', 'CT voucher credit (feline neuter)', 'CAT', 'MALE', 0, true, now()),
  (gen_random_uuid()::text, 'CT_VOUCHER_DOG_SPAY', 'CT voucher credit (canine spay)', 'DOG', 'FEMALE', 0, true, now()),
  (gen_random_uuid()::text, 'CT_VOUCHER_DOG_NEUTER', 'CT voucher credit (canine neuter)', 'DOG', 'MALE', 0, true, now())
ON CONFLICT ("code") DO NOTHING;

-- Animals that already have a CT voucher # get their credit line now.
INSERT INTO "Charge" ("id", "organizationId", "eventId", "animalId", "kind", "description", "amountCents", "priceRuleCode", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, a."organizationId", a."eventId", a."id", 'DISCOUNT',
       'CT voucher #' || btrim(a."ctVoucherNumber") || ' credit', r."amountCents", r."code", now(), now()
FROM "Animal" a
JOIN "PriceRule" r ON r."code" = 'CT_VOUCHER_' || a."species" || '_' || CASE a."sex" WHEN 'FEMALE' THEN 'SPAY' ELSE 'NEUTER' END
WHERE a."ctVoucherNumber" IS NOT NULL AND btrim(a."ctVoucherNumber") <> ''
  AND a."sex" <> 'UNKNOWN' AND a."species" IN ('CAT', 'DOG') AND a."voidedAt" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Charge" c WHERE c."animalId" = a."id" AND c."priceRuleCode" LIKE 'CT\_VOUCHER\_%');
