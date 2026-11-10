// Realistic development data. Run after `npm run db:reset` (records are
// retention-protected, so the seed refuses to run twice on the same DB).
import { PrismaClient, type Sex, type AnimalStatus } from "@prisma/client";
import { hashPassword } from "../src/lib/auth.js";
import { addDefaultCharges } from "../src/services/billing.js";
import { DEV_USERS } from "./dev-users.js";

const prisma = new PrismaClient();



async function main() {
  if (await prisma.user.findFirst({ where: { email: DEV_USERS.admin.email } })) {
    console.log("Already seeded. Run `npm run db:reset` for a fresh database.");
    return;
  }

  await prisma.priceRule.createMany({
    data: [
      { code: "CAT_SPAY", description: "Feline spay", species: "CAT", sex: "FEMALE", amountCents: 7500 },
      { code: "CAT_NEUTER", description: "Feline neuter", species: "CAT", sex: "MALE", amountCents: 5500 },
      { code: "DOG_SPAY", description: "Canine spay", species: "DOG", sex: "FEMALE", amountCents: 15000 },
      { code: "DOG_NEUTER", description: "Canine neuter", species: "DOG", sex: "MALE", amountCents: 12000 },
      { code: "RABIES_VACCINE", description: "Rabies vaccine", amountCents: 1500 },
      { code: "FVRCP_VACCINE", description: "FVRCP vaccine", amountCents: 1500 },
      { code: "MICROCHIP", description: "Microchip", amountCents: 2500 },
      { code: "PREGNANT_SPAY", description: "Pregnant/in-heat spay surcharge", species: "CAT", sex: "FEMALE", amountCents: 2500 },
    ],
  });

  const admin = await prisma.user.create({
    data: { email: DEV_USERS.admin.email, name: DEV_USERS.admin.name, role: "ADMIN", passwordHash: await hashPassword(DEV_USERS.admin.password) },
  });
  await prisma.user.create({
    data: { email: DEV_USERS.staff.email, name: DEV_USERS.staff.name, role: "STAFF", passwordHash: await hashPassword(DEV_USERS.staff.password) },
  });

  const event = await prisma.event.create({
    data: { name: "November Spay/Neuter Day", date: new Date("2026-11-14"), location: "Lebanon Vet Hospital", status: "ACTIVE" },
  });
  await prisma.event.create({ data: { name: "December Spay/Neuter Day", date: new Date("2026-12-12"), location: "Lebanon Vet Hospital" } });

  const orgs = [
    {
      key: "paws" as const,
      org: { name: "Paws & Claws Rescue", type: "RESCUE" as const, color: "#2563eb", contactName: "Dana Whitfield", contactPhone: "+18605550111", contactEmail: "intake@pawsrescue.test", pickupName: "Sam Ortiz", pickupPhone: "+18605550112", address: "12 Oak St, Colchester, CT 06415" },
      cats: [
        ["Mittens", "FEMALE", "DSH", "~1 yr", 7.2, "Gray tabby"], ["Biscuit", "MALE", "DSH", "6 months", 6.1, "Orange tabby"],
        ["Pepper", "FEMALE", "DMH", "~2 yrs", 8.4, "Black, white chest"], ["Tater", "MALE", "DSH", "5 months", 5.3, "Buff"],
        ["Juniper", "FEMALE", "DLH", "~3 yrs", 9.0, "Calico"], ["Ollie", "MALE", "Siamese mix", "~1 yr", 8.8, "Seal point"],
        ["Clover", "FEMALE", "DSH", "4 months", 4.2, "Tortie"],
      ],
    },
    {
      key: "acs" as const,
      org: { name: "Lebanon Animal Control", type: "ANIMAL_CONTROL" as const, color: "#dc2626", contactName: "Officer Lee", contactPhone: "+18605550142", address: "579 Exeter Rd, Lebanon, CT 06249", notifyEachAnimal: true },
      cats: [
        ["ACS-2611-01", "MALE", "DSH", "adult", 10.5, "Brown tabby, ear notch"], ["ACS-2611-02", "FEMALE", "DSH", "adult", 7.9, "Black"],
        ["ACS-2611-03", "UNKNOWN", "DSH", "~8 weeks", 2.1, "Gray"], ["ACS-2611-04", "FEMALE", "DMH", "~2 yrs", 7.5, "Dilute calico"],
        ["ACS-2611-05", "MALE", "DSH", "~4 yrs", 12.2, "White w/ black patches"],
      ],
    },
    {
      key: "whiskers" as const,
      org: { name: "Whisker Haven", type: "RESCUE" as const, color: "#16a34a", contactName: "Morgan Price", contactPhone: "+18605550177", contactEmail: "hello@whiskerhaven.test", address: "88 Mill Ln, Willimantic, CT 06226" },
      cats: [
        ["Noodle", "MALE", "DSH", "7 months", 7.0, "Orange & white"], ["Fig", "FEMALE", "DSH", "~1 yr", 6.6, "Brown tabby"],
        ["Pickles", "MALE", "Maine Coon mix", "~2 yrs", 13.1, "Brown classic tabby"], ["Luna", "FEMALE", "DSH", "~1 yr", 6.9, "Black"],
        ["Waffles", "FEMALE", "DSH", "5 months", 4.8, "Cream"], ["Ziggy", "MALE", "DSH", "~3 yrs", 11.4, "Gray & white"],
      ],
    },
  ];

  // Different progress per org so the dashboard has something to show.
  const progress: Record<string, AnimalStatus[]> = {
    paws: ["READY_FOR_PICKUP", "READY_FOR_PICKUP", "COMPLETED", "IN_PROGRESS", "IN_PROGRESS", "CHECKED_IN", "CHECKED_IN"],
    acs: ["COMPLETED", "IN_PROGRESS", "CHECKED_IN", "REGISTERED", "REGISTERED"],
    whiskers: Array(6).fill("REGISTERED"),
  };

  for (const { key, org: orgData, cats } of orgs) {
    const org = await prisma.organization.create({ data: orgData });
    const du = DEV_USERS[key];
    await prisma.user.create({
      data: {
        name: du.name,
        email: "email" in du ? du.email : null,
        phone: "phone" in du ? du.phone : null,
        role: "ORG",
        organizationId: org.id,
        passwordHash: await hashPassword(du.password),
      },
    });

    for (const [i, [name, sex, breed, ageText, weight, color]] of cats.entries()) {
      const status = progress[key]![i]!;
      const done = ["COMPLETED", "READY_FOR_PICKUP"].includes(status);
      const animal = await prisma.animal.create({
        data: {
          organizationId: org.id, eventId: event.id, name: name as string, species: "CAT", sex: sex as Sex,
          breed: breed as string, ageText: ageText as string, weightLbs: weight as number, color: color as string,
          status, crate: `${orgData.name.slice(0, 1)}${i + 1}`,
          alterStatus: done ? (sex === "FEMALE" ? "SPAYED" : "NEUTERED") : "INTACT",
          earTipped: key === "acs" && done,
          checkedInAt: status === "REGISTERED" ? null : new Date(),
          completedAt: done ? new Date() : null,
          readyAt: status === "READY_FOR_PICKUP" ? new Date() : null,
        },
      });
      await addDefaultCharges(prisma, animal, admin.id);
      if (done) {
        await prisma.charge.create({
          data: { organizationId: org.id, eventId: event.id, animalId: animal.id, kind: "VACCINE", description: "Rabies vaccine", amountCents: 1500, priceRuleCode: "RABIES_VACCINE" },
        });
        await prisma.vaccination.create({
          data: {
            animalId: animal.id, type: "RABIES", source: "ADMINISTERED_HERE", manufacturer: "Boehringer Ingelheim",
            productName: "PUREVAX Feline Rabies 1-yr", lotNumber: "R4471A", serialNumber: "R4471A", lotExpiration: new Date("2027-08-31"),
            dateAdministered: event.date, durationYears: 1, nextDueDate: new Date("2027-11-14"), rabiesTagNumber: `LVH-26-${1000 + i}`,
            route: "SQ", site: "Right hind", veterinarianName: "Dr. A. Kowalski, DVM", vetLicenseNumber: "CT-001234",
          },
        });
      }
    }
  }

  // Group-level discount for animal control
  const acs = await prisma.organization.findFirstOrThrow({ where: { name: "Lebanon Animal Control" } });
  await prisma.charge.create({
    data: { organizationId: acs.id, eventId: event.id, kind: "DISCOUNT", description: "Municipal partner discount", amountCents: -2500 },
  });

  await prisma.drugContainer.create({
    data: {
      drugName: "Ketamine HCl", schedule: "III", concentrationMgPerMl: 100, initialVolumeMl: 10, lotNumber: "KT2209",
      expirationDate: new Date("2027-06-30"), bottleLabel: "K-01", createdById: admin.id,
    },
  });

  console.log("Seeded: 3 organizations, 18 cats, price list, 2 events, 1 ketamine container.");
}

main().finally(() => prisma.$disconnect());
