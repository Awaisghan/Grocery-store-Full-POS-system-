const { SETTINGS_REGISTRY } = require('../services/settings.registry.cjs');

const DEFAULT_CATEGORIES = [
  { name: 'Atta & Grains', code: 'ATT', sortOrder: 1 },
  { name: 'Cooking Oil & Ghee', code: 'OIL', sortOrder: 2 },
  { name: 'Sugar & Pulses', code: 'SUG', sortOrder: 3 },
  { name: 'Dairy & Eggs', code: 'DRY', sortOrder: 4 },
  { name: 'Beverages & Tea', code: 'BEV', sortOrder: 5 },
  { name: 'Snacks & Bakery', code: 'SNK', sortOrder: 6 },
  { name: 'Spices & Masala', code: 'SPC', sortOrder: 7 },
  { name: 'Household & Cleaning', code: 'HSH', sortOrder: 8 },
  { name: 'Personal Care', code: 'PRC', sortOrder: 9 },
  { name: 'General / Loose Items', code: 'GEN', sortOrder: 10 },
];

/**
 * Idempotently seeds missing default AppSetting rows and initial ProductCategory
 * rows (only when ProductCategory is empty) without overwriting owner edits.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 */
async function seedDefaultSettings(prisma) {
  for (const def of SETTINGS_REGISTRY) {
    await prisma.appSetting.upsert({
      where: { key: def.key },
      update: {},
      create: {
        key: def.key,
        value: def.defaultValue,
        valueType: def.valueType,
        category: def.category,
        description: def.description,
      },
    });
  }

  const categoryCount = await prisma.productCategory.count();
  if (categoryCount === 0) {
    for (const cat of DEFAULT_CATEGORIES) {
      await prisma.productCategory.create({ data: cat });
    }
  }
}

module.exports = { seedDefaultSettings };
