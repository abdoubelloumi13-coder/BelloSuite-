-- Commercial : parité Triodax (18/12/2026)
--   1. Devis fournisseur / demande de prix (DF)        → SupplierQuote, SupplierQuoteItem
--   2. Bon de sortie de stock sans facture (BS)        → StockExit, StockExitItem
--   3. Listes de prix et groupes de clients            → PriceList, PriceListItem, ClientGroup, ClientGroupMember
-- Les statuts de suivi (devis expiré, facture payée partiellement / échue) sont calculés : aucun
-- changement de l'enum InvoiceStatus. Les paramètres de documents (format de numérotation, modèle,
-- cachet, montant en lettres, langue) sont stockés dans Tenant.settings.documents (JSON existant).
--
-- STRICTEMENT ADDITIF et IDEMPOTENT : nouvelles tables uniquement (CREATE … IF NOT EXISTS,
-- contraintes ajoutées seulement si absentes). Aucune table existante n'est modifiée.
-- Rejouable sans effet de bord.

BEGIN;

-- ─── 1. Devis fournisseur ────────────────────────────────────
CREATE TABLE IF NOT EXISTS "SupplierQuote" (
  "id"               TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "tenantId"         TEXT NOT NULL,
  "number"           TEXT NOT NULL,
  "supplierId"       TEXT,
  "status"           TEXT NOT NULL DEFAULT 'DRAFT',
  "date"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "validUntil"       TIMESTAMP(3),
  "supplierRef"      TEXT,
  "notes"            TEXT,
  "subtotal"         DECIMAL(65,30) NOT NULL DEFAULT 0,
  "taxAmount"        DECIMAL(65,30) NOT NULL DEFAULT 0,
  "total"            DECIMAL(65,30) NOT NULL DEFAULT 0,
  "convertedOrderId" TEXT,
  "convertedAt"      TIMESTAMP(3),
  "createdById"      TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "SupplierQuote_tenantId_number_key" ON "SupplierQuote" ("tenantId", "number");
CREATE INDEX IF NOT EXISTS "SupplierQuote_tenantId_status_idx" ON "SupplierQuote" ("tenantId", "status");

CREATE TABLE IF NOT EXISTS "SupplierQuoteItem" (
  "id"          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "quoteId"     TEXT NOT NULL,
  "productId"   TEXT,
  "description" TEXT NOT NULL,
  "quantity"    DECIMAL(65,30) NOT NULL,
  "unitPrice"   DECIMAL(65,30) NOT NULL,
  "vatRate"     DECIMAL(65,30) NOT NULL DEFAULT 19,
  "total"       DECIMAL(65,30) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS "SupplierQuoteItem_quoteId_idx" ON "SupplierQuoteItem" ("quoteId");

-- ─── 2. Bon de sortie ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "StockExit" (
  "id"           TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "tenantId"     TEXT NOT NULL,
  "number"       TEXT NOT NULL,
  "warehouseId"  TEXT,
  "reason"       TEXT NOT NULL,
  "reasonDetail" TEXT,
  "beneficiary"  TEXT,
  "status"       TEXT NOT NULL DEFAULT 'VALIDATED',
  "date"         TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notes"        TEXT,
  "totalCost"    DECIMAL(65,30) NOT NULL DEFAULT 0,
  "createdById"  TEXT,
  "cancelledAt"  TIMESTAMP(3),
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "StockExit_tenantId_number_key" ON "StockExit" ("tenantId", "number");
CREATE INDEX IF NOT EXISTS "StockExit_tenantId_date_idx" ON "StockExit" ("tenantId", "date");

CREATE TABLE IF NOT EXISTS "StockExitItem" (
  "id"          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "exitId"      TEXT NOT NULL,
  "productId"   TEXT NOT NULL,
  "description" TEXT,
  "quantity"    DECIMAL(65,30) NOT NULL,
  "unitCost"    DECIMAL(65,30) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS "StockExitItem_exitId_idx" ON "StockExitItem" ("exitId");

-- ─── 3. Listes de prix et groupes de clients ─────────────────
CREATE TABLE IF NOT EXISTS "PriceList" (
  "id"              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "tenantId"        TEXT NOT NULL,
  "name"            TEXT NOT NULL,
  "description"     TEXT,
  "defaultDiscount" DECIMAL(65,30) NOT NULL DEFAULT 0,
  "isActive"        BOOLEAN NOT NULL DEFAULT true,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "PriceList_tenantId_name_key" ON "PriceList" ("tenantId", "name");

CREATE TABLE IF NOT EXISTS "PriceListItem" (
  "id"          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "priceListId" TEXT NOT NULL,
  "productId"   TEXT NOT NULL,
  "price"       DECIMAL(65,30),
  "discount"    DECIMAL(65,30)
);
CREATE UNIQUE INDEX IF NOT EXISTS "PriceListItem_priceListId_productId_key" ON "PriceListItem" ("priceListId", "productId");

CREATE TABLE IF NOT EXISTS "ClientGroup" (
  "id"          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "tenantId"    TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "description" TEXT,
  "priceListId" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "ClientGroup_tenantId_name_key" ON "ClientGroup" ("tenantId", "name");

CREATE TABLE IF NOT EXISTS "ClientGroupMember" (
  "id"        TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "tenantId"  TEXT NOT NULL,
  "clientId"  TEXT NOT NULL,
  "groupId"   TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "ClientGroupMember_tenantId_clientId_key" ON "ClientGroupMember" ("tenantId", "clientId");
CREATE INDEX IF NOT EXISTS "ClientGroupMember_groupId_idx" ON "ClientGroupMember" ("groupId");

-- ─── Clés étrangères (ajoutées seulement si absentes ; une donnée orpheline n'empêche pas la migration) ──
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='SupplierQuote_supplierId_fkey') THEN BEGIN ALTER TABLE "SupplierQuote" ADD CONSTRAINT "SupplierQuote_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN others THEN RAISE NOTICE 'skip SupplierQuote_supplierId_fkey: %', SQLERRM; END; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='SupplierQuoteItem_quoteId_fkey') THEN BEGIN ALTER TABLE "SupplierQuoteItem" ADD CONSTRAINT "SupplierQuoteItem_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "SupplierQuote"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN others THEN RAISE NOTICE 'skip SupplierQuoteItem_quoteId_fkey: %', SQLERRM; END; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='StockExitItem_exitId_fkey') THEN BEGIN ALTER TABLE "StockExitItem" ADD CONSTRAINT "StockExitItem_exitId_fkey" FOREIGN KEY ("exitId") REFERENCES "StockExit"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN others THEN RAISE NOTICE 'skip StockExitItem_exitId_fkey: %', SQLERRM; END; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='PriceListItem_priceListId_fkey') THEN BEGIN ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN others THEN RAISE NOTICE 'skip PriceListItem_priceListId_fkey: %', SQLERRM; END; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ClientGroup_priceListId_fkey') THEN BEGIN ALTER TABLE "ClientGroup" ADD CONSTRAINT "ClientGroup_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN others THEN RAISE NOTICE 'skip ClientGroup_priceListId_fkey: %', SQLERRM; END; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ClientGroupMember_groupId_fkey') THEN BEGIN ALTER TABLE "ClientGroupMember" ADD CONSTRAINT "ClientGroupMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "ClientGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN others THEN RAISE NOTICE 'skip ClientGroupMember_groupId_fkey: %', SQLERRM; END; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ClientGroupMember_clientId_fkey') THEN BEGIN ALTER TABLE "ClientGroupMember" ADD CONSTRAINT "ClientGroupMember_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN others THEN RAISE NOTICE 'skip ClientGroupMember_clientId_fkey: %', SQLERRM; END; END IF; END $$;

-- ─── RLS (comme les autres tables : accès uniquement via le serveur / Prisma) ──
ALTER TABLE "SupplierQuote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SupplierQuoteItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockExit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StockExitItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PriceList" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PriceListItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientGroup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientGroupMember" ENABLE ROW LEVEL SECURITY;

COMMIT;
