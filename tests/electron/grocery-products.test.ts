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
  listGroceryProducts,
  createGroceryProduct,
  updateGroceryProduct,
} = require('../../electron/services/grocery-products.service.cjs');
const { lookupBarcode } = require('../../electron/services/barcodes.service.cjs');

const PROJECT_MIGRATIONS_DIR = path.resolve('prisma/migrations');

describe('electron/services/grocery-products (Phase 3)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await closeDatabase();
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  async function setupDb() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-grocery-products-'));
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

  it('creates a grocery product with multiple same-price company barcodes (e.g. Super, Marie, Prince Biscuits) and resolves all via scanner lookup', async () => {
    const prisma = await setupDb();
    const cats = await listCategories(prisma);
    const snacksCat = cats.find((c: { code: string }) => c.code === 'SNK') ?? cats[0];

    const biscuits = await createGroceryProduct(
      prisma,
      {
        name: 'Biscuits Rs. 50',
        brand: 'Assorted',
        categoryId: snacksCat.id,
        unitType: 'PCS',
        sellingPricePkr: '50',
        packSizeInput: '24',
        packUnitLabel: 'Carton',
        barcodes: [
          { code: '8961003011110', label: 'Super Biscuit' },
          { code: '8961003022229', label: 'Marie Biscuit' },
          { code: '8961003033338', label: 'Prince Biscuit' },
        ],
      },
      { actorId: 'owner_1', actorName: 'owner@sagrocery.pk' },
    );

    expect(biscuits.name).toBe('Biscuits Rs. 50');
    expect(biscuits.unitType).toBe('PCS');
    expect(biscuits.allowDecimalQty).toBe(false);
    expect(biscuits.packSizeBase).toBe(24);
    expect(biscuits.barcodes).toHaveLength(3);
    expect(biscuits.barcodes[0].isPrimary).toBe(true);
    expect(biscuits.barcodes.map((b: { label: string | null }) => b.label)).toEqual([
      'Super Biscuit',
      'Marie Biscuit',
      'Prince Biscuit',
    ]);

    // Scanning ANY of the 3 company barcodes resolves to the same Rs. 50 product
    for (const code of ['8961003011110', '8961003022229', '8961003033338']) {
      const found = await lookupBarcode(prisma, { code });
      expect(found.status).toBe('FOUND_ACTIVE');
      expect(found.variant.id).toBe(biscuits.id);
      expect(found.variant.sellingPricePaisa).toBe('5000');
      expect(found.variant.unitType).toBe('PCS');
    }

    // Searching by barcode label ("Marie") or barcode code finds the product
    const byLabel = await listGroceryProducts(prisma, { search: 'Marie' });
    expect(byLabel.items).toHaveLength(1);
    expect(byLabel.items[0].id).toBe(biscuits.id);

    // Reject duplicate barcode on another product
    await expect(
      createGroceryProduct(prisma, {
        name: 'Another Biscuit',
        categoryId: snacksCat.id,
        unitType: 'PCS',
        sellingPricePkr: '60',
        barcodes: ['8961003011110'],
      }),
    ).rejects.toThrow('already assigned');

    // Add a 4th barcode (Rio Biscuit) and deactivate 1 old barcode on update
    const updated = await updateGroceryProduct(prisma, {
      id: biscuits.id,
      addBarcodes: [{ code: '8961003044447', label: 'Rio Biscuit' }],
      deactivateBarcodeIds: [biscuits.barcodes[2].id],
    });
    expect(updated.barcodes).toHaveLength(3);
    expect(updated.barcodes.some((b: { code: string }) => b.code === '8961003044447')).toBe(true);
    expect(updated.barcodes.some((b: { code: string }) => b.code === '8961003033338')).toBe(false);

    // Removed/deactivated barcode ('8961003033338') can be cleanly re-assigned to a new product
    const princeSeparate = await createGroceryProduct(prisma, {
      name: 'Prince Biscuit Family Pack',
      categoryId: snacksCat.id,
      unitType: 'PCS',
      sellingPricePkr: '100',
      barcodes: ['8961003033338'],
    });
    expect(princeSeparate.barcodes).toHaveLength(1);
    expect(princeSeparate.barcodes[0].code).toBe('8961003033338');
    const lookupReassigned = await lookupBarcode(prisma, { code: '8961003033338' });
    expect(lookupReassigned.status).toBe('FOUND_ACTIVE');
    expect(lookupReassigned.variant.id).toBe(princeSeparate.id);
  });

  it('creates decimal KG loose items with Bori pack size, Quick-Tap flag, and auto internal barcode', async () => {
    const prisma = await setupDb();
    const cats = await listCategories(prisma);
    const sugarCat = cats.find((c: { code: string }) => c.code === 'SUG') ?? cats[0];

    const sugar = await createGroceryProduct(prisma, {
      name: 'Cheeni (Sugar) — Loose',
      brand: 'Loose',
      categoryId: sugarCat.id,
      unitType: 'KG',
      sellingPricePkr: '160',
      packSizeInput: '50',
      packUnitLabel: 'Bori',
      isQuickTap: true,
      generateInternalBarcode: true,
    });

    expect(sugar.unitType).toBe('KG');
    expect(sugar.allowDecimalQty).toBe(true);
    expect(sugar.qtyScale).toBe(1000);
    expect(sugar.packSizeBase).toBe(50000); // 50 kg in grams
    expect(sugar.packSizeDisplay).toBe('50');
    expect(sugar.packUnitLabel).toBe('Bori');
    expect(sugar.isQuickTap).toBe(true);
    expect(sugar.barcodes).toHaveLength(1);
    expect(sugar.barcodes[0].type).toBe('INTERNAL_CODE128');
  });

  it('creates product with instant Opening Stock, Khareed Rate, and Expiry Date in one atomic step', async () => {
    const prisma = await setupDb();
    const cats = await listCategories(prisma);

    const shampoo = await createGroceryProduct(
      prisma,
      {
        name: 'Sunsilk Shampoo 185ml',
        brand: 'Sunsilk',
        categoryId: cats[0].id,
        unitType: 'PCS',
        sellingPricePkr: '380',
        barcodes: ['8961014251234'],
        initialStockInput: '12',
        initialCostPkr: '320',
        initialExpiryDate: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
      },
      { actorId: 'owner_1', actorName: 'owner@sagrocery.pk' },
    );

    const batches = await prisma.stockBatch.findMany({ where: { variantId: shampoo.id } });
    expect(batches).toHaveLength(1);
    expect(batches[0].receivedQty).toBe(12);
    expect(batches[0].remainingQty).toBe(12);
    expect(batches[0].costStatus).toBe('KNOWN');
    expect(batches[0].costPerUnitPaisa).toBe(32000n);
    expect(batches[0].expiryDate).not.toBeNull();
  });
});
