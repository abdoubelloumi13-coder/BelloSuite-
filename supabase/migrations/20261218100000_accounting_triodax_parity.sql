-- =============================================================================
-- BelloSuite — Comptabilité (parité Triodax) : modèles de saisie, écritures récurrentes, budgets
-- Tables : "EntryTemplate", "EntryTemplateLine", "RecurringEntry", "RecurringEntryRun",
--          "AccountingBudget", "AccountingBudgetLine"
-- =============================================================================
-- ⚠️  NE PAS appliquer automatiquement : à exécuter à la main dans
--     Supabase → SQL Editor (production).
--     Tant que les tables n'existent pas : les pages « Modèles », « Récurrentes » et « Budgets »
--     affichent un bandeau « migration non appliquée » et les API répondent 503 MIGRATION_REQUIRED
--     (balance âgée, FEC et à-nouveaux n'en dépendent pas ; aucune autre page impactée).
-- Correspond aux modèles Prisma de prisma/schema/accounting.prisma
-- (tenantId sans relation Prisma vers Tenant : la clé étrangère est posée ici).
-- Additive et idempotente.
-- =============================================================================

BEGIN;

-- ─── Modèles de saisie ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."EntryTemplate" (
  "id"          TEXT          NOT NULL,
  "tenantId"    TEXT          NOT NULL,
  "name"        TEXT          NOT NULL,
  "category"    TEXT          NOT NULL DEFAULT 'OTHER',
  "journalId"   TEXT          NOT NULL,
  "description" TEXT          NOT NULL,
  "reference"   TEXT,
  "isActive"    BOOLEAN       NOT NULL DEFAULT true,
  "createdAt"   TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EntryTemplate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EntryTemplate_category_check" CHECK ("category" IN ('PURCHASE', 'SALE', 'PAYROLL', 'BANK', 'OTHER')),
  CONSTRAINT "EntryTemplate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EntryTemplate_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES public."AccountingJournal"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "EntryTemplate_tenantId_name_key" ON public."EntryTemplate" ("tenantId", "name");
CREATE INDEX IF NOT EXISTS "EntryTemplate_tenantId_idx" ON public."EntryTemplate" ("tenantId");

CREATE TABLE IF NOT EXISTS public."EntryTemplateLine" (
  "id"         TEXT            NOT NULL,
  "templateId" TEXT            NOT NULL,
  "position"   INTEGER         NOT NULL DEFAULT 0,
  "accountId"  TEXT            NOT NULL,
  "label"      TEXT,
  "side"       TEXT            NOT NULL,
  "amountType" TEXT            NOT NULL DEFAULT 'FIXED',
  "amount"     DECIMAL(65,30),
  "percent"    DECIMAL(65,30),
  CONSTRAINT "EntryTemplateLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EntryTemplateLine_side_check" CHECK ("side" IN ('DEBIT', 'CREDIT')),
  CONSTRAINT "EntryTemplateLine_amountType_check" CHECK ("amountType" IN ('FIXED', 'PERCENT', 'BALANCE', 'INPUT')),
  CONSTRAINT "EntryTemplateLine_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES public."EntryTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "EntryTemplateLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES public."AccountingAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "EntryTemplateLine_templateId_idx" ON public."EntryTemplateLine" ("templateId");

-- ─── Écritures récurrentes ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."RecurringEntry" (
  "id"              TEXT            NOT NULL,
  "tenantId"        TEXT            NOT NULL,
  "templateId"      TEXT            NOT NULL,
  "name"            TEXT            NOT NULL,
  "frequency"       TEXT            NOT NULL,
  "startDate"       TIMESTAMP(3)    NOT NULL,
  "endDate"         TIMESTAMP(3),
  "nextDueDate"     TIMESTAMP(3),
  "baseAmount"      DECIMAL(65,30),
  "isActive"        BOOLEAN         NOT NULL DEFAULT true,
  "lastGeneratedAt" TIMESTAMP(3),
  "createdAt"       TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RecurringEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RecurringEntry_frequency_check" CHECK ("frequency" IN ('MONTHLY', 'QUARTERLY', 'YEARLY')),
  CONSTRAINT "RecurringEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "RecurringEntry_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES public."EntryTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "RecurringEntry_tenantId_isActive_idx" ON public."RecurringEntry" ("tenantId", "isActive");

CREATE TABLE IF NOT EXISTS public."RecurringEntryRun" (
  "id"             TEXT          NOT NULL,
  "tenantId"       TEXT          NOT NULL,
  "recurringId"    TEXT          NOT NULL,
  "dueDate"        TIMESTAMP(3)  NOT NULL,
  "journalEntryId" TEXT,
  "createdAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RecurringEntryRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RecurringEntryRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "RecurringEntryRun_recurringId_fkey" FOREIGN KEY ("recurringId") REFERENCES public."RecurringEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Une échéance n'est générée qu'une fois (génération idempotente, même en concurrence)
CREATE UNIQUE INDEX IF NOT EXISTS "RecurringEntryRun_recurringId_dueDate_key" ON public."RecurringEntryRun" ("recurringId", "dueDate");
CREATE INDEX IF NOT EXISTS "RecurringEntryRun_tenantId_idx" ON public."RecurringEntryRun" ("tenantId");

-- ─── Budgets ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public."AccountingBudget" (
  "id"          TEXT          NOT NULL,
  "tenantId"    TEXT          NOT NULL,
  "periodId"    TEXT          NOT NULL,
  "name"        TEXT          NOT NULL,
  "granularity" TEXT          NOT NULL DEFAULT 'ANNUAL',
  "notes"       TEXT,
  "createdAt"   TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AccountingBudget_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AccountingBudget_granularity_check" CHECK ("granularity" IN ('ANNUAL', 'MONTHLY')),
  CONSTRAINT "AccountingBudget_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES public."Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AccountingBudget_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES public."AccountingPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "AccountingBudget_tenantId_periodId_name_key" ON public."AccountingBudget" ("tenantId", "periodId", "name");
CREATE INDEX IF NOT EXISTS "AccountingBudget_tenantId_idx" ON public."AccountingBudget" ("tenantId");

CREATE TABLE IF NOT EXISTS public."AccountingBudgetLine" (
  "id"            TEXT            NOT NULL,
  "budgetId"      TEXT            NOT NULL,
  "accountPrefix" TEXT            NOT NULL,
  "label"         TEXT,
  "month"         INTEGER         NOT NULL DEFAULT 0,
  "amount"        DECIMAL(65,30)  NOT NULL DEFAULT 0,
  CONSTRAINT "AccountingBudgetLine_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AccountingBudgetLine_month_check" CHECK ("month" BETWEEN 0 AND 12),
  CONSTRAINT "AccountingBudgetLine_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES public."AccountingBudget"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "AccountingBudgetLine_budgetId_accountPrefix_month_key" ON public."AccountingBudgetLine" ("budgetId", "accountPrefix", "month");

-- ─── Sécurité ────────────────────────────────────────────────────────────────
-- Deny by default pour anon/authenticated (Prisma utilise le rôle postgres, non soumis à la RLS)
ALTER TABLE public."EntryTemplate"        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."EntryTemplateLine"    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RecurringEntry"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RecurringEntryRun"    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccountingBudget"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."AccountingBudgetLine" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public."EntryTemplate"        FROM anon, authenticated;
REVOKE ALL ON public."EntryTemplateLine"    FROM anon, authenticated;
REVOKE ALL ON public."RecurringEntry"       FROM anon, authenticated;
REVOKE ALL ON public."RecurringEntryRun"    FROM anon, authenticated;
REVOKE ALL ON public."AccountingBudget"     FROM anon, authenticated;
REVOKE ALL ON public."AccountingBudgetLine" FROM anon, authenticated;

COMMIT;
