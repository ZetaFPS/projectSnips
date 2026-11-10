-- AlterTable
ALTER TABLE "Animal" ADD COLUMN     "birthDate" DATE,
ADD COLUMN     "cornerstonePatientId" TEXT,
ADD COLUMN     "ctVoucherNumber" TEXT,
ADD COLUMN     "disclosuresAckAt" TIMESTAMP(3),
ADD COLUMN     "disclosuresAckName" TEXT,
ADD COLUMN     "ecollarAckAt" TIMESTAMP(3),
ADD COLUMN     "ecollarAckInitials" TEXT,
ADD COLUMN     "feral" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "markings" TEXT,
ADD COLUMN     "requestedServices" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "requestedVaccines" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "billingEmail" TEXT,
ADD COLUMN     "billingName" TEXT,
ADD COLUMN     "cornerstoneClientId" TEXT;

-- CreateTable
CREATE TABLE "SurgicalReport" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "surgeryDate" DATE,
    "procedure" TEXT,
    "updatedWeightLbs" DECIMAL(6,2),
    "ttdexMl" DECIMAL(8,3),
    "anesthesiaNotes" TEXT,
    "procedureNotes" TEXT,
    "atipamezoleMl" DECIMAL(8,3),
    "nsaidMl" DECIMAL(8,3),
    "otherPostOp" TEXT,
    "vaccinesGiven" TEXT,
    "tattoo" BOOLEAN NOT NULL DEFAULT false,
    "earTip" BOOLEAN NOT NULL DEFAULT false,
    "felvFivTest" TEXT,
    "microchipNumber" TEXT,
    "otherNotes" TEXT,
    "recoveryNotes" TEXT,
    "technicianName" TEXT,
    "veterinarianName" TEXT,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SurgicalReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "SurgicalReport_animalId_key" ON "SurgicalReport"("animalId");

-- AddForeignKey
ALTER TABLE "SurgicalReport" ADD CONSTRAINT "SurgicalReport_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
