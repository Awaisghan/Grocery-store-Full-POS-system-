-- S.A Grocery Store POS: Grocery units, milli-unit decimal quantities,
-- Carton/Bori pack conversions, batch expiry dates, and POS Hold/Park Bills.

PRAGMA foreign_keys=OFF;

-- 1. Extend ProductVariant with grocery unit, quick-tap, and pack conversion fields
ALTER TABLE "ProductVariant" ADD COLUMN "unitType" TEXT NOT NULL DEFAULT 'PCS';
ALTER TABLE "ProductVariant" ADD COLUMN "allowDecimalQty" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProductVariant" ADD COLUMN "isQuickTap" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProductVariant" ADD COLUMN "quickTapOrder" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductVariant" ADD COLUMN "packSizeBase" INTEGER;
ALTER TABLE "ProductVariant" ADD COLUMN "packUnitLabel" TEXT;

CREATE INDEX "ProductVariant_isQuickTap_quickTapOrder_id_idx" ON "ProductVariant"("isQuickTap", "quickTapOrder", "id");

-- 2. Extend StockBatch with expiry date & batch number tracking
ALTER TABLE "StockBatch" ADD COLUMN "expiryDate" DATETIME;
ALTER TABLE "StockBatch" ADD COLUMN "batchNo" TEXT;

CREATE INDEX "StockBatch_expiryDate_remainingQty_idx" ON "StockBatch"("expiryDate", "remainingQty");

-- 3. Rebuild PurchaseInvoiceItem to support qtyScale (1 or 1000), pack conversion, and expiry fields
CREATE TABLE "new_PurchaseInvoiceItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purchaseInvoiceId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "quantity" INTEGER NOT NULL,
    "qtyScale" INTEGER NOT NULL DEFAULT 1,
    "unitCostPaisa" BIGINT NOT NULL,
    "discountPaisa" BIGINT NOT NULL DEFAULT 0,
    "lineTotalPaisa" BIGINT NOT NULL,
    "purchaseMode" TEXT NOT NULL DEFAULT 'UNIT',
    "packCount" INTEGER,
    "packSizeBase" INTEGER,
    "packUnitLabel" TEXT,
    "packCostPaisa" BIGINT,
    "expiryDate" DATETIME,
    "batchNo" TEXT,
    CONSTRAINT "PurchaseInvoiceItem_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "PurchaseInvoice" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PurchaseInvoiceItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseInvoiceItem_amounts_check" CHECK (
        "quantity" > 0
        AND "qtyScale" IN (1, 1000)
        AND "unitCostPaisa" >= 0
        AND "discountPaisa" >= 0
        AND "discountPaisa" <= (("quantity" * "unitCostPaisa" + ("qtyScale" / 2)) / "qtyScale")
        AND "lineTotalPaisa" = (("quantity" * "unitCostPaisa" + ("qtyScale" / 2)) / "qtyScale") - "discountPaisa"
    )
);

INSERT INTO "new_PurchaseInvoiceItem" (
    "id", "purchaseInvoiceId", "variantId", "sortOrder", "quantity", "qtyScale",
    "unitCostPaisa", "discountPaisa", "lineTotalPaisa"
)
SELECT
    "id", "purchaseInvoiceId", "variantId", "sortOrder", "quantity", 1,
    "unitCostPaisa", "discountPaisa", "lineTotalPaisa"
FROM "PurchaseInvoiceItem";

DROP TRIGGER IF EXISTS "PurchaseInvoiceItemBatch_prevent_insert_non_draft";

DROP TABLE "PurchaseInvoiceItem";
ALTER TABLE "new_PurchaseInvoiceItem" RENAME TO "PurchaseInvoiceItem";

CREATE UNIQUE INDEX "PurchaseInvoiceItem_id_purchaseInvoiceId_variantId_key" ON "PurchaseInvoiceItem"("id", "purchaseInvoiceId", "variantId");
CREATE INDEX "PurchaseInvoiceItem_purchaseInvoiceId_sortOrder_id_idx" ON "PurchaseInvoiceItem"("purchaseInvoiceId", "sortOrder", "id");
CREATE INDEX "PurchaseInvoiceItem_variantId_idx" ON "PurchaseInvoiceItem"("variantId");

CREATE TRIGGER "PurchaseInvoiceItem_prevent_insert_non_draft"
BEFORE INSERT ON "PurchaseInvoiceItem"
WHEN (SELECT "status" FROM "PurchaseInvoice" WHERE "id" = NEW."purchaseInvoiceId") != 'DRAFT'
BEGIN
    SELECT RAISE(ABORT, 'Cannot add items to a non-DRAFT purchase invoice');
END;

