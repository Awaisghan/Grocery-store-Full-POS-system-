import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { initDatabase, closeDatabase } = require('../../electron/db/client.cjs');
const { seedDefaultSettings } = require('../../electron/db/seed.cjs');
const { listCategories } = require('../../electron/services/catalog.service.cjs');
const { createGroceryProduct, listGroceryProducts } = require('../../electron/services/grocery-products.service.cjs');
const { posLookupBarcode, createSale, listSales } = require('../../electron/services/sales.service.cjs');
const { listInventory, listExpiryAlerts, verifyStockIntegrity } = require('../../electron/services/inventory.service.cjs');
const { getProfitAndLossReport } = require('../../electron/services/reports.service.cjs');
const { getStockReport } = require('../../electron/services/stock-reports.service.cjs');
const { buildReceiptHtml } = require('../../electron/services/receipt.service.cjs');
const { listSettings } = require('../../electron/services/settings.service.cjs');

const PROJECT_MIGRATIONS_DIR = path.resolve('prisma/migrations');
const ACTOR = { actorId: 'owner_load_1', actorName: 'owner@sagrocery.pk' };

describe('Load & Stress Test — 300+ Grocery Products, 600+ Barcodes, 220-Item Unlimited Bill & Full Reports', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await closeDatabase();
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('handles 300+ products, 600+ barcodes, 220-item single bill, receipt, P&L, and stock integrity with zero errors', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-grocery-load-'));
    tempDirs.push(root);
    const { prisma } = await initDatabase({
      dbFile: path.join(root, 'data', 'sa-grocery.db'),
      migrationsDir: PROJECT_MIGRATIONS_DIR,
      backupsDir: path.join(root, 'backups'),
      appVersion: '0.1.0',
    });
    await seedDefaultSettings(prisma);

    const categories = await listCategories(prisma);
    expect(categories.length).toBeGreaterThanOrEqual(5);

    const tSeedStart = performance.now();
    const createdProducts: Array<{
      id: string;
      unitType: string;
      allowDecimalQty: boolean;
      primaryBarcode: string;
    }> = [];

    // 1. Create a multi-barcode same-price product with 30 company barcodes (e.g. Biscuits Rs. 50)
    const thirtyBarcodes = Array.from({ length: 30 }, (_, i) => ({
      code: `89610050${String(1000 + i)}`,
      label: `Biscuit Flavor #${i + 1}`,
    }));
    const multiBarcodeBiscuit = await createGroceryProduct(
      prisma,
      {
        name: 'Biscuits Half Roll Rs. 50',
        brand: 'Assorted',
        categoryId: categories[0].id,
        unitType: 'PCS',
        sellingPricePkr: '50',
        packSizeInput: '24',
        packUnitLabel: 'Carton',
        barcodes: thirtyBarcodes,
        initialStockInput: '500',
        initialCostPkr: '40',
        initialExpiryDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString(),
      },
      ACTOR,
    );
    expect(multiBarcodeBiscuit.barcodes).toHaveLength(30);
    createdProducts.push({
      id: multiBarcodeBiscuit.id,
      unitType: 'PCS',
      allowDecimalQty: false,
      primaryBarcode: thirtyBarcodes[0].code,
    });

    // 2. Create 300 more diverse grocery products (PCS, KG, LITER) with 2 barcodes each = 600+ total barcodes
    const TOTAL_EXTRA_PRODUCTS = 300;
    for (let i = 1; i <= TOTAL_EXTRA_PRODUCTS; i += 1) {
      const cat = categories[i % categories.length];
      const isKg = i % 15 === 0;
      const isLiter = !isKg && i % 20 === 0;
      const unitType = isKg ? 'KG' : isLiter ? 'LITER' : 'PCS';
      const costPkr = String(40 + (i % 120));
      const sellPkr = String(55 + (i % 150));
      const code1 = `8962000${String(i).padStart(6, '0')}`;
      const code2 = `8963000${String(i).padStart(6, '0')}`;
      const expiryIso =
        i <= 5
          ? new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString() // Expired
          : i <= 20
            ? new Date(Date.now() + 12 * 24 * 60 * 60 * 1000).toISOString() // Expiring soon
            : new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();

      const p = await createGroceryProduct(
        prisma,
        {
          name: `Grocery Item ${String(i).padStart(3, '0')} ${unitType}`,
          brand: `Brand ${(i % 12) + 1}`,
          categoryId: cat.id,
          unitType,
          sellingPricePkr: sellPkr,
          isQuickTap: isKg || isLiter,
          barcodes: [
            { code: code1, label: 'Pack A' },
            { code: code2, label: 'Pack B' },
          ],
          initialStockInput: isKg || isLiter ? '25' : '100',
          initialCostPkr: costPkr,
          initialExpiryDate: expiryIso,
        },
        ACTOR,
      );
      createdProducts.push({
        id: p.id,
        unitType,
        allowDecimalQty: p.allowDecimalQty,
        primaryBarcode: code1,
      });
    }
    const seedMs = Math.round(performance.now() - tSeedStart);

    // 3. Benchmark 50 rapid barcode scans (including 30th barcode of the same-price biscuit)
    const tScanStart = performance.now();
    const lastBiscuitScan = await posLookupBarcode(prisma, { code: thirtyBarcodes[29].code });
    expect(lastBiscuitScan.status).toBe('FOUND_ACTIVE');
    expect(lastBiscuitScan.variant.id).toBe(multiBarcodeBiscuit.id);
    expect(lastBiscuitScan.unitCostPaisa).toBe('4000');

    for (let i = 1; i <= 50; i += 1) {
      const scan = await posLookupBarcode(prisma, { code: createdProducts[i].primaryBarcode });
      expect(scan.status).toBe('FOUND_ACTIVE');
      expect(scan.availableQty).toBeGreaterThan(0);
      expect(scan.unitCostPaisa).not.toBeNull();
    }
    const scanMs = Math.round(performance.now() - tScanStart);

    // 4. Execute a giant 220-item single bill (proving unlimited > 200 items works cleanly!)
    const tCheckoutStart = performance.now();
    const bigCartItems = createdProducts.slice(0, 220).map((p, idx) => ({
      variantId: p.id,
      quantity: p.allowDecimalQty ? 750 : (idx % 3) + 1, // 0.75 kg/liter or 1-3 pcs
      discountPkr: idx % 10 === 0 ? '2' : undefined,
    }));

    const { sale } = await createSale(
      prisma,
      {
        items: bigCartItems,
        invoiceDiscountPkr: '50',
        amountReceivedPkr: '500000',
        notes: 'Stress test 220-item supermart bill',
      },
      ACTOR,
    );
    const checkoutMs = Math.round(performance.now() - tCheckoutStart);

    expect(sale.items).toHaveLength(220);
    expect(BigInt(sale.grandTotalPaisa)).toBeGreaterThan(0n);
    expect(BigInt(sale.knownCogsPaisa)).toBeGreaterThan(0n);
    expect(sale.unknownCostUnits).toBe(0);

    // 5. Generate 80mm thermal receipt HTML for the 220-item bill
    const settingsList = await listSettings(prisma);
    const settingsMap = Object.fromEntries(settingsList.map((s: { key: string; value: string }) => [s.key, s.value]));
    const receiptHtml = buildReceiptHtml({
      sale,
      settings: settingsMap,
      paperWidthMm: 80,
      isReprint: false,
    });
    expect(receiptHtml).toContain('S.A Grocery Store');
    expect(receiptHtml).toContain('D.Type GOAL Chowk FSD');
    expect(receiptHtml).toContain('03006583353');
    expect(receiptHtml).toContain('Developed by Awais Ghani');
    expect(receiptHtml).toContain('www.codxpy.com');

    // 6. Query Product Search, Inventory, Expiry Alerts, Sales History, Stock Valuation & P&L under full load
    const tReportsStart = performance.now();
    const [prodPage, invPage, expiryAlerts, salesPage, stockReport, dailyPl, weeklyPl, integrity] =
      await Promise.all([
        listGroceryProducts(prisma, { limit: 50, search: 'Grocery Item 15' }),
        listInventory(prisma, { limit: 50, stockFilter: 'in_stock' }),
        listExpiryAlerts(prisma, { daysAhead: 30 }),
        listSales(prisma, { limit: 25 }),
        getStockReport(prisma, {}),
        getProfitAndLossReport(prisma, { mode: 'TODAY' }),
        getProfitAndLossReport(prisma, { mode: 'THIS_WEEK' }),
        verifyStockIntegrity(prisma),
      ]);
    const reportsMs = Math.round(performance.now() - tReportsStart);

    expect(prodPage.items.length).toBeGreaterThan(0);
    expect(invPage.items.length).toBe(50);
    expect(invPage.items[0].unitCostPaisa).not.toBeNull();
    expect(expiryAlerts.expiredCount).toBe(5);
    expect(expiryAlerts.expiringSoonCount).toBeGreaterThanOrEqual(15);
    expect(salesPage.items).toHaveLength(1);
    expect(stockReport.summary.activeVariantCount).toBe(301);
    expect(dailyPl.netRevenuePaisa).toBe(sale.grandTotalPaisa);
    expect(dailyPl.netKnownCogsPaisa).toBe(sale.knownCogsPaisa);
    expect(weeklyPl.netRevenuePaisa).toBe(sale.grandTotalPaisa);
    expect(integrity.ok).toBe(true);
    expect(integrity.discrepancies).toHaveLength(0);

    console.info(
      `[LOAD TEST PASS] 301 products (630 barcodes) seeded in ${seedMs}ms | 51 barcode scans: ${scanMs}ms | 220-item bill checkout: ${checkoutMs}ms | All 8 reports + integrity check: ${reportsMs}ms`,
    );
  }, 60000);
});
