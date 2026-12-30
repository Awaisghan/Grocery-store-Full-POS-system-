import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { initDatabase, closeDatabase } = require('../../electron/db/client.cjs');
const { seedDefaultSettings } = require('../../electron/db/seed.cjs');
const { listCategories } = require('../../electron/services/catalog.service.cjs');
const {
  createGroceryProduct,
  getGroceryProductHistory,
  updateGroceryProduct,
} = require('../../electron/services/grocery-products.service.cjs');
const { createSupplier } = require('../../electron/services/suppliers.service.cjs');
const {
  createPurchaseDraft,
  confirmPurchaseInvoice,
  listPurchaseInvoices,
} = require('../../electron/services/purchases.service.cjs');
const { listExpiryAlerts, receiveStock } = require('../../electron/services/inventory.service.cjs');
const { createSale } = require('../../electron/services/sales.service.cjs');

const PROJECT_MIGRATIONS_DIR = path.resolve('prisma/migrations');
const ACTOR = { actorId: 'owner_1', actorName: 'owner@sagrocery.pk' };

describe('Phase 4 — Carton/Bori Purchase Conversion, Decimal KG FIFO & Expiry Alerts', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await closeDatabase();
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  async function setupDb() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-grocery-phase4-'));
    tempDirs.push(root);
    const { prisma } = await initDatabase({
      dbFile: path.join(root, 'data', 'sa-grocery.db'),
      migrationsDir: PROJECT_MIGRATIONS_DIR,
      backupsDir: path.join(root, 'backups'),
      appVersion: '0.1.0',
    });
    await seedDefaultSettings(prisma);
    return prisma;
  }

  it('converts Carton & Bori purchases into pcs/kg FIFO batches, tracks expiry alerts, and sells decimal KG cleanly', async () => {
    const prisma = await setupDb();
    const cats = await listCategories(prisma);
    const snacksCat = cats.find((c: { code: string }) => c.code === 'SNK') ?? cats[0];
    const sugarCat = cats.find((c: { code: string }) => c.code === 'SUG') ?? cats[0];

    const biscuits = await createGroceryProduct(
      prisma,
      {
        name: 'Biscuits Half Roll',
        categoryId: snacksCat.id,
        unitType: 'PCS',
        sellingPricePkr: '120',
        packSizeInput: '24',
        packUnitLabel: 'Carton',
      },
      ACTOR,
    );

    const sugar = await createGroceryProduct(
      prisma,
      {
        name: 'Cheeni (Sugar)',
        categoryId: sugarCat.id,
        unitType: 'KG',
        sellingPricePkr: '160',
        packSizeInput: '50',
        packUnitLabel: 'Bori',
      },
      ACTOR,
    );

    const supplier = await createSupplier(prisma, { name: 'Faisalabad Wholesale Traders' }, ACTOR);

    const soonExpiry = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const expiredDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
    const safeExpiry = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Draft & confirm Carton (5 x 24 pcs @ Rs 2,400/carton = 120 pcs @ Rs 100)
    //    and Bori (2 x 50 kg @ Rs 7,500/bori = 100 kg @ Rs 150/kg)
    const draft = await createPurchaseDraft(
      prisma,
      {
        supplierId: supplier.id,
        supplierInvoiceNo: 'FSD-001',
        items: [
          {
            variantId: biscuits.id,
            purchaseMode: 'PACK',
            packCount: 5,
            packSizeBase: 24,
            packUnitLabel: 'Carton',
            packCostPkr: '2400',
            expiryDate: soonExpiry,
            batchNo: 'BISC-EXP-10D',
          },
          {
            variantId: sugar.id,
            purchaseMode: 'PACK',
            packCount: 2,
            packSizeBase: 50000, // 50 kg in grams
            packUnitLabel: 'Bori',
            packCostPkr: '7500',
            expiryDate: safeExpiry,
            batchNo: 'SUG-SAFE-120D',
          },
        ],
      },
      ACTOR,
    );

    const confirmed = await confirmPurchaseInvoice(prisma, { id: draft.id }, ACTOR);
    expect(confirmed.status).toBe('CONFIRMED');
    // 12,000 + 15,000 = 27,000 PKR (2,700,000 paisa)
    expect(confirmed.grandTotalPaisa).toBe('2700000');
    expect(confirmed.items[0].quantity).toBe(120);
    expect(confirmed.items[0].unitCostPaisa).toBe('10000'); // Rs 100/pc
    expect(confirmed.items[1].quantity).toBe(100000); // 100 kg
    expect(confirmed.items[1].unitCostPaisa).toBe('15000'); // Rs 150/kg

    // 2. Receive 1 expired batch manually to test EXPIRED alert
    await receiveStock(
      prisma,
      {
        variantId: biscuits.id,
        quantity: 10,
        costPerUnitPkr: '95',
        expiryDate: expiredDate,
        batchNo: 'BISC-OLD-EXPIRED',
      },
      ACTOR,
    );

    // 3. Check Expiry Alerts classification
    const alerts = await listExpiryAlerts(prisma, { status: 'ALL', warningDays: 30 });
    expect(alerts.expiredCount).toBe(1);
    expect(alerts.expiringSoonCount).toBe(1);
    expect(alerts.totalTrackedCount).toBe(3);
    expect(alerts.expiredValuePaisa).toBe('95000'); // 10 * Rs 95 = Rs 950
    expect(alerts.expiringSoonValuePaisa).toBe('1200000'); // 120 * Rs 100 = Rs 12,000

    // 4. Sell 1.25 kg (1250g) of Sugar @ Rs 160/kg -> Rs 200.00 exact, COGS = 1.25 * Rs 150 = Rs 187.50 (18750 paisa)
    const saleRes = await createSale(
      prisma,
      {
        amountReceivedPkr: '200',
        items: [{ variantId: sugar.id, quantity: 1250 }],
      },
      ACTOR,
    );
    expect(saleRes.sale.grandTotalPaisa).toBe('20000');
    expect(saleRes.sale.knownCogsPaisa).toBe('18750');
    expect(saleRes.sale.items[0].quantityDisplay).toBe('1.25 kg');
  });

  it('supports empty/populated product sale & purchase history, negative stock POS sales, auto-offset on purchase, and product-name bill search', async () => {
    const prisma = await setupDb();
    const cats = await listCategories(prisma);
    const snacksCat = cats.find((c: { code: string }) => c.code === 'SNK') ?? cats[0];

    const cola = await createGroceryProduct(
      prisma,
      {
        name: 'Pepsi 1.5L',
        categoryId: snacksCat.id,
        unitType: 'PCS',
        sellingPricePkr: '220',
        initialCostPkr: '190',
        initialStockInput: '0',
      },
      ACTOR,
    );

    // 1. Empty history must succeed cleanly without error
    const emptyHist = await getGroceryProductHistory(prisma, { id: cola.id });
    expect(emptyHist.product.availableQty).toBe(0);
    expect(emptyHist.purchases).toHaveLength(0);
    expect(emptyHist.sales).toHaveLength(0);

    // 2. Negative stock sale on POS (sell 2 pcs at 0 stock -> stock becomes -2)
    await createSale(
      prisma,
      {
        allowNegativeStock: true,
        amountReceivedPkr: '440',
        items: [{ variantId: cola.id, quantity: 2 }],
      },
      ACTOR,
    );
    const afterSaleHist = await getGroceryProductHistory(prisma, { id: cola.id });
    expect(afterSaleHist.product.availableQty).toBe(-2);
    expect(afterSaleHist.product.availableQtyDisplay).toBe('-2 pcs');
    expect(afterSaleHist.sales).toHaveLength(1);
    expect(afterSaleHist.totalSoldQty).toBe(2);

    // 3. Editing name of a negative-stock product keeps -2 intact without validation error
    const renamed = await updateGroceryProduct(
      prisma,
      { id: cola.id, name: 'Pepsi 1.5L Chilled', stockInput: '-2' },
      ACTOR,
    );
    expect(renamed.name).toBe('Pepsi 1.5L Chilled');
    expect(renamed.availableQty).toBe(-2);

    // 4. Next purchase of 10 pcs automatically offsets -2 -> net stock = 8 pcs
    const supplier = await createSupplier(prisma, { name: 'Pepsi Agency' }, ACTOR);
    const draft = await createPurchaseDraft(
      prisma,
      {
        supplierId: supplier.id,
        items: [{ variantId: cola.id, quantity: 10, unitCostPkr: '190' }],
      },
      ACTOR,
    );
    await confirmPurchaseInvoice(prisma, { id: draft.id }, ACTOR);

    const afterPurchaseHist = await getGroceryProductHistory(prisma, { id: cola.id });
    expect(afterPurchaseHist.product.availableQty).toBe(8);
    expect(afterPurchaseHist.purchases).toHaveLength(1);
    expect(afterPurchaseHist.sales).toHaveLength(1);
    expect(afterPurchaseHist.totalPurchasedQty).toBe(10);

    // 5. Purchase bill search by product name finds the bill
    const foundBills = await listPurchaseInvoices(prisma, { search: 'Chilled' });
    expect(foundBills.items).toHaveLength(1);
    expect(foundBills.items[0].supplierName).toBe('Pepsi Agency');
  });
});
