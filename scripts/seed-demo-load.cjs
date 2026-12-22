const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Re-launch under Electron's Node ABI so better-sqlite3 loads cleanly
if (process.env.ELECTRON_RUN_AS_NODE !== '1') {
  const electronBin = require('electron');
  const res = spawnSync(electronBin, [__filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  process.exit(res.status ?? 1);
}

const { initDatabase, closeDatabase } = require('../electron/db/client.cjs');
const { seedDefaultSettings } = require('../electron/db/seed.cjs');
const { listCategories } = require('../electron/services/catalog.service.cjs');
const { createGroceryProduct } = require('../electron/services/grocery-products.service.cjs');

function getDefaultUserDataDir() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'sa-grocery-pos');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'sa-grocery-pos');
  }
  return path.join(os.homedir(), '.config', 'sa-grocery-pos');
}

const REAL_ITEMS = [
  { name: 'Dalda Cooking Oil 1L Pouch', brand: 'Dalda', unitType: 'PCS', cost: '510', sell: '560', pack: '12', packLabel: 'Carton' },
  { name: 'Tapal Danedar Tea 450g', brand: 'Tapal', unitType: 'PCS', cost: '720', sell: '790', pack: '12', packLabel: 'Carton' },
  { name: 'Lipton Yellow Label 190g', brand: 'Lipton', unitType: 'PCS', cost: '360', sell: '410', pack: '24', packLabel: 'Carton' },
  { name: 'Nestle Milk Pak 1 Liter', brand: 'Nestle', unitType: 'PCS', cost: '275', sell: '310', pack: '12', packLabel: 'Carton' },
  { name: 'Olpers Milk 250ml', brand: 'Olpers', unitType: 'PCS', cost: '78', sell: '90', pack: '27', packLabel: 'Carton' },
  { name: 'Shan Biryani Masala 60g', brand: 'Shan', unitType: 'PCS', cost: '115', sell: '140', pack: '24', packLabel: 'Box' },
  { name: 'National Haldi Powder 100g', brand: 'National', unitType: 'PCS', cost: '145', sell: '175', pack: '12', packLabel: 'Box' },
  { name: 'Surf Excel Washing Powder 1kg', brand: 'Surf Excel', unitType: 'PCS', cost: '520', sell: '580', pack: '12', packLabel: 'Carton' },
  { name: 'Lux Bath Soap 115g', brand: 'Lux', unitType: 'PCS', cost: '118', sell: '140', pack: '48', packLabel: 'Carton' },
  { name: 'Pepsi 1.5 Liter Bottle', brand: 'Pepsi', unitType: 'PCS', cost: '175', sell: '210', pack: '6', packLabel: 'Pack' },
  { name: 'Loose White Sugar (Cheeni)', brand: 'Local', unitType: 'KG', cost: '145', sell: '165', pack: '50', packLabel: 'Bori', quickTap: true },
  { name: 'Super Kernel Basmati Rice', brand: 'Guard', unitType: 'KG', cost: '295', sell: '340', pack: '50', packLabel: 'Bori', quickTap: true },
  { name: 'Chakki Fresh Atta (Flour)', brand: 'Local', unitType: 'KG', cost: '118', sell: '135', pack: '20', packLabel: 'Thaila', quickTap: true },
  { name: 'Daal Chana Grade A', brand: 'Local', unitType: 'KG', cost: '260', sell: '310', pack: '50', packLabel: 'Bori', quickTap: true },
  { name: 'Fresh Loose Cooking Oil', brand: 'Local', unitType: 'LITER', cost: '460', sell: '520', pack: '16', packLabel: 'Tin', quickTap: true },
];

async function main() {
  const userDataDir = getDefaultUserDataDir();
  const dbFile = path.join(userDataDir, 'data', 'sa-grocery.db');
  const backupsDir = path.join(userDataDir, 'backups');
  const migrationsDir = path.resolve(__dirname, '..', 'prisma', 'migrations');

  console.log(`Target Live DB: ${dbFile}`);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.mkdirSync(backupsDir, { recursive: true });

  // Safety backup before seeding
  if (fs.existsSync(dbFile)) {
    const backupFile = path.join(backupsDir, `pre-load-seed-${Date.now()}.db`);
    fs.copyFileSync(dbFile, backupFile);
    console.log(`Safety backup saved: ${backupFile}`);
  }

  const { prisma } = await initDatabase({
    dbFile,
    migrationsDir,
    backupsDir,
    appVersion: '0.1.0',
  });
  await seedDefaultSettings(prisma);

  const owner = await prisma.ownerAccount.findFirst({ select: { id: true, email: true } });
  const actor = owner
    ? { actorId: owner.id, actorName: owner.email }
    : { actorId: 'seed_owner', actorName: 'owner@sagrocery.pk' };

  const categories = await listCategories(prisma);
  let added = 0;
  let skipped = 0;

  // 1. Add a 20-barcode same-price Biscuits product
  try {
    const biscuitCodes = Array.from({ length: 20 }, (_, i) => ({
      code: `89699050${String(1000 + i)}`,
      label: `Biscuit Pack #${i + 1}`,
    }));
    await createGroceryProduct(
      prisma,
      {
        name: 'Demo Biscuits Half Roll Rs. 50',
        brand: 'Assorted',
        categoryId: categories[0].id,
        unitType: 'PCS',
        sellingPricePkr: '50',
        packSizeInput: '24',
        packUnitLabel: 'Carton',
        barcodes: biscuitCodes,
        initialStockInput: '240',
        initialCostPkr: '40',
        initialExpiryDate: new Date(Date.now() + 18 * 24 * 60 * 60 * 1000).toISOString(),
      },
      actor,
    );
    added += 1;
  } catch {
    skipped += 1;
  }

  // 2. Add 300 grocery products (realistic items + numbered supermarket catalog)
  for (let i = 1; i <= 300; i += 1) {
    const tpl = REAL_ITEMS[(i - 1) % REAL_ITEMS.length];
    const batchNum = Math.ceil(i / REAL_ITEMS.length);
    const name = batchNum === 1 ? tpl.name : `${tpl.name} #${batchNum}`;
    const cat = categories[i % categories.length];
    const barcode = `8969900${String(i).padStart(6, '0')}`;
    const expiryIso =
      i <= 4
        ? new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString() // Expired alert demo
        : i <= 14
          ? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString() // Expiring soon alert demo
          : new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();

    try {
      await createGroceryProduct(
        prisma,
        {
          name,
          brand: tpl.brand,
          categoryId: cat.id,
          unitType: tpl.unitType,
          sellingPricePkr: tpl.sell,
          packSizeInput: tpl.pack,
          packUnitLabel: tpl.packLabel,
          isQuickTap: Boolean(tpl.quickTap && batchNum === 1),
          barcodes: [{ code: barcode, label: tpl.brand }],
          initialStockInput: tpl.unitType === 'KG' || tpl.unitType === 'LITER' ? '25' : '60',
          initialCostPkr: tpl.cost,
          initialExpiryDate: expiryIso,
        },
        actor,
      );
      added += 1;
    } catch {
      skipped += 1;
    }
  }

  await closeDatabase();
  console.log(`\nDone! Added ${added} products (skipped ${skipped} already existing).`);
  console.log('Restart or refresh the app (Products & Stock / POS Counter) to see all 300+ products!');
}

main().catch(async (err) => {
  console.error('Seed failed:', err);
  await closeDatabase().catch(() => {});
  process.exit(1);
});
