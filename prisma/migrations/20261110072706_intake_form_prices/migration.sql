-- Prices from the SNIPs Surgery Intake Form (Nov 2026).
-- Only replaces the original placeholder amounts, so any price an admin already changed is kept.
UPDATE "PriceRule" SET "amountCents" = 16000, "updatedAt" = now() WHERE "code" = 'CAT_SPAY' AND "amountCents" = 7500;
UPDATE "PriceRule" SET "amountCents" = 12000, "updatedAt" = now() WHERE "code" = 'CAT_NEUTER' AND "amountCents" = 5500;
UPDATE "PriceRule" SET "amountCents" = 32000, "updatedAt" = now() WHERE "code" = 'DOG_SPAY' AND "amountCents" = 15000;
UPDATE "PriceRule" SET "amountCents" = 30000, "updatedAt" = now() WHERE "code" = 'DOG_NEUTER' AND "amountCents" = 12000;

-- The SNIPs package includes surgery and up to 2 vaccines.
UPDATE "PriceRule" SET "amountCents" = 0, "description" = 'Rabies vaccine (included)', "updatedAt" = now()
  WHERE "code" = 'RABIES_VACCINE' AND "amountCents" = 1500;
UPDATE "PriceRule" SET "amountCents" = 0, "description" = 'Feline distemper (FVRCP) (included)', "species" = 'CAT', "updatedAt" = now()
  WHERE "code" = 'FVRCP_VACCINE' AND "amountCents" = 1500;
-- The old single microchip price is replaced by the two microchip options below.
UPDATE "PriceRule" SET "active" = false, "updatedAt" = now() WHERE "code" = 'MICROCHIP' AND "amountCents" = 2500;

INSERT INTO "PriceRule" ("id", "code", "description", "species", "sex", "amountCents", "active", "updatedAt") VALUES
  (gen_random_uuid()::text, 'CAT_SPAY', 'Feline spay', 'CAT', 'FEMALE', 16000, true, now()),
  (gen_random_uuid()::text, 'CAT_NEUTER', 'Feline neuter', 'CAT', 'MALE', 12000, true, now()),
  (gen_random_uuid()::text, 'DOG_SPAY', 'Canine spay', 'DOG', 'FEMALE', 32000, true, now()),
  (gen_random_uuid()::text, 'DOG_NEUTER', 'Canine neuter', 'DOG', 'MALE', 30000, true, now()),
  (gen_random_uuid()::text, 'RABIES_VACCINE', 'Rabies vaccine (included)', NULL, NULL, 0, true, now()),
  (gen_random_uuid()::text, 'FVRCP_VACCINE', 'Feline distemper (FVRCP) (included)', 'CAT', NULL, 0, true, now()),
  (gen_random_uuid()::text, 'DHPP_VACCINE', 'Canine distemper (DHLPP) (included)', 'DOG', NULL, 0, true, now()),
  (gen_random_uuid()::text, 'MICROCHIP_LVH', 'Implant microchip (LVH provides chip)', NULL, NULL, 4500, true, now()),
  (gen_random_uuid()::text, 'MICROCHIP_RESCUE', 'Implant microchip (rescue provides chip)', NULL, NULL, 1500, true, now()),
  (gen_random_uuid()::text, 'TATTOO', 'Tattoo (single line on abdomen)', NULL, NULL, 1000, true, now()),
  (gen_random_uuid()::text, 'FELV_FIV_LVH', 'FeLV/FIV test (LVH provides test)', 'CAT', NULL, 5000, true, now()),
  (gen_random_uuid()::text, 'FELV_FIV_RESCUE', 'FeLV/FIV test (rescue provides test)', 'CAT', NULL, 2500, true, now()),
  (gen_random_uuid()::text, 'HEARTWORM_SNAP', 'Heartworm SNAP test', 'DOG', NULL, 4800, true, now())
ON CONFLICT ("code") DO NOTHING;

-- Surgical records are medical records: retained, never deleted.
CREATE TRIGGER surgical_report_no_delete BEFORE DELETE ON "SurgicalReport"
  FOR EACH ROW EXECUTE FUNCTION snips_block_delete();
