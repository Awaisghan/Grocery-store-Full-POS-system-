const { z } = require('zod');
const { AppError } = require('../utils/errors.cjs');
const { parsePkrToPaisa, formatPaisaToPkr } = require('../utils/currency.cjs');
const {
  UNIT_TYPES,
  getUnitMeta,
  parseQtyInputToBase,
  formatQtyNumber,
  formatQtyDisplay,
} = require('../utils/quantity.cjs');
const { recordAudit } = require('./audit.service.cjs');
const { createBatchWithMovement, consumeStockFifo } = require('./inventory.service.cjs');
const { allocateUniqueSku, isTransientBusyError } = require('./sku.service.cjs');
const {
  INTERNAL_BARCODE_REGEX,
  hasValidGs1CheckDigit,
  generateInternalBarcode,
} = require('./barcodes.service.cjs');

const MAX_TRANSIENT_RETRIES = 5;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithBusyRetry(fn) {
  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!isTransientBusyError(err) || attempt === MAX_TRANSIENT_RETRIES) {
        throw err;
      }
      await sleep(20 * (attempt + 1));
    }
  }
  throw new AppError('INTERNAL_ERROR', 'Unexpected retry termination.');
}

function detectSupplierSymbology(code) {
  if (/^\d{13}$/.test(code) && hasValidGs1CheckDigit(code)) return 'EAN13';
  if (/^\d{12}$/.test(code) && hasValidGs1CheckDigit(code)) return 'UPCA';
  if (/^\d{8}$/.test(code) && hasValidGs1CheckDigit(code)) return 'EAN8';
  return 'CODE128';
}

function normalizeScannedBarcodes(rawList) {
  const seen = new Set();
  const normalized = [];
  for (const entry of rawList ?? []) {
    const rawCode = typeof entry === 'string' ? entry : entry?.code;
    const rawLabel = typeof entry === 'string' ? null : entry?.label;
    const code = String(rawCode ?? '').trim();
    if (!code) continue;

    if (INTERNAL_BARCODE_REGEX.test(code)) {
      throw new AppError(
        'RESERVED_BARCODE_PREFIX',
        `Barcode "${code}" uses a reserved internal prefix. Use Generate Internal Barcode instead.`,
      );
    }
    if (!/^[!-~]{3,48}$/.test(code)) {
      throw new AppError(
        'INVALID_BARCODE_FORMAT',
        `Barcode "${code}" must be 3–48 printable ASCII characters with no spaces.`,
      );
    }
    if (seen.has(code)) continue;
    seen.add(code);

    const label = rawLabel ? String(rawLabel).trim().slice(0, 80) : null;
    normalized.push({
      code,
      label: label || null,
      symbology: detectSupplierSymbology(code),
    });
  }
  return normalized;
}

async function ensureDefaultGroceryAttributes(tx) {
  let size = await tx.sizeOption.findUnique({ where: { code: 'STD' } });
  if (!size) {
    size = await tx.sizeOption.upsert({
      where: { name: 'Standard' },
      update: { isActive: true },
      create: { name: 'Standard', code: 'STD', sortOrder: 0, isActive: true },
    });
  }

  let color = await tx.colorOption.findUnique({ where: { code: 'NA' } });
  if (!color) {
    color = await tx.colorOption.upsert({
      where: { name: 'Default' },
      update: { isActive: true },
      create: { name: 'Default', code: 'NA', isActive: true },
    });
  }

  return { size, color };
}