CREATE TRIGGER "PurchaseInvoiceItem_prevent_update_non_draft"
BEFORE UPDATE ON "PurchaseInvoiceItem"
WHEN (SELECT "status" FROM "PurchaseInvoice" WHERE "id" = OLD."purchaseInvoiceId") != 'DRAFT'
BEGIN
    SELECT RAISE(ABORT, 'Cannot edit items of a non-DRAFT purchase invoice');
END;

CREATE TRIGGER "PurchaseInvoiceItem_prevent_delete_non_draft"
BEFORE DELETE ON "PurchaseInvoiceItem"
WHEN (SELECT "status" FROM "PurchaseInvoice" WHERE "id" = OLD."purchaseInvoiceId") != 'DRAFT'
BEGIN
    SELECT RAISE(ABORT, 'Cannot delete items of a non-DRAFT purchase invoice');
END;

CREATE TRIGGER "PurchaseInvoiceItemBatch_prevent_insert_non_draft"
BEFORE INSERT ON "PurchaseInvoiceItemBatch"
WHEN (
    SELECT "status"
    FROM "PurchaseInvoice" pi
    JOIN "PurchaseInvoiceItem" pii ON pii."purchaseInvoiceId" = pi."id"
    WHERE pii."id" = NEW."purchaseInvoiceItemId"
) != 'DRAFT'
BEGIN
    SELECT RAISE(ABORT, 'Batch allocations can only be created during DRAFT confirmation');
END;

-- 4. Rebuild SaleItem to support unitSnapshot and qtyScale (1 or 1000)
CREATE TABLE "new_SaleItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "saleId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "skuSnapshot" TEXT NOT NULL,
    "productNameSnapshot" TEXT NOT NULL,
    "sizeSnapshot" TEXT NOT NULL,
    "colorSnapshot" TEXT NOT NULL,
    "unitSnapshot" TEXT NOT NULL DEFAULT 'pcs',
    "qtyScale" INTEGER NOT NULL DEFAULT 1,
    "quantity" INTEGER NOT NULL,
    "unitPricePaisa" BIGINT NOT NULL,
    "discountPaisa" BIGINT NOT NULL DEFAULT 0,
    "lineTotalPaisa" BIGINT NOT NULL,
    "allocatedInvoiceDiscountPaisa" BIGINT NOT NULL DEFAULT 0,
    "finalLineNetPaisa" BIGINT NOT NULL,
    "knownCogsPaisa" BIGINT NOT NULL,
    "unknownCostUnits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SaleItem_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleItem_amounts_check" CHECK (
        "quantity" > 0
        AND "qtyScale" IN (1, 1000)
        AND "unitPricePaisa" >= 0
        AND "discountPaisa" >= 0
        AND "discountPaisa" <= (("quantity" * "unitPricePaisa" + ("qtyScale" / 2)) / "qtyScale")
        AND "lineTotalPaisa" = (("quantity" * "unitPricePaisa" + ("qtyScale" / 2)) / "qtyScale") - "discountPaisa"
        AND "allocatedInvoiceDiscountPaisa" >= 0
        AND "allocatedInvoiceDiscountPaisa" <= "lineTotalPaisa"
        AND "finalLineNetPaisa" = "lineTotalPaisa" - "allocatedInvoiceDiscountPaisa"
        AND "knownCogsPaisa" >= 0
        AND "unknownCostUnits" >= 0
    )
);

INSERT INTO "new_SaleItem" (
    "id", "saleId", "variantId", "sortOrder", "skuSnapshot", "productNameSnapshot",
    "sizeSnapshot", "colorSnapshot", "unitSnapshot", "qtyScale", "quantity",
    "unitPricePaisa", "discountPaisa", "lineTotalPaisa",
    "allocatedInvoiceDiscountPaisa", "finalLineNetPaisa", "knownCogsPaisa", "unknownCostUnits"
)
SELECT
    "id", "saleId", "variantId", "sortOrder", "skuSnapshot", "productNameSnapshot",
    "sizeSnapshot", "colorSnapshot", 'pcs', 1, "quantity",
    "unitPricePaisa", "discountPaisa", "lineTotalPaisa",
    "allocatedInvoiceDiscountPaisa", "finalLineNetPaisa", "knownCogsPaisa", "unknownCostUnits"
FROM "SaleItem";

DROP TABLE "SaleItem";
ALTER TABLE "new_SaleItem" RENAME TO "SaleItem";

CREATE INDEX "SaleItem_saleId_sortOrder_id_idx" ON "SaleItem"("saleId", "sortOrder", "id");
CREATE INDEX "SaleItem_variantId_idx" ON "SaleItem"("variantId");
CREATE UNIQUE INDEX "SaleItem_id_variantId_key" ON "SaleItem"("id", "variantId");

