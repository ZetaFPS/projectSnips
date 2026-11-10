import type { Animal, Organization, Vaccination, Event } from "@prisma/client";
import { isoDate, voucher } from "../lib/format.js";

type FullAnimal = Animal & { organization: Organization; event: Event; vaccinations: Vaccination[] };

const sexLabel = (a: Animal) => {
  const base = a.sex === "MALE" ? "Male" : a.sex === "FEMALE" ? "Female" : "Unknown";
  return ["SPAYED", "NEUTERED", "ALREADY_ALTERED"].includes(a.alterStatus) && a.sex !== "UNKNOWN"
    ? `${base} ${a.sex === "MALE" ? "Neutered" : "Spayed"}`
    : base;
};

/**
 * One animal as an ordered list of clearly labeled fields, in roughly the order
 * Cornerstone's client/patient screens ask for them. Drives the copy-field UI,
 * the "copy whole record" text and the CSV/Excel export columns.
 */
export function cornerstoneFields(a: FullAnimal): { key: string; label: string; value: string }[] {
  const rabies = a.vaccinations
    .filter((v) => v.type === "RABIES")
    .sort((x, y) => +y.dateAdministered - +x.dateAdministered)[0];
  const f = (key: string, label: string, value: unknown) => ({
    key,
    label,
    value: value === null || value === undefined ? "" : String(value),
  });
  return [
    f("voucher", "Voucher #", voucher(a.voucherSeq)),
    f("clientName", "Client (Organization)", a.organization.name),
    f("clientContact", "Client Contact", a.organization.contactName),
    f("clientPhone", "Client Phone", a.organization.contactPhone),
    f("clientEmail", "Client Email", a.organization.contactEmail),
    f("clientAddress", "Client Address", a.organization.address),
    f("patientName", "Patient Name", a.name),
    f("species", "Species", a.species[0] + a.species.slice(1).toLowerCase()),
    f("breed", "Breed", a.breed),
    f("sex", "Sex", sexLabel(a)),
    f("age", "Age", a.ageText ?? (a.ageMonths != null ? `${a.ageMonths} months` : "")),
    f("weight", "Weight (lbs)", a.weightLbs?.toString()),
    f("color", "Color / Markings", a.color),
    f("microchip", "Microchip", a.microchip),
    f("alterStatus", "Spay/Neuter Status", a.alterStatus.replace(/_/g, " ").toLowerCase()),
    f("earTip", "Ear Tipped", a.earTipped ? "Yes" : "No"),
    f("visitDate", "Visit Date", isoDate(a.event.date)),
    f("rabiesDate", "Rabies Vaccine Date", isoDate(rabies?.dateAdministered)),
    f("rabiesDuration", "Rabies Duration (yrs)", rabies?.durationYears),
    f("rabiesDue", "Rabies Next Due", isoDate(rabies?.nextDueDate)),
    f("rabiesManufacturer", "Rabies Manufacturer", rabies?.manufacturer),
    f("rabiesLot", "Rabies Lot #", rabies?.lotNumber),
    f("rabiesTag", "Rabies Tag #", rabies?.rabiesTagNumber),
    f("notes", "Intake Notes", a.notes),
  ];
}

export function recordAsText(fields: { label: string; value: string }[]) {
  return fields.map((x) => `${x.label}: ${x.value}`).join("\n");
}