async function allocateGroceryCode(tx) {
  await tx.$executeRawUnsafe(
    'INSERT OR IGNORE INTO "DocumentSequence" ("name", "nextValue") VALUES (\'GROCERY_PRODUCT\', 0);',
  );
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const rows = await tx.$queryRawUnsafe(
      'UPDATE "DocumentSequence" SET "nextValue" = "nextValue" + 1 WHERE "name" = \'GROCERY_PRODUCT\' RETURNING "nextValue";',
    );
    const seq = Number(rows?.[0]?.nextValue ?? 0);
    if (!Number.isInteger(seq) || seq < 1) {
      throw new AppError('INTERNAL_ERROR', 'Failed to allocate product code.');
    }
    const candidate = String(seq);
    const existing = await tx.productDesign.findUnique({
      where: { designCode: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  throw new AppError('INTERNAL_ERROR', 'Failed to allocate a unique sequential item number.');
}

/**
 * One-time safe migration for legacy GRC-XXXX auto codes -> plain sequential numbers (1, 2, 3...).
 * Preserves any manually entered codes and never affects sales, stock, or barcodes.
 */
async function renumberLegacyGroceryCodes(prisma) {
  const allDesigns = await prisma.productDesign.findMany({
    select: { id: true, designCode: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const legacy = allDesigns.filter((d) => /^GRC-\d+$/i.test(d.designCode));
  if (legacy.length === 0) return { updated: 0 };

  const usedNumbers = new Set();
  let maxNum = 0;
  for (const d of allDesigns) {
    if (/^\d+$/.test(d.designCode)) {
      const n = Number(d.designCode);
      if (Number.isSafeInteger(n) && n > 0) {
        usedNumbers.add(n);
        if (n > maxNum) maxNum = n;
      }
    }
  }

  let nextNum = 1;
  await prisma.$transaction(async (tx) => {
    for (const row of legacy) {
      while (usedNumbers.has(nextNum)) {
        nextNum += 1;
      }
      await tx.productDesign.update({
        where: { id: row.id },
        data: { designCode: String(nextNum) },
      });
      usedNumbers.add(nextNum);
      if (nextNum > maxNum) maxNum = nextNum;
      nextNum += 1;
    }
    await tx.$executeRawUnsafe(
      'INSERT OR IGNORE INTO "DocumentSequence" ("name", "nextValue") VALUES (\'GROCERY_PRODUCT\', 0);',
    );
    await tx.$executeRawUnsafe(
      'UPDATE "DocumentSequence" SET "nextValue" = MAX("nextValue", ?) WHERE "name" = \'GROCERY_PRODUCT\';',
      maxNum,
    );
  });

  return { updated: legacy.length };
}

function serializeGroceryProduct(row) {
  const unitMeta = getUnitMeta(row.unitType);
  const activeBarcodes = (row.barcodes ?? [])
    .filter((b) => b.isActive)
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return a.assignedAt.getTime() - b.assignedAt.getTime();
    });

  const qtyScale = row.allowDecimalQty ? 1000 : 1;
  let availableQty = 0;
  let knownQty = 0;
  let knownCostSum = 0n;
  let lastKnownCostPaisa = null;
  for (const b of row.stockBatches ?? []) {
    if (
      lastKnownCostPaisa === null &&
      b.costStatus === 'KNOWN' &&
      b.costPerUnitPaisa !== null &&
      b.costPerUnitPaisa !== undefined
    ) {
      lastKnownCostPaisa = BigInt(b.costPerUnitPaisa);
    }
    if (b.remainingQty <= 0) continue;
    availableQty += b.remainingQty;
    if (b.costStatus === 'KNOWN' && b.costPerUnitPaisa !== null && b.costPerUnitPaisa !== undefined) {
      knownQty += b.remainingQty;
      knownCostSum += BigInt(b.remainingQty) * BigInt(b.costPerUnitPaisa);
    }
  }
  const negStockMatch = /^NEG_STOCK:(\d+)$/i.exec(String(row.design?.season || '').trim());
  const negShortfall = negStockMatch?.[1] ? Number(negStockMatch[1]) : 0;
  const effectiveAvailableQty =
    availableQty - (Number.isInteger(negShortfall) && negShortfall > 0 ? negShortfall : 0);

  const defaultCostMatch = /^DEFAULT_COST:(\d+)$/i.exec(String(row.design?.fabric || '').trim());
  const defaultCostPaisa = defaultCostMatch?.[1] ? BigInt(defaultCostMatch[1]) : null;
  const unitCostPaisa =
    knownQty > 0
      ? (knownCostSum + BigInt(knownQty) / 2n) / BigInt(knownQty)
      : (lastKnownCostPaisa ?? defaultCostPaisa);
  const unitMarginPaisa =
    unitCostPaisa !== null ? BigInt(row.sellingPricePaisa) - unitCostPaisa : null;

  const packPriceMatch = /^PACK_PRICE:(\d+)$/i.exec(String(row.design?.description || '').trim());
  const packPricePaisa = packPriceMatch?.[1] ? packPriceMatch[1] : null;

  return {
    id: row.id,
    designId: row.designId,
    code: row.design.designCode,
    sku: row.sku,
    name: row.design.name,
    brand: row.design.brand ?? null,
    categoryId: row.design.categoryId,
    categoryName: row.design.category?.name ?? '',
    categoryCode: row.design.category?.code ?? '',
    unitType: unitMeta.unitType,
    unitLabel: unitMeta.label,
    allowDecimalQty: Boolean(row.allowDecimalQty),
    qtyScale,
    sellingPricePaisa: row.sellingPricePaisa.toString(),
    sellingPricePkr: formatPaisaToPkr(row.sellingPricePaisa),
    availableQty: effectiveAvailableQty,
    availableQtyDisplay: formatQtyDisplay(effectiveAvailableQty, qtyScale, unitMeta.unitType),
    unitCostPaisa: unitCostPaisa !== null ? unitCostPaisa.toString() : null,
    unitCostDisplay: unitCostPaisa !== null ? formatPaisaToPkr(unitCostPaisa) : '—',
    unitMarginPaisa: unitMarginPaisa !== null ? unitMarginPaisa.toString() : null,
    unitMarginDisplay: unitMarginPaisa !== null ? formatPaisaToPkr(unitMarginPaisa) : '—',
    lowStockThreshold: row.lowStockThreshold ?? null,
    packSizeBase: row.packSizeBase ?? null,
    packSizeDisplay:
      row.packSizeBase !== null && row.packSizeBase !== undefined
        ? formatQtyNumber(row.packSizeBase, row.allowDecimalQty ? 1000 : 1)
        : null,
    packUnitLabel: row.packUnitLabel ?? null,
    packPricePaisa,
    isQuickTap: Boolean(row.isQuickTap),
    quickTapOrder: row.quickTapOrder ?? 0,
    isActive: Boolean(row.isActive && row.design.isActive),
    barcodes: activeBarcodes.map((b) => ({
      id: b.id,
      code: b.code,
      type: b.type,
      symbology: b.symbology,
      isPrimary: b.isPrimary,
      label: b.reason ?? null,
      assignedAt: b.assignedAt.toISOString(),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const PRODUCT_INCLUDE = {
  design: {
    include: {
      category: { select: { id: true, name: true, code: true } },
    },
  },
  barcodes: {
    where: { isActive: true },
    orderBy: [{ isPrimary: 'desc' }, { assignedAt: 'asc' }],
  },
  stockBatches: {
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    select: { remainingQty: true, costStatus: true, costPerUnitPaisa: true },
  },
};

const listGroceryProductsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional().default(30),
  cursor: z
    .object({
      createdAt: z.string().datetime(),
      id: z.string().min(1),
    })
    .nullable()
    .optional(),
  search: z.string().trim().max(120).optional(),
  categoryId: z.string().trim().min(1).optional(),
  unitType: z.enum(UNIT_TYPES).optional(),
  isQuickTap: z.boolean().optional(),
  includeInactive: z.boolean().optional().default(false),
});

async function listGroceryProducts(prisma, query = {}) {
  const parsed = listGroceryProductsSchema.parse(query ?? {});
  const limit = parsed.limit;
  const where = {};

  if (!parsed.includeInactive) {
    where.isActive = true;
    where.design = { isActive: true };
  }
  if (parsed.categoryId) {
    where.design = { ...(where.design ?? {}), categoryId: parsed.categoryId };
  }
  if (parsed.unitType) {
    where.unitType = parsed.unitType;
  }
  if (parsed.isQuickTap !== undefined) {
    where.isQuickTap = parsed.isQuickTap;
  }

  if (parsed.search && parsed.search.length > 0) {
    const term = parsed.search;
    const searchFilter = {
      OR: [
        { sku: { contains: term.toUpperCase() } },
        { design: { name: { contains: term } } },
        { design: { brand: { contains: term } } },
        { design: { designCode: { contains: term.toUpperCase() } } },
        {
          barcodes: {
            some: {
              isActive: true,
              OR: [{ code: { contains: term } }, { reason: { contains: term } }],
            },
          },
        },
      ],
    };
    where.AND = where.AND ? [...where.AND, searchFilter] : [searchFilter];
  }

  if (parsed.cursor) {
    const cursorDate = new Date(parsed.cursor.createdAt);
    const cursorFilter = {
      OR: [
        { createdAt: { lt: cursorDate } },
        { createdAt: cursorDate, id: { lt: parsed.cursor.id } },
      ],
    };
    where.AND = where.AND ? [...where.AND, cursorFilter] : [cursorFilter];
  }

  const rows = await prisma.productVariant.findMany({
    where,
    include: PRODUCT_INCLUDE,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];

  return {
    items: items.map(serializeGroceryProduct),
    nextCursor:
      hasMore && last
        ? { createdAt: last.createdAt.toISOString(), id: last.id }
        : null,
  };
}

const barcodeInputItemSchema = z.union([
  z.string().trim().min(1).max(60),
  z.object({
    code: z.string().trim().min(1).max(60),
    label: z.string().trim().max(80).nullable().optional(),
  }),
]);

const createGroceryProductSchema = z.object({
  itemCode: z.string().trim().max(32).nullable().optional(),
  name: z.string().trim().min(1, 'Product name is required.').max(120),
  brand: z.string().trim().max(80).nullable().optional(),
  categoryId: z.string().trim().min(1, 'Category is required.'),
  unitType: z.enum(UNIT_TYPES).optional().default('PCS'),
  sellingPricePkr: z.string().trim().min(1, 'Selling price is required.').max(40),
  lowStockThreshold: z.number().int().min(0).max(10000).nullable().optional(),
  packSizeInput: z.string().trim().max(20).nullable().optional(),
  packUnitLabel: z.string().trim().max(30).nullable().optional(),
  packPricePkr: z.string().trim().max(40).nullable().optional(),
  isQuickTap: z.boolean().optional().default(false),
  quickTapOrder: z.number().int().min(0).max(9999).optional().default(0),
  barcodes: z.array(barcodeInputItemSchema).max(100).optional().default([]),
  generateInternalBarcode: z.boolean().optional().default(false),
  initialStockInput: z.string().trim().max(20).nullable().optional(),
  initialCostPkr: z.string().trim().max(40).nullable().optional(),
  initialExpiryDate: z.string().trim().max(40).nullable().optional(),
  initialBatchNo: z.string().trim().max(60).nullable().optional(),
});

async function createGroceryProduct(prisma, input, actor) {
  const parsed = createGroceryProductSchema.parse(input);
  const unitMeta = getUnitMeta(parsed.unitType);
  const sellingPricePaisa = parsePkrToPaisa(parsed.sellingPricePkr, { allowNegative: false });
  if (sellingPricePaisa <= 0n) {
    throw new AppError('VALIDATION_ERROR', 'Selling price must be greater than Rs. 0.');
  }

  let initialStockBase = null;
  let initialCostStatus = 'UNKNOWN';
  let initialCostPaisa = null;
  let initialExpiry = null;

  if (parsed.initialCostPkr && parsed.initialCostPkr.trim() !== '') {
    initialCostPaisa = parsePkrToPaisa(parsed.initialCostPkr, { allowNegative: false });
    initialCostStatus = 'KNOWN';
  }

  if (parsed.initialStockInput && parsed.initialStockInput.trim() !== '') {
    const trimmedStock = parsed.initialStockInput.trim();
    initialStockBase =
      trimmedStock === '0' || trimmedStock === '0.0' || trimmedStock === '0.00'
        ? 0
        : parseQtyInputToBase(trimmedStock, unitMeta.qtyScale);
    if (parsed.initialExpiryDate && parsed.initialExpiryDate.trim() !== '') {
      const d = new Date(parsed.initialExpiryDate);
      if (Number.isNaN(d.getTime())) {
        throw new AppError('VALIDATION_ERROR', 'Invalid initial expiry date.');
      }
      initialExpiry = d;
    }
  }

  let packSizeBase = null;
  if (parsed.packSizeInput && parsed.packSizeInput.trim() !== '') {
    packSizeBase = parseQtyInputToBase(parsed.packSizeInput, unitMeta.qtyScale);
  }
  const packUnitLabel = parsed.packUnitLabel?.trim() || (packSizeBase ? 'Carton' : null);
  let packPriceDesc = null;
  if (parsed.packPricePkr && parsed.packPricePkr.trim() !== '') {
    const pp = parsePkrToPaisa(parsed.packPricePkr, { allowNegative: false });
    if (pp > 0n) packPriceDesc = `PACK_PRICE:${pp.toString()}`;
  }
  const normalizedBarcodes = normalizeScannedBarcodes(parsed.barcodes);

  const created = await runWithBusyRetry(() =>
    prisma.$transaction(async (tx) => {
      const category = await tx.productCategory.findUnique({ where: { id: parsed.categoryId } });
      if (!category) {
        throw new AppError('NOT_FOUND', 'Selected category was not found.');
      }
      if (!category.isActive) {
        throw new AppError('CATEGORY_INACTIVE', 'Cannot assign an inactive category.');
      }

      const inactiveExistingByCode = new Map();
      if (normalizedBarcodes.length > 0) {
        const existingBarcodes = await tx.barcode.findMany({
          where: { code: { in: normalizedBarcodes.map((b) => b.code) } },
          include: {
            variant: { include: { design: { select: { name: true } } } },
          },
        });
        const activeConflict = existingBarcodes.find((b) => b.isActive);
        if (activeConflict) {
          throw new AppError(
            'DUPLICATE_BARCODE',
            `Barcode "${activeConflict.code}" is already assigned to "${activeConflict.variant?.design?.name || activeConflict.variantId}".`,
          );
        }
        for (const b of existingBarcodes) {
          if (!b.isActive) {
            inactiveExistingByCode.set(b.code, b);
          }
        }
      }

      const { size, color } = await ensureDefaultGroceryAttributes(tx);
      const manualItemCode = parsed.itemCode?.trim() || null;
      let designCode;
      if (manualItemCode) {
        if (!/^[A-Za-z0-9._-]+$/.test(manualItemCode)) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Item Number can only contain letters, numbers, dashes (-), underscores (_), or dots (.).',
          );
        }
        const existingCode = await tx.productDesign.findUnique({
          where: { designCode: manualItemCode },
          select: { id: true, name: true },
        });
        if (existingCode) {
          throw new AppError(
            'DUPLICATE_ITEM_CODE',
            `Item Number "${manualItemCode}" is already assigned to "${existingCode.name}".`,
          );
        }
        designCode = manualItemCode;
      } else {
        designCode = await allocateGroceryCode(tx);
      }

      const design = await tx.productDesign.create({
        data: {
          designCode,
          name: parsed.name,
          brand: parsed.brand?.trim() || null,
          categoryId: category.id,
          fabric: initialCostPaisa !== null ? `DEFAULT_COST:${initialCostPaisa.toString()}` : null,
          description: packPriceDesc,
          isActive: true,
        },
      });

      const sku = await allocateUniqueSku(tx, {
        designCode,
        sizeCode: size.code,
        colorCode: color.code,
      });

      const variant = await tx.productVariant.create({
        data: {
          designId: design.id,
          sizeId: size.id,
          colorId: color.id,
          sku,
          sellingPricePaisa,
          lowStockThreshold: parsed.lowStockThreshold ?? null,
          unitType: unitMeta.unitType,
          allowDecimalQty: unitMeta.allowDecimalQty,
          isQuickTap: parsed.isQuickTap,
          quickTapOrder: parsed.quickTapOrder,
          packSizeBase,
          packUnitLabel,
          isActive: true,
        },
      });

      for (let i = 0; i < normalizedBarcodes.length; i += 1) {
        const bc = normalizedBarcodes[i];
        const prevInactive = inactiveExistingByCode.get(bc.code);
        if (prevInactive) {
          await tx.barcode.update({
            where: { id: prevInactive.id },
            data: {
              variantId: variant.id,
              type: 'SUPPLIER_MAPPED',
              symbology: bc.symbology,
              isPrimary: i === 0,
              isActive: true,
              assignedAt: new Date(),
              deactivatedAt: null,
              replacedByCode: null,
              reason: bc.label,
            },
          });
        } else {
          await tx.barcode.create({
            data: {
              code: bc.code,
              variantId: variant.id,
              type: 'SUPPLIER_MAPPED',
              symbology: bc.symbology,
              isPrimary: i === 0,
              isActive: true,
              reason: bc.label,
            },
          });
        }
      }

      if (initialStockBase && initialStockBase > 0) {
        await createBatchWithMovement(tx, {
          variantId: variant.id,
          sourceType: 'OPENING_STOCK',
          movementType: 'OPENING_STOCK',
          quantity: initialStockBase,
          costStatus: initialCostStatus,
          costPerUnitPaisa: initialCostPaisa,
          reason: 'Initial opening stock on product creation',
          sourceRef: 'INITIAL_STOCK',
          referenceType: 'PRODUCT_CREATE',
          referenceId: variant.id,
          expiryDate: initialExpiry,
          batchNo: parsed.initialBatchNo?.trim() || null,
          actor: {
            actorId: actor?.actorId ?? 'owner',
            actorName: actor?.actorName ?? 'Shop Owner',
          },
        });
      }

      await recordAudit(tx, {
        actorId: actor?.actorId ?? 'owner',
        actorName: actor?.actorName ?? 'Shop Owner',
        action: 'GROCERY_PRODUCT_CREATE',
        entityType: 'ProductVariant',
        entityId: variant.id,
        after: {
          sku: variant.sku,
          name: design.name,
          brand: design.brand,
          categoryId: design.categoryId,
          unitType: variant.unitType,
          sellingPricePaisa: variant.sellingPricePaisa.toString(),
          barcodeCount: normalizedBarcodes.length,
        },
      });

      return variant.id;
    }),
  );

  if (parsed.generateInternalBarcode && normalizedBarcodes.length === 0) {
    await generateInternalBarcode(prisma, { variantId: created });
  }

  const full = await prisma.productVariant.findUnique({
    where: { id: created },
    include: PRODUCT_INCLUDE,
  });
  return serializeGroceryProduct(full);
}

const updateGroceryProductSchema = z.object({
  id: z.string().trim().min(1),
  itemCode: z.string().trim().max(32).nullable().optional(),
  name: z.string().trim().min(1, 'Product name is required.').max(120).optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  categoryId: z.string().trim().min(1).optional(),
  unitType: z.enum(UNIT_TYPES).optional(),
  sellingPricePkr: z.string().trim().min(1).max(40).optional(),
  lowStockThreshold: z.number().int().min(0).max(10000).nullable().optional(),
  packSizeInput: z.string().trim().max(20).nullable().optional(),
  packUnitLabel: z.string().trim().max(30).nullable().optional(),
  packPricePkr: z.string().trim().max(40).nullable().optional(),
  isQuickTap: z.boolean().optional(),
  quickTapOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
  stockInput: z.string().trim().max(20).nullable().optional(),
  costPkr: z.string().trim().max(40).nullable().optional(),
  addBarcodes: z.array(barcodeInputItemSchema).max(100).optional().default([]),
  deactivateBarcodeIds: z.array(z.string().trim().min(1)).max(100).optional().default([]),
});

async function updateGroceryProduct(prisma, input, actor) {
  const parsed = updateGroceryProductSchema.parse(input);
  const newBarcodes = normalizeScannedBarcodes(parsed.addBarcodes);

  await runWithBusyRetry(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.productVariant.findUnique({
        where: { id: parsed.id },
        include: {
          design: true,
          barcodes: { where: { isActive: true } },
        },
      });
      if (!existing) {
        throw new AppError('NOT_FOUND', 'Product was not found.');
      }

      const targetUnitMeta = parsed.unitType
        ? getUnitMeta(parsed.unitType)
        : getUnitMeta(existing.unitType);

      // Guard against changing unit scale (PCS <-> KG) after stock movements exist
      if (parsed.unitType && targetUnitMeta.allowDecimalQty !== existing.allowDecimalQty) {
        const movementCount = await tx.stockMovement.count({ where: { variantId: existing.id } });
        if (movementCount > 0) {
          throw new AppError(
            'UNIT_CHANGE_BLOCKED',
            'Cannot switch between whole-piece and decimal weight units after stock movements exist.',
          );
        }
      }

      const designData = {};
      if (parsed.itemCode !== undefined) {
        const nextCode = parsed.itemCode?.trim() || '';
        if (nextCode && nextCode !== existing.design.designCode) {
          if (!/^[A-Za-z0-9._-]+$/.test(nextCode)) {
            throw new AppError(
              'VALIDATION_ERROR',
              'Item Number can only contain letters, numbers, dashes (-), underscores (_), or dots (.).',
            );
          }
          const conflict = await tx.productDesign.findUnique({
            where: { designCode: nextCode },
            select: { id: true, name: true },
          });
          if (conflict && conflict.id !== existing.designId) {
            throw new AppError(
              'DUPLICATE_ITEM_CODE',
              `Item Number "${nextCode}" is already assigned to "${conflict.name}".`,
            );
          }
          designData.designCode = nextCode;
        }
      }
      if (parsed.name !== undefined) designData.name = parsed.name;
      if (parsed.brand !== undefined) designData.brand = parsed.brand?.trim() || null;
      if (parsed.categoryId !== undefined) {
        const cat = await tx.productCategory.findUnique({ where: { id: parsed.categoryId } });
        if (!cat) throw new AppError('NOT_FOUND', 'Selected category was not found.');
        if (!cat.isActive) throw new AppError('CATEGORY_INACTIVE', 'Selected category is inactive.');
        designData.categoryId = cat.id;
      }
      if (parsed.isActive !== undefined) designData.isActive = parsed.isActive;
      if (parsed.packPricePkr !== undefined) {
        if (parsed.packPricePkr && parsed.packPricePkr.trim() !== '') {
          const pp = parsePkrToPaisa(parsed.packPricePkr, { allowNegative: false });
          designData.description = pp > 0n ? `PACK_PRICE:${pp.toString()}` : null;
        } else {
          designData.description = null;
        }
      }

      if (Object.keys(designData).length > 0) {
        await tx.productDesign.update({
          where: { id: existing.designId },
          data: designData,
        });
      }

      const variantData = {};
      if (parsed.unitType !== undefined) {
        variantData.unitType = targetUnitMeta.unitType;
        variantData.allowDecimalQty = targetUnitMeta.allowDecimalQty;
      }
      if (parsed.sellingPricePkr !== undefined) {
        const paisa = parsePkrToPaisa(parsed.sellingPricePkr, { allowNegative: false });
        if (paisa <= 0n) {
          throw new AppError('VALIDATION_ERROR', 'Selling price must be greater than Rs. 0.');
        }
        variantData.sellingPricePaisa = paisa;
      }
      if (parsed.lowStockThreshold !== undefined) {
        variantData.lowStockThreshold = parsed.lowStockThreshold;
      }
      if (parsed.packSizeInput !== undefined) {
        variantData.packSizeBase =
          parsed.packSizeInput && parsed.packSizeInput.trim() !== ''
            ? parseQtyInputToBase(parsed.packSizeInput, targetUnitMeta.qtyScale)
            : null;
      }
      if (parsed.packUnitLabel !== undefined) {
        variantData.packUnitLabel = parsed.packUnitLabel?.trim() || null;
      }
      if (parsed.isQuickTap !== undefined) {
        variantData.isQuickTap = parsed.isQuickTap;
      }
      if (parsed.quickTapOrder !== undefined) {
        variantData.quickTapOrder = parsed.quickTapOrder;
      }
      if (parsed.isActive !== undefined) {
        variantData.isActive = parsed.isActive;
      }

      if (Object.keys(variantData).length > 0) {
        await tx.productVariant.update({
          where: { id: existing.id },
          data: variantData,
        });
      }

      // Optional inline Cost & Stock updates from Edit Product modal
      const parsedNewCostPaisa =
        parsed.costPkr !== undefined && parsed.costPkr !== null && parsed.costPkr.trim() !== ''
          ? parsePkrToPaisa(parsed.costPkr, { allowNegative: false })
          : null;

      if (parsedNewCostPaisa !== null) {
        await tx.productDesign.update({
          where: { id: existing.designId },
          data: { fabric: `DEFAULT_COST:${parsedNewCostPaisa.toString()}` },
        });
        await tx.stockBatch.updateMany({
          where: { variantId: existing.id, remainingQty: { gt: 0 } },
          data: {
            costStatus: 'KNOWN',
            costPerUnitPaisa: parsedNewCostPaisa,
          },
        });
      }

      if (parsed.stockInput !== undefined && parsed.stockInput !== null && parsed.stockInput.trim() !== '') {
        const trimmedStock = parsed.stockInput.trim();
        let targetStockBase;
        if (trimmedStock === '0' || trimmedStock === '0.0' || trimmedStock === '0.00') {
          targetStockBase = 0;
        } else if (trimmedStock.startsWith('-')) {
          const absRaw = trimmedStock.slice(1).trim();
          targetStockBase =
            absRaw === '0' || absRaw === '0.0' || absRaw === '0.00'
              ? 0
              : -parseQtyInputToBase(absRaw, targetUnitMeta.qtyScale);
        } else {
          targetStockBase = parseQtyInputToBase(trimmedStock, targetUnitMeta.qtyScale);
        }

        const [currentBatches, freshDesign] = await Promise.all([
          tx.stockBatch.findMany({
            where: { variantId: existing.id, remainingQty: { gt: 0 } },
            select: { remainingQty: true, costStatus: true, costPerUnitPaisa: true },
          }),
          tx.productDesign.findUnique({
            where: { id: existing.designId },
            select: { season: true, fabric: true },
          }),
        ]);
        const currentAvail = currentBatches.reduce((sum, b) => sum + b.remainingQty, 0);
        const prevNegMatch = /^NEG_STOCK:(\d+)$/i.exec(String(freshDesign?.season || '').trim());
        const prevNeg = prevNegMatch?.[1] ? Number(prevNegMatch[1]) : 0;
        const effectiveCurrentAvail =
          currentAvail - (Number.isInteger(prevNeg) && prevNeg > 0 ? prevNeg : 0);

        if (targetStockBase !== effectiveCurrentAvail) {
          const editActor = {
            actorId: actor?.actorId ?? 'owner',
            actorName: actor?.actorName ?? 'Shop Owner',
          };
          if (targetStockBase >= 0) {
            if (prevNeg > 0) {
              await tx.productDesign.update({
                where: { id: existing.designId },
                data: { season: null },
              });
            }
            const delta = targetStockBase - currentAvail;
            if (delta > 0) {
              const defCostMatch = /^DEFAULT_COST:(\d+)$/i.exec(String(freshDesign?.fabric || '').trim());
              const defCostPaisa = defCostMatch?.[1] ? BigInt(defCostMatch[1]) : null;
              const fallbackCost =
                parsedNewCostPaisa ??
                currentBatches.find((b) => b.costStatus === 'KNOWN' && b.costPerUnitPaisa !== null)
                  ?.costPerUnitPaisa ??
                defCostPaisa;
              await createBatchWithMovement(tx, {
                variantId: existing.id,
                sourceType: 'ADJUSTMENT_IN',
                movementType: 'STOCK_ADJUSTMENT_IN',
                quantity: delta,
                costStatus: fallbackCost !== null ? 'KNOWN' : 'UNKNOWN',
                costPerUnitPaisa: fallbackCost,
                reason: 'Stock updated from Edit Product',
                sourceRef: 'PRODUCT_EDIT',
                referenceType: 'PRODUCT_EDIT',
                referenceId: existing.id,
                actor: editActor,
              });
            } else if (delta < 0) {
              await consumeStockFifo(tx, {
                variantId: existing.id,
                quantity: Math.abs(delta),
                movementType: 'STOCK_ADJUSTMENT_OUT',
                reason: 'Stock reduced from Edit Product',
                referenceType: 'PRODUCT_EDIT',
                referenceId: existing.id,
                actor: editActor,
              });
            }
          } else {
            if (currentAvail > 0) {
              await consumeStockFifo(tx, {
                variantId: existing.id,
                quantity: currentAvail,
                movementType: 'STOCK_ADJUSTMENT_OUT',
                reason: 'Stock reduced below zero from Edit Product',
                referenceType: 'PRODUCT_EDIT',
                referenceId: existing.id,
                actor: editActor,
              });
            }
            await tx.productDesign.update({
              where: { id: existing.designId },
              data: { season: `NEG_STOCK:${Math.abs(targetStockBase)}` },
            });
          }
        }
      }

      if (parsed.deactivateBarcodeIds.length > 0) {
        await tx.barcode.updateMany({
          where: {
            id: { in: parsed.deactivateBarcodeIds },
            variantId: existing.id,
            isActive: true,
          },
          data: {
            isActive: false,
            isPrimary: false,
            deactivatedAt: new Date(),
          },
        });
      }

      if (newBarcodes.length > 0) {
        const existingMatches = await tx.barcode.findMany({
          where: { code: { in: newBarcodes.map((b) => b.code) } },
          include: {
            variant: { include: { design: { select: { name: true } } } },
          },
        });
        const activeConflict = existingMatches.find((b) => b.isActive);
        if (activeConflict) {
          throw new AppError(
            'DUPLICATE_BARCODE',
            `Barcode "${activeConflict.code}" is already assigned to "${activeConflict.variant?.design?.name || activeConflict.variantId}".`,
          );
        }
        const inactiveByCode = new Map(
          existingMatches.filter((b) => !b.isActive).map((b) => [b.code, b]),
        );

        const hasActivePrimary = await tx.barcode.count({
          where: { variantId: existing.id, isActive: true, isPrimary: true },
        });

        for (let i = 0; i < newBarcodes.length; i += 1) {
          const bc = newBarcodes[i];
          const prevInactive = inactiveByCode.get(bc.code);
          if (prevInactive) {
            await tx.barcode.update({
              where: { id: prevInactive.id },
              data: {
                variantId: existing.id,
                type: 'SUPPLIER_MAPPED',
                symbology: bc.symbology,
                isPrimary: hasActivePrimary === 0 && i === 0,
                isActive: true,
                assignedAt: new Date(),
                deactivatedAt: null,
                replacedByCode: null,
                reason: bc.label,
              },
            });
          } else {
            await tx.barcode.create({
              data: {
                code: bc.code,
                variantId: existing.id,
                type: 'SUPPLIER_MAPPED',
                symbology: bc.symbology,
                isPrimary: hasActivePrimary === 0 && i === 0,
                isActive: true,
                reason: bc.label,
              },
            });
          }
        }
      }

      await recordAudit(tx, {
        actorId: actor?.actorId ?? 'owner',
        actorName: actor?.actorName ?? 'Shop Owner',
        action: 'GROCERY_PRODUCT_UPDATE',
        entityType: 'ProductVariant',
        entityId: existing.id,
        after: {
          name: designData.name ?? existing.design.name,
          addedBarcodes: newBarcodes.length,
          deactivatedBarcodes: parsed.deactivateBarcodeIds.length,
        },
      });
    }),
  );

  const full = await prisma.productVariant.findUnique({
    where: { id: parsed.id },
    include: PRODUCT_INCLUDE,
  });
  return serializeGroceryProduct(full);
}

const productHistorySchema = z.object({
  id: z.string().trim().min(1),
  limit: z.number().int().min(1).max(100).optional().default(50),
});

async function getGroceryProductHistory(prisma, input) {
  const parsed = productHistorySchema.parse(input);
  const variant = await prisma.productVariant.findUnique({
    where: { id: parsed.id },
    include: PRODUCT_INCLUDE,
  });
  if (!variant) {
    throw new AppError('NOT_FOUND', 'Product was not found.');
  }
  const product = serializeGroceryProduct(variant);

  const [purchaseRows, saleRows] = await Promise.all([
    prisma.purchaseInvoiceItem.findMany({
      where: { variantId: variant.id },
      include: {
        purchaseInvoice: {
          select: {
            id: true,
            invoiceNo: true,
            supplierInvoiceNo: true,
            invoiceDate: true,
            status: true,
            supplier: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ purchaseInvoice: { invoiceDate: 'desc' } }, { id: 'desc' }],
      take: parsed.limit,
    }),
    prisma.saleItem.findMany({
      where: { variantId: variant.id },
      include: {
        sale: {
          select: {
            id: true,
            invoiceNo: true,
            soldAt: true,
            status: true,
            customer: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ sale: { soldAt: 'desc' } }, { id: 'desc' }],
      take: parsed.limit,
    }),
  ]);

  let totalPurchasedQty = 0;
  const purchases = purchaseRows.map((r) => {
    const scale = r.qtyScale === 1000 ? 1000 : product.qtyScale;
    if (r.purchaseInvoice.status === 'CONFIRMED') {
      totalPurchasedQty += r.quantity;
    }
    return {
      id: r.id,
      invoiceId: r.purchaseInvoice.id,
      invoiceNo: r.purchaseInvoice.invoiceNo ?? 'DRAFT',
      supplierInvoiceNo: r.purchaseInvoice.supplierInvoiceNo ?? null,
      invoiceDate: r.purchaseInvoice.invoiceDate.toISOString(),
      status: r.purchaseInvoice.status,
      supplierName: r.purchaseInvoice.supplier?.name ?? 'Unknown Supplier',
      quantity: r.quantity,
      quantityDisplay: formatQtyDisplay(r.quantity, scale, product.unitType),
      unitCostPaisa: r.unitCostPaisa.toString(),
      unitCostDisplay: formatPaisaToPkr(r.unitCostPaisa),
      lineTotalPaisa: r.lineTotalPaisa.toString(),
      lineTotalDisplay: formatPaisaToPkr(r.lineTotalPaisa),
      packCount: r.packCount ?? null,
      packUnitLabel: r.packUnitLabel ?? null,
    };
  });

  let totalSoldQty = 0;
  const sales = saleRows.map((r) => {
    const scale = r.qtyScale === 1000 ? 1000 : product.qtyScale;
    if (r.sale.status === 'COMPLETED') {
      totalSoldQty += r.quantity;
    }
    return {
      id: r.id,
      saleId: r.sale.id,
      invoiceNo: r.sale.invoiceNo,
      soldAt: r.sale.soldAt.toISOString(),
      status: r.sale.status,
      customerName: r.sale.customer?.name ?? 'Walk-in',
      quantity: r.quantity,
      quantityDisplay: formatQtyDisplay(r.quantity, scale, product.unitType),
      unitPricePaisa: r.unitPricePaisa.toString(),
      unitPriceDisplay: formatPaisaToPkr(r.unitPricePaisa),
      lineTotalPaisa: r.lineTotalPaisa.toString(),
      lineTotalDisplay: formatPaisaToPkr(r.lineTotalPaisa),
    };
  });

  return {
    product,
    totalPurchasedQty,
    totalPurchasedQtyDisplay: formatQtyDisplay(totalPurchasedQty, product.qtyScale, product.unitType),
    totalSoldQty,
    totalSoldQtyDisplay: formatQtyDisplay(totalSoldQty, product.qtyScale, product.unitType),
    purchases,
    sales,
  };
}

module.exports = {
  listGroceryProducts,
  createGroceryProduct,
  updateGroceryProduct,
  getGroceryProductHistory,
  renumberLegacyGroceryCodes,
  ensureDefaultGroceryAttributes,
  detectSupplierSymbology,
};
