import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { initDatabase, closeDatabase } = require('../../electron/db/client.cjs');
const { seedDefaultSettings } = require('../../electron/db/seed.cjs');
const {
  parkHeldSale,
  listHeldSales,
  deleteHeldSale,
} = require('../../electron/services/held-sales.service.cjs');

const PROJECT_MIGRATIONS_DIR = path.resolve('prisma/migrations');
const ACTOR = { actorId: 'owner_1', actorName: 'owner@sagrocery.pk' };

describe('Phase 5 — POS Hold / Park Bill persistence', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await closeDatabase();
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  async function setupDb() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-grocery-held-'));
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

  it('parks, lists, resumes/deletes held bills with sequential HOLD numbers and rejects empty carts', async () => {
    const prisma = await setupDb();

    await expect(parkHeldSale(prisma, { items: [] }, ACTOR)).rejects.toThrow();

    const first = await parkHeldSale(
      prisma,
      {
        customerName: 'Usman Bhai',
        subtotalPaisa: '20000',
        items: [
          {
            variantId: 'var_sugar',
            designName: 'Cheeni (Sugar)',
            quantity: 1250,
            qtyScale: 1000,
            unitType: 'KG',
          },
        ],
      },
      ACTOR,
    );

    const second = await parkHeldSale(
      prisma,
      {
        subtotalPaisa: '15000',
        items: [{ variantId: 'var_bisc', designName: 'Biscuits Rs. 50', quantity: 3 }],
      },
      ACTOR,
    );

    expect(first.holdNo).toBe('HOLD-0001');
    expect(second.holdNo).toBe('HOLD-0002');
    expect(first.subtotalDisplay).toContain('200');
    expect(first.items).toHaveLength(1);

    const list = await listHeldSales(prisma);
    expect(list).toHaveLength(2);

    const del = await deleteHeldSale(prisma, { id: first.id });
    expect(del.deleted).toBe(true);

    const after = await listHeldSales(prisma);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(second.id);
  });
});
