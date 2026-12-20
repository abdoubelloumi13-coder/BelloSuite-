-- Paie — parité Triodax (18/12/2026) : mouvements de paie (avances, prêts), primes récurrentes, 13e mois,
-- lignes automatiques des bulletins, paramètres RH (congés acquis, langue du bulletin), départements et postes.
-- STRICTEMENT ADDITIF et IDEMPOTENT (CREATE ... IF NOT EXISTS, contraintes ajoutées si absentes) : rejouable.
-- Aucune table existante n'est modifiée (PaySlip, Employee, PaieParameters inchangés).
-- RLS activée sans politique (accès uniquement via le serveur / Prisma), comme les autres tables.

BEGIN;

-- ─── Paramètres RH complémentaires ─────────────────────────────────
CREATE TABLE IF NOT EXISTS "HrPayrollSettings" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "thirteenthEnabled" BOOLEAN NOT NULL DEFAULT false,
  "thirteenthMonth" INTEGER NOT NULL DEFAULT 12,
  "thirteenthRate" DECIMAL(65,30) NOT NULL DEFAULT 100,
  "thirteenthTaxable" BOOLEAN NOT NULL DEFAULT true,
  "thirteenthCnss" BOOLEAN NOT NULL DEFAULT true,
  "leaveDaysPerMonth" DECIMAL(65,30) NOT NULL DEFAULT 1,
  "payslipLanguage" TEXT NOT NULL DEFAULT 'fr',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrPayrollSettings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HrPayrollSettings_tenantId_key" ON "HrPayrollSettings"("tenantId");

-- ─── Avances et prêts ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "PayrollMovement" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "label" TEXT,
  "amount" DECIMAL(65,30) NOT NULL,
  "installments" INTEGER NOT NULL DEFAULT 1,
  "installmentAmount" DECIMAL(65,30),
  "startMonth" INTEGER NOT NULL,
  "startYear" INTEGER NOT NULL,
  "grantedAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PayrollMovement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PayrollMovement_tenantId_employeeId_idx" ON "PayrollMovement"("tenantId", "employeeId");
CREATE INDEX IF NOT EXISTS "PayrollMovement_tenantId_status_idx" ON "PayrollMovement"("tenantId", "status");

-- ─── Primes récurrentes par salarié ────────────────────────────────
CREATE TABLE IF NOT EXISTS "EmployeeBonus" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "amount" DECIMAL(65,30) NOT NULL,
  "taxable" BOOLEAN NOT NULL DEFAULT true,
  "cnss" BOOLEAN NOT NULL DEFAULT true,
  "frequency" TEXT NOT NULL DEFAULT 'MONTHLY',
  "month" INTEGER,
  "startDate" TIMESTAMP(3),
  "endDate" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeBonus_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "EmployeeBonus_tenantId_employeeId_idx" ON "EmployeeBonus"("tenantId", "employeeId");

-- ─── Lignes automatiques des bulletins ─────────────────────────────
CREATE TABLE IF NOT EXISTS "PaySlipLine" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "payslipId" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "mois" INTEGER NOT NULL,
  "annee" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "amount" DECIMAL(65,30) NOT NULL,
  "taxable" BOOLEAN NOT NULL DEFAULT true,
  "cnss" BOOLEAN NOT NULL DEFAULT true,
  "exceptional" BOOLEAN NOT NULL DEFAULT false,
  "movementId" TEXT,
  "bonusId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaySlipLine_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaySlipLine_tenantId_payslipId_idx" ON "PaySlipLine"("tenantId", "payslipId");
CREATE INDEX IF NOT EXISTS "PaySlipLine_tenantId_movementId_idx" ON "PaySlipLine"("tenantId", "movementId");
CREATE INDEX IF NOT EXISTS "PaySlipLine_tenantId_annee_mois_idx" ON "PaySlipLine"("tenantId", "annee", "mois");

-- ─── Départements et postes ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "HrDepartment" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrDepartment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HrDepartment_tenantId_name_key" ON "HrDepartment"("tenantId", "name");

CREATE TABLE IF NOT EXISTS "HrPosition" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "departmentId" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HrPosition_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "HrPosition_tenantId_name_key" ON "HrPosition"("tenantId", "name");

-- ─── Clés étrangères (ajoutées seulement si absentes) ──────────────
DO $$
DECLARE
  fk RECORD;