CREATE TRIGGER "SaleItem_prevent_update"
BEFORE UPDATE ON "SaleItem"
BEGIN
    SELECT RAISE(ABORT, 'SaleItem records are immutable');
END;

CREATE TRIGGER "SaleItem_prevent_delete"
BEFORE DELETE ON "SaleItem"
BEGIN
    SELECT RAISE(ABORT, 'SaleItem records cannot be deleted');
END;

-- 5. Rebuild SalesExchangeItem to support unitSnapshot and qtyScale (1 or 1000)
CREATE TABLE "new_SalesExchangeItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "salesReturnId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "skuSnapshot" TEXT NOT NULL,
    "productNameSnapshot" TEXT NOT NULL,
    "sizeSnapshot" TEXT NOT NULL,
    "colorSnapshot" TEXT NOT NULL,
    "unitSnapshot" TEXT NOT NULL DEFAULT 'pcs',
    "qtyScale" INTEGER NOT NULL DEFAULT 1,
    "quantity" INTEGER NOT NULL,
    "unitPricePaisa" BIGINT NOT NULL,
    "discountPaisa" BIGINT NOT NULL DEFAULT 0,
    "lineTotalPaisa" BIGINT NOT NULL,
    "knownCogsPaisa" BIGINT NOT NULL,
    "unknownCostUnits" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "SalesExchangeItem_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "SalesReturn" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesExchangeItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesExchangeItem_amounts_check" CHECK (
        "quantity" > 0
        AND "qtyScale" IN (1, 1000)
        AND "unitPricePaisa" >= 0
        AND "discountPaisa" >= 0
        AND "discountPaisa" <= (("quantity" * "unitPricePaisa" + ("qtyScale" / 2)) / "qtyScale")
        AND "lineTotalPaisa" = (("quantity" * "unitPricePaisa" + ("qtyScale" / 2)) / "qtyScale") - "discountPaisa"
        AND "knownCogsPaisa" >= 0
        AND "unknownCostUnits" >= 0
    )
);

INSERT INTO "new_SalesExchangeItem" (
    "id", "salesReturnId", "variantId", "sortOrder", "skuSnapshot", "productNameSnapshot",
    "sizeSnapshot", "colorSnapshot", "unitSnapshot", "qtyScale", "quantity",
    "unitPricePaisa", "discountPaisa", "lineTotalPaisa", "knownCogsPaisa", "unknownCostUnits"
)
SELECT
    "id", "salesReturnId", "variantId", "sortOrder", "skuSnapshot", "productNameSnapshot",
    "sizeSnapshot", "colorSnapshot", 'pcs', 1, "quantity",
    "unitPricePaisa", "discountPaisa", "lineTotalPaisa", "knownCogsPaisa", "unknownCostUnits"
FROM "SalesExchangeItem";

DROP TABLE "SalesExchangeItem";
ALTER TABLE "new_SalesExchangeItem" RENAME TO "SalesExchangeItem";

CREATE INDEX "SalesExchangeItem_salesReturnId_sortOrder_id_idx" ON "SalesExchangeItem"("salesReturnId", "sortOrder", "id");
CREATE INDEX "SalesExchangeItem_variantId_idx" ON "SalesExchangeItem"("variantId");
CREATE UNIQUE INDEX "SalesExchangeItem_id_variantId_key" ON "SalesExchangeItem"("id", "variantId");

CREATE TRIGGER "SalesExchangeItem_prevent_update"
BEFORE UPDATE ON "SalesExchangeItem"
BEGIN
    SELECT RAISE(ABORT, 'SalesExchangeItem records are immutable');
END;

CREATE TRIGGER "SalesExchangeItem_prevent_delete"
BEFORE DELETE ON "SalesExchangeItem"
BEGIN
    SELECT RAISE(ABORT, 'SalesExchangeItem records cannot be deleted');
END;

-- 6. Create HeldSale table for POS Hold / Park Bill
CREATE TABLE "HeldSale" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "holdNo" TEXT NOT NULL,
    "label" TEXT,
    "customerId" TEXT,
    "customerName" TEXT,
    "itemsJson" TEXT NOT NULL,
    "invoiceDiscountPkr" TEXT NOT NULL DEFAULT '',
    "notes" TEXT,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "subtotalPaisa" BIGINT NOT NULL DEFAULT 0,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "HeldSale_holdNo_key" ON "HeldSale"("holdNo");
CREATE INDEX "HeldSale_createdAt_id_idx" ON "HeldSale"("createdAt", "id");

PRAGMA foreign_keys=ON;