BEGIN
  FOR fk IN SELECT * FROM (VALUES
    ('HrPayrollSettings', 'HrPayrollSettings_tenantId_fkey', 'tenantId', 'Tenant', 'CASCADE'),
    ('PayrollMovement',   'PayrollMovement_tenantId_fkey',   'tenantId', 'Tenant', 'CASCADE'),
    ('PayrollMovement',   'PayrollMovement_employeeId_fkey', 'employeeId', 'Employee', 'CASCADE'),
    ('EmployeeBonus',     'EmployeeBonus_tenantId_fkey',     'tenantId', 'Tenant', 'CASCADE'),
    ('EmployeeBonus',     'EmployeeBonus_employeeId_fkey',   'employeeId', 'Employee', 'CASCADE'),
    ('PaySlipLine',       'PaySlipLine_tenantId_fkey',       'tenantId', 'Tenant', 'CASCADE'),
    ('PaySlipLine',       'PaySlipLine_payslipId_fkey',      'payslipId', 'PaySlip', 'CASCADE'),
    ('PaySlipLine',       'PaySlipLine_employeeId_fkey',     'employeeId', 'Employee', 'CASCADE'),
    ('PaySlipLine',       'PaySlipLine_movementId_fkey',     'movementId', 'PayrollMovement', 'SET NULL'),
    ('HrDepartment',      'HrDepartment_tenantId_fkey',      'tenantId', 'Tenant', 'CASCADE'),
    ('HrPosition',        'HrPosition_tenantId_fkey',        'tenantId', 'Tenant', 'CASCADE'),
    ('HrPosition',        'HrPosition_departmentId_fkey',    'departmentId', 'HrDepartment', 'SET NULL')
  ) AS t(tbl, name, col, ref, on_delete)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = fk.name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %I("id") ON DELETE %s ON UPDATE CASCADE',
        fk.tbl, fk.name, fk.col, fk.ref, fk.on_delete);
    END IF;
  END LOOP;
END $$;

-- ─── Contrôles de valeurs (ajoutés seulement si absents) ───────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PayrollMovement_type_check') THEN
    ALTER TABLE "PayrollMovement" ADD CONSTRAINT "PayrollMovement_type_check" CHECK ("type" IN ('ADVANCE', 'LOAN'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EmployeeBonus_frequency_check') THEN
    ALTER TABLE "EmployeeBonus" ADD CONSTRAINT "EmployeeBonus_frequency_check" CHECK ("frequency" IN ('MONTHLY', 'ANNUAL'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaySlipLine_kind_check') THEN
    ALTER TABLE "PaySlipLine" ADD CONSTRAINT "PaySlipLine_kind_check" CHECK ("kind" IN ('BONUS', 'THIRTEENTH', 'ADVANCE', 'LOAN'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'HrPayrollSettings_language_check') THEN
    ALTER TABLE "HrPayrollSettings" ADD CONSTRAINT "HrPayrollSettings_language_check" CHECK ("payslipLanguage" IN ('fr', 'ar'));
  END IF;
END $$;

-- ─── Départements / postes : reprise des libellés déjà saisis sur les fiches salariés ─
INSERT INTO "HrDepartment" ("id", "tenantId", "name", "updatedAt")
SELECT gen_random_uuid()::text, e."tenantId", btrim(e."departement"), CURRENT_TIMESTAMP
FROM "Employee" e
WHERE e."departement" IS NOT NULL AND btrim(e."departement") <> ''
GROUP BY e."tenantId", btrim(e."departement")
ON CONFLICT ("tenantId", "name") DO NOTHING;

INSERT INTO "HrPosition" ("id", "tenantId", "name", "updatedAt")
SELECT gen_random_uuid()::text, e."tenantId", btrim(e."poste"), CURRENT_TIMESTAMP
FROM "Employee" e
WHERE e."poste" IS NOT NULL AND btrim(e."poste") <> ''
GROUP BY e."tenantId", btrim(e."poste")
ON CONFLICT ("tenantId", "name") DO NOTHING;

-- ─── RLS (refus par défaut ; accès serveur via le rôle propriétaire) ─
ALTER TABLE "HrPayrollSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayrollMovement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EmployeeBonus" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaySlipLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "HrDepartment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "HrPosition" ENABLE ROW LEVEL SECURITY;

COMMIT;
