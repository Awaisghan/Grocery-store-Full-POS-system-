const { z } = require('zod');
const { AppError } = require('../utils/errors.cjs');
const { parsePkrToPaisa, formatPaisaToPkr } = require('../utils/currency.cjs');
const {
  MAX_QTY_BASE,
  getQtyScale,
  getUnitLabel,
  formatQtyDisplay,
  computeScaledAmountPaisa,
} = require('../utils/quantity.cjs');
const { recordAudit } = require('./audit.service.cjs');
const { isTransientBusyError } = require('./sku.service.cjs');

const BATCH_SOURCE_TYPES = /** @type {const} */ ([
  'OPENING_STOCK',
  'STOCK_RECEIVED',
  'ADJUSTMENT_IN',
  'RETURN_RESTOCK',
]);

const MOVEMENT_TYPES = /** @type {const} */ ([
  'OPENING_STOCK',
  'STOCK_RECEIVED',
  'STOCK_ADJUSTMENT_IN',
  'STOCK_ADJUSTMENT_OUT',
  'STOCK_OUT',
]);

const DEFAULT_LOW_STOCK_THRESHOLD = 2;
const MAX_TRANSIENT_RETRIES = 5;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Validates that an authenticated actor is present on every stock operation.
 * Never falls back to hardcoded defaults.
 *
 * @param {{ actorId?: string, actorName?: string } | null | undefined} actor
 * @returns {{ actorId: string, actorName: string }}
 */
function requireActor(actor) {
  const actorId = typeof actor?.actorId === 'string' ? actor.actorId.trim() : '';
  const actorName = typeof actor?.actorName === 'string' ? actor.actorName.trim() : '';
  if (!actorId || !actorName) {
    throw new AppError('UNAUTHORIZED', 'Authenticated session actor is required for inventory operations.');
  }
  return { actorId, actorName };
}

/**
 * Retries transient SQLite locking (P1008 / SQLITE_BUSY) within bounds.
 * Never retries validation, insufficient stock, or constraint errors.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function runStockTxWithRetry(fn, opts = {}) {
  const maxRetries = opts.maxRetries ?? MAX_TRANSIENT_RETRIES;
  const baseDelayMs = opts.baseDelayMs ?? 20;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (!isTransientBusyError(err)) {
        throw err;
      }
      if (attempt === maxRetries) {
        throw new AppError(
          'DATABASE_BUSY',
          'Database is temporarily busy. Please try again in a moment.',
        );
      }
      await sleep(baseDelayMs * (attempt + 1));
    }
  }

  throw new AppError('INTERNAL_ERROR', 'Unexpected retry termination.');
}

/**
 * Reads global default low-stock threshold from AppSetting.
 *
 * @param {import('@prisma/client').PrismaClient | import('@prisma/client').Prisma.TransactionClient} db
 * @returns {Promise<number>}
 */
async function getGlobalLowStockThreshold(db) {
  const setting = await db.appSetting.findUnique({
    where: { key: 'inventory.defaultLowStockThreshold' },
    select: { value: true },
  });
  const parsed = Number(setting?.value ?? DEFAULT_LOW_STOCK_THRESHOLD);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return DEFAULT_LOW_STOCK_THRESHOLD;
  }
  return parsed;
}

/**
 * Resolves explicit known vs unknown purchase cost.
 * Never silently converts a blank cost into zero.
 *
 * @param {{ costUnknown?: boolean, costPerUnitPkr?: string | null }} input
 * @returns {{ costStatus: 'KNOWN' | 'UNKNOWN', costPerUnitPaisa: bigint | null }}
 */
function resolveCostInput(input) {
  const costUnknown = Boolean(input.costUnknown);
  const rawCost = typeof input.costPerUnitPkr === 'string' ? input.costPerUnitPkr.trim() : '';

  if (costUnknown) {
    if (rawCost !== '') {
      throw new AppError(
        'CONFLICTING_COST_FIELDS',
        'Do not provide a purchase cost when purchase cost is marked unknown.',
      );
    }
    return { costStatus: 'UNKNOWN', costPerUnitPaisa: null };
  }

  if (!rawCost) {
    throw new AppError(
      'MISSING_PURCHASE_COST',
      'Purchase cost per piece is required unless marked as unknown.',
    );
  }

  const paisa = parsePkrToPaisa(rawCost, { allowNegative: false });
  return { costStatus: 'KNOWN', costPerUnitPaisa: paisa };
}

async function requireActiveVariant(tx, variantId) {
  const variant = await tx.productVariant.findUnique({
    where: { id: variantId },
    include: {
      design: { select: { id: true, designCode: true, name: true, isActive: true } },
      size: { select: { name: true, code: true } },
      color: { select: { name: true, code: true } },
    },
  });
  if (!variant) {
    throw new AppError('NOT_FOUND', 'Product variant was not found.');
  }
  if (!variant.isActive || !variant.design.isActive) {
    throw new AppError('VARIANT_ARCHIVED', 'Cannot modify stock for an archived variant or design.');
  }
  return variant;
}

/**
 * Creates a StockBatch and its matching positive StockMovement atomically in the same transaction.
 *
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 */
async function createBatchWithMovement(tx, params) {
  const actor = requireActor(params.actor);
  if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Stock quantity must be a positive whole number.');
  }

  const batch = await tx.stockBatch.create({
    data: {
      variantId: params.variantId,
      sourceType: params.sourceType,
      sourceRef: params.sourceRef ?? null,
      importBatchId: params.importBatchId ?? null,
      receivedQty: params.quantity,
      remainingQty: params.quantity,
      costStatus: params.costStatus,
      costPerUnitPaisa: params.costPerUnitPaisa,
      expiryDate: params.expiryDate ?? null,
      batchNo: params.batchNo ?? null,
      notes: params.notes ?? null,
    },
  });

  const movement = await tx.stockMovement.create({
    data: {
      variantId: params.variantId,
      batchId: batch.id,
      movementType: params.movementType,
      quantityDelta: params.quantity,
      costStatus: params.costStatus,
      unitCostPaisa: params.costPerUnitPaisa,
      reason: params.reason,
      referenceType: params.referenceType ?? null,
      referenceId: params.referenceId ?? null,
      actorId: actor.actorId,
      actorName: actor.actorName,
    },
  });

  // If this is real incoming stock (not a shortfall bridge) and the product had negative stock (-1, -2...),
  // automatically offset the negative balance so (-2 + 10 = 8)!
  if (params.sourceRef !== 'NEGATIVE_STOCK_SHORTFALL' && params.quantity > 0) {
    const variantRow = await tx.productVariant.findUnique({
      where: { id: params.variantId },
      select: { designId: true, allowDecimalQty: true, design: { select: { season: true } } },
    });
    const negMatch = /^NEG_STOCK:(\d+)$/i.exec(String(variantRow?.design?.season || '').trim());
    const negShortfall = negMatch?.[1] ? Number(negMatch[1]) : 0;
    if (variantRow && Number.isInteger(negShortfall) && negShortfall > 0) {
      const offset = Math.min(params.quantity, negShortfall);
      const remainingNeg = negShortfall - offset;
      await tx.productDesign.update({
        where: { id: variantRow.designId },
        data: { season: remainingNeg > 0 ? `NEG_STOCK:${remainingNeg}` : null },
      });
      await consumeStockFifo(tx, {
        variantId: params.variantId,
        quantity: offset,
        qtyScale: variantRow.allowDecimalQty ? 1000 : 1,
        movementType: 'STOCK_ADJUSTMENT_OUT',
        reason: 'Auto-offset previous negative stock balance',
        referenceType: 'NEGATIVE_STOCK_OFFSET',
        referenceId: batch.id,
        actor,
      });
    }
  }

  return { batch, movement };
}

/**
 * FIFO stock consumption helper (oldest eligible batch first: receivedAt ASC, id ASC).
 * Updates StockBatch.remainingQty and inserts immutable StockMovement slices atomically.
 * Reusable by Phase 2D adjustments and future Phase 5 POS sales.
 *
 * @param {import('@prisma/client').Prisma.TransactionClient} tx
 * @param {{
 *   variantId: string,
 *   quantity: number,
 *   movementType: 'STOCK_ADJUSTMENT_OUT' | 'STOCK_OUT',
 *   reason: string,
 *   referenceType?: string | null,
 *   referenceId?: string | null,
 *   actor: { actorId: string, actorName: string },
 * }} params
 */
async function consumeStockFifo(tx, params) {
  const actor = requireActor(params.actor);
  if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Quantity to consume must be a positive whole number.');
  }
  if (params.movementType !== 'STOCK_ADJUSTMENT_OUT' && params.movementType !== 'STOCK_OUT') {
    throw new AppError('VALIDATION_ERROR', 'Invalid outbound stock movement type.');
  }

  let qtyScale = params.qtyScale;
  if (qtyScale !== 1 && qtyScale !== 1000) {
    const vScale = await tx.productVariant.findUnique({
      where: { id: params.variantId },
      select: { allowDecimalQty: true },
    });
    qtyScale = getQtyScale(vScale);
  }

  const eligibleBatches = await tx.stockBatch.findMany({
    where: {
      variantId: params.variantId,
      remainingQty: { gt: 0 },
    },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
  });

  const totalAvailable = eligibleBatches.reduce((sum, b) => sum + b.remainingQty, 0);
  if (totalAvailable < params.quantity) {
    throw new AppError(
      'INSUFFICIENT_STOCK',
      `Insufficient stock: requested ${params.quantity}, but only ${totalAvailable} available.`,
    );
  }

  let remainingToConsume = params.quantity;
  let knownCostTotalPaisa = 0n;
  let unknownCostUnits = 0;
  const consumedSlices = [];

  for (const batch of eligibleBatches) {
    if (remainingToConsume <= 0) break;
    if (batch.variantId !== params.variantId) {
      throw new AppError('STOCK_INTEGRITY_ERROR', 'Batch variant mismatch detected during FIFO consumption.');
    }

    const take = Math.min(batch.remainingQty, remainingToConsume);
    const updated = await tx.stockBatch.updateMany({
      where: {
        id: batch.id,
        variantId: params.variantId,
        remainingQty: { gte: take },
      },
      data: {
        remainingQty: { decrement: take },
      },
    });

    if (updated.count !== 1) {
      throw new AppError('CONCURRENT_STOCK_CONFLICT', 'Stock changed concurrently. Please retry.');
    }

    const movement = await tx.stockMovement.create({
      data: {
        variantId: params.variantId,
        batchId: batch.id,
        movementType: params.movementType,
        quantityDelta: -take,
        costStatus: batch.costStatus,
        unitCostPaisa: batch.costPerUnitPaisa,
        reason: params.reason,
        referenceType: params.referenceType ?? null,
        referenceId: params.referenceId ?? null,
        actorId: actor.actorId,
        actorName: actor.actorName,
      },
    });

    if (batch.costStatus === 'KNOWN' && batch.costPerUnitPaisa !== null) {
      knownCostTotalPaisa += computeScaledAmountPaisa(take, batch.costPerUnitPaisa, qtyScale);
    } else {
      unknownCostUnits += take;
    }

    consumedSlices.push({
      batchId: batch.id,
      movementId: movement.id,
      quantity: take,
      costStatus: batch.costStatus,
      unitCostPaisa: batch.costPerUnitPaisa !== null ? batch.costPerUnitPaisa.toString() : null,
    });

    remainingToConsume -= take;
  }

  return {
    consumedSlices,
    knownCostTotalPaisa,
    unknownCostUnits,
  };
}

function serializeBatch(row) {
  return {
    id: row.id,
    variantId: row.variantId,
    sourceType: row.sourceType,
    sourceRef: row.sourceRef ?? null,
    importBatchId: row.importBatchId ?? null,
    receivedQty: row.receivedQty,
    remainingQty: row.remainingQty,
    costStatus: row.costStatus,
    costPerUnitPaisa: row.costPerUnitPaisa !== null ? row.costPerUnitPaisa.toString() : null,
    costPerUnitDisplay:
      row.costStatus === 'KNOWN' && row.costPerUnitPaisa !== null
        ? formatPaisaToPkr(row.costPerUnitPaisa)
        : 'Unknown',
    receivedAt: row.receivedAt.toISOString(),
    expiryDate: row.expiryDate ? row.expiryDate.toISOString() : null,
    batchNo: row.batchNo ?? null,
    notes: row.notes ?? null,
  };
}

function serializeMovement(row) {
  return {
    id: row.id,
    variantId: row.variantId,
    batchId: row.batchId,
    sku: row.variant?.sku ?? null,
    designName: row.variant?.design?.name ?? null,
    designCode: row.variant?.design?.designCode ?? null,
    sizeName: row.variant?.size?.name ?? null,
    colorName: row.variant?.color?.name ?? null,
    movementType: row.movementType,
    quantityDelta: row.quantityDelta,
    costStatus: row.costStatus,
    unitCostPaisa: row.unitCostPaisa !== null ? row.unitCostPaisa.toString() : null,
    unitCostDisplay:
      row.costStatus === 'KNOWN' && row.unitCostPaisa !== null
        ? formatPaisaToPkr(row.unitCostPaisa)
        : 'Unknown',
    reason: row.reason,
    referenceType: row.referenceType ?? null,
    referenceId: row.referenceId ?? null,
    actorId: row.actorId,
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
  };
}

const receiveStockSchema = z.object({
  variantId: z.string().trim().min(1, 'Variant is required'),
  quantity: z.number().int().positive('Quantity must be a positive whole number').max(MAX_QTY_BASE),
  costUnknown: z.boolean().optional().default(false),
  costPerUnitPkr: z.string().max(40).nullable().optional(),
  sourceRef: z.string().trim().max(120).optional(),
  expiryDate: z.string().trim().max(40).nullable().optional(),
  batchNo: z.string().trim().max(60).nullable().optional(),
  notes: z.string().trim().max(300).optional(),
});

async function receiveStock(prisma, input, actor) {
  const validActor = requireActor(actor);
  const parsed = receiveStockSchema.parse(input);
  const cost = resolveCostInput(parsed);
  let parsedExpiryDate = null;
  if (parsed.expiryDate && parsed.expiryDate.trim() !== '') {
    const d = new Date(parsed.expiryDate);
    if (Number.isNaN(d.getTime())) {
      throw new AppError('VALIDATION_ERROR', 'Invalid expiry date format.');
    }
    parsedExpiryDate = d;
  }

  return runStockTxWithRetry(() =>
    prisma.$transaction(async (tx) => {
      const variant = await requireActiveVariant(tx, parsed.variantId);
      const { batch, movement } = await createBatchWithMovement(tx, {
        variantId: variant.id,
        sourceType: 'STOCK_RECEIVED',
        movementType: 'STOCK_RECEIVED',
        quantity: parsed.quantity,
        costStatus: cost.costStatus,
        costPerUnitPaisa: cost.costPerUnitPaisa,
        reason: parsed.sourceRef ? `Stock received (${parsed.sourceRef})` : 'Manual stock receipt',
        sourceRef: parsed.sourceRef,
        referenceType: 'MANUAL_STOCK_IN',
        expiryDate: parsedExpiryDate,
        batchNo: parsed.batchNo?.trim() || null,
        notes: parsed.notes,
        actor: validActor,
      });

      await recordAudit(tx, {
        actorId: validActor.actorId,
        actorName: validActor.actorName,
        action: 'INVENTORY_STOCK_RECEIVED',
        entityType: 'StockBatch',
        entityId: batch.id,
        after: {
          batchId: batch.id,
          movementId: movement.id,
          variantId: variant.id,
          sku: variant.sku,
          quantity: parsed.quantity,
          costStatus: cost.costStatus,
          costPerUnitPaisa: cost.costPerUnitPaisa !== null ? cost.costPerUnitPaisa.toString() : null,
        },
      });

      return {
        batch: serializeBatch(batch),
        movement: serializeMovement(movement),
      };
    }),
  );
}

const adjustStockSchema = z.object({
  variantId: z.string().trim().min(1, 'Variant is required'),
  direction: z.enum(['IN', 'OUT']),
  quantity: z.number().int().positive('Quantity must be a positive whole number').max(MAX_QTY_BASE),
  costUnknown: z.boolean().optional().default(false),
  costPerUnitPkr: z.string().max(40).nullable().optional(),
  reason: z.string().trim().min(1, 'Audit reason is required for stock adjustments').max(250),
});

async function adjustStock(prisma, input, actor) {
  const validActor = requireActor(actor);
  const parsed = adjustStockSchema.parse(input);
  const cost = parsed.direction === 'IN' ? resolveCostInput(parsed) : null;

  return runStockTxWithRetry(() =>
    prisma.$transaction(async (tx) => {
      const variant = await requireActiveVariant(tx, parsed.variantId);

      if (parsed.direction === 'IN') {
        const { batch, movement } = await createBatchWithMovement(tx, {
          variantId: variant.id,
          sourceType: 'ADJUSTMENT_IN',
          movementType: 'STOCK_ADJUSTMENT_IN',
          quantity: parsed.quantity,
          costStatus: cost.costStatus,
          costPerUnitPaisa: cost.costPerUnitPaisa,
          reason: parsed.reason,
          referenceType: 'ADJUSTMENT',
          actor: validActor,
        });

        await recordAudit(tx, {
          actorId: validActor.actorId,
          actorName: validActor.actorName,
          action: 'INVENTORY_ADJUSTMENT_IN',
          entityType: 'StockMovement',
          entityId: movement.id,
          after: {
            variantId: variant.id,
            sku: variant.sku,
            batchId: batch.id,
            quantityDelta: parsed.quantity,
            costStatus: cost.costStatus,
            reason: parsed.reason,
          },
        });

        return {
          direction: 'IN',
          quantity: parsed.quantity,
          batch: serializeBatch(batch),
          movements: [serializeMovement(movement)],
        };
      }

      const fifoResult = await consumeStockFifo(tx, {
        variantId: variant.id,
        quantity: parsed.quantity,
        movementType: 'STOCK_ADJUSTMENT_OUT',
        reason: parsed.reason,
        referenceType: 'ADJUSTMENT',
        actor: validActor,
      });

      await recordAudit(tx, {
        actorId: validActor.actorId,
        actorName: validActor.actorName,
        action: 'INVENTORY_ADJUSTMENT_OUT',
        entityType: 'ProductVariant',
        entityId: variant.id,
        after: {
          variantId: variant.id,
          sku: variant.sku,
          quantityDelta: -parsed.quantity,
          reason: parsed.reason,
          consumedSlices: fifoResult.consumedSlices,
        },
      });

      return {
        direction: 'OUT',
        quantity: parsed.quantity,
        consumedSlices: fifoResult.consumedSlices,
        knownCostTotalPaisa: fifoResult.knownCostTotalPaisa.toString(),
        unknownCostUnits: fifoResult.unknownCostUnits,
      };
    }),
  );
}

const updateThresholdSchema = z.object({
  variantId: z.string().trim().min(1),
  lowStockThreshold: z.number().int().min(0).max(10000).nullable(),
});

async function updateVariantThreshold(prisma, input, actor) {
  const validActor = requireActor(actor);
  const parsed = updateThresholdSchema.parse(input);

  return runStockTxWithRetry(() =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.productVariant.findUnique({
        where: { id: parsed.variantId },
        select: { id: true, sku: true, lowStockThreshold: true },
      });
      if (!existing) {
        throw new AppError('NOT_FOUND', 'Product variant was not found.');
      }

      const updated = await tx.productVariant.update({
        where: { id: existing.id },
        data: { lowStockThreshold: parsed.lowStockThreshold },
        select: { id: true, sku: true, lowStockThreshold: true },
      });

      await recordAudit(tx, {
        actorId: validActor.actorId,
        actorName: validActor.actorName,
        action: 'INVENTORY_THRESHOLD_UPDATE',
        entityType: 'ProductVariant',
        entityId: updated.id,
        before: { lowStockThreshold: existing.lowStockThreshold },
        after: { lowStockThreshold: updated.lowStockThreshold },
        metadata: { sku: updated.sku },
      });

      return updated;
    }),
  );
}

const listInventorySchema = z.object({
  limit: z.number().int().min(1).max(100).optional().default(25),
  cursor: z
    .object({
      createdAt: z.string().datetime(),
      id: z.string().min(1),
    })
    .nullable()
    .optional(),
  search: z.string().trim().max(120).optional(),
  designId: z.string().trim().min(1).optional(),
  sizeId: z.string().trim().min(1).optional(),
  colorId: z.string().trim().min(1).optional(),
  stockFilter: z.enum(['all', 'in_stock', 'low_stock', 'out_of_stock']).optional().default('all'),
  includeInactive: z.boolean().optional().default(false),
});

/**
 * Lists live inventory per variant with keyset cursor pagination (50,000+ scalable).
 * Available stock and valuation are derived directly from StockBatch.remainingQty.
 */
async function listInventory(prisma, input = {}) {
  const parsed = listInventorySchema.parse(input);
  const globalThreshold = await getGlobalLowStockThreshold(prisma);
  const limit = parsed.limit;

  const whereParts = [];
  const params = [globalThreshold];

  if (!parsed.includeInactive) {
    whereParts.push('pv."isActive" = 1 AND pd."isActive" = 1');
  }
  if (parsed.designId) {
    whereParts.push('pv."designId" = ?');
    params.push(parsed.designId);
  }
  if (parsed.sizeId) {
    whereParts.push('pv."sizeId" = ?');
    params.push(parsed.sizeId);
  }
  if (parsed.colorId) {
    whereParts.push('pv."colorId" = ?');
    params.push(parsed.colorId);
  }
  if (parsed.search) {
    const like = `%${parsed.search}%`;
    whereParts.push(
      `(pv."sku" LIKE ? OR pd."designCode" LIKE ? OR pd."name" LIKE ? OR pd."brand" LIKE ? OR EXISTS (SELECT 1 FROM "Barcode" bc WHERE bc."variantId" = pv."id" AND bc."isActive" = 1 AND (bc."code" LIKE ? OR bc."reason" LIKE ?)))`,
    );
    params.push(like, like, like, like, like, like);
  }
  if (parsed.cursor) {
    const cursorMs = new Date(parsed.cursor.createdAt).getTime();
    whereParts.push(
      '(pv."createdAt" < ? OR (pv."createdAt" = ? AND pv."id" < ?))',
    );
    params.push(cursorMs, cursorMs, parsed.cursor.id);
  }

  if (parsed.stockFilter === 'in_stock') {
    whereParts.push('COALESCE(agg."availableQty", 0) > 0');
  } else if (parsed.stockFilter === 'out_of_stock') {
    whereParts.push('COALESCE(agg."availableQty", 0) = 0');
  } else if (parsed.stockFilter === 'low_stock') {
    whereParts.push(
      'COALESCE(agg."availableQty", 0) <= (COALESCE(pv."lowStockThreshold", ?) * CASE WHEN pv."allowDecimalQty" = 1 THEN 1000 ELSE 1 END)',
    );
    params.push(globalThreshold);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const orderSql = parsed.search
    ? 'ORDER BY CASE WHEN EXISTS (SELECT 1 FROM "Barcode" bc WHERE bc."variantId" = pv."id" AND bc."isActive" = 1 AND LOWER(bc."code") = LOWER(?)) THEN 0 WHEN LOWER(pd."designCode") = LOWER(?) THEN 1 WHEN EXISTS (SELECT 1 FROM "Barcode" bc WHERE bc."variantId" = pv."id" AND bc."isActive" = 1 AND LOWER(bc."code") LIKE LOWER(?)) THEN 2 WHEN LOWER(pd."designCode") LIKE LOWER(?) THEN 3 WHEN LOWER(pd."name") LIKE LOWER(?) THEN 4 ELSE 5 END, pv."createdAt" DESC, pv."id" DESC'
    : 'ORDER BY pv."createdAt" DESC, pv."id" DESC';
  if (parsed.search) {
    params.push(
      parsed.search,
      parsed.search,
      `${parsed.search}%`,
      `${parsed.search}%`,
      `${parsed.search}%`,
    );
  }
  params.push(limit + 1);

  const sql = `
    SELECT
      pv."id" AS "id",
      pv."sku" AS "sku",
      pv."sellingPricePaisa" AS "sellingPricePaisa",
      pv."lowStockThreshold" AS "customThreshold",
      COALESCE(pv."lowStockThreshold", ?) AS "effectiveThreshold",
      pv."unitType" AS "unitType",
      pv."allowDecimalQty" AS "allowDecimalQty",
      pv."isQuickTap" AS "isQuickTap",
      pv."quickTapOrder" AS "quickTapOrder",
      pv."packSizeBase" AS "packSizeBase",
      pv."packUnitLabel" AS "packUnitLabel",
      pv."isActive" AS "isActive",
      pv."createdAt" AS "createdAt",
      pd."id" AS "designId",
      pd."designCode" AS "designCode",
      pd."name" AS "designName",
      pd."brand" AS "brand",
      pd."description" AS "designDescription",
      pd."fabric" AS "designFabric",
      pd."season" AS "designSeason",
      so."name" AS "sizeName",
      so."code" AS "sizeCode",
      co."name" AS "colorName",
      co."code" AS "colorCode",
      co."hexCode" AS "colorHex",
      COALESCE(agg."availableQty", 0) AS "availableQty",
      CASE
        WHEN pv."allowDecimalQty" = 1 THEN (COALESCE(agg."knownCostValueRaw", 0) + 500) / 1000
        ELSE COALESCE(agg."knownCostValueRaw", 0)
      END AS "knownCostValuePaisa",
      COALESCE(agg."unknownCostUnits", 0) AS "unknownCostUnits",
      COALESCE(agg."activeBatchCount", 0) AS "activeBatchCount",
      agg."nearestExpiryAt" AS "nearestExpiryAt",
      (SELECT bc."reason" FROM "Barcode" bc WHERE bc."variantId" = pv."id" AND bc."isActive" = 1 AND UPPER(bc."reason") LIKE 'BOX:%' LIMIT 1) AS "boxBarcodeReason"
    FROM "ProductVariant" pv
    JOIN "ProductDesign" pd ON pd."id" = pv."designId"
    JOIN "SizeOption" so ON so."id" = pv."sizeId"
    JOIN "ColorOption" co ON co."id" = pv."colorId"
    LEFT JOIN (
      SELECT
        "variantId",
        SUM("remainingQty") AS "availableQty",
        SUM(CASE WHEN "costStatus" = 'KNOWN' THEN "remainingQty" * "costPerUnitPaisa" ELSE 0 END) AS "knownCostValueRaw",
        SUM(CASE WHEN "costStatus" = 'UNKNOWN' THEN "remainingQty" ELSE 0 END) AS "unknownCostUnits",
        COUNT(*) AS "activeBatchCount",
        MIN(CASE WHEN "expiryDate" IS NOT NULL THEN "expiryDate" END) AS "nearestExpiryAt"
      FROM "StockBatch"
      WHERE "remainingQty" > 0
      GROUP BY "variantId"
    ) agg ON agg."variantId" = pv."id"
    ${whereSql}
    ${orderSql}
    LIMIT ?
  `;

  const rows = await prisma.$queryRawUnsafe(sql, ...params);
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  const items = pageRows.map((r) => {
    const rawAvailableQty = Number(r.availableQty ?? 0);
    const negMatch = /^NEG_STOCK:(\d+)$/i.exec(String(r.designSeason || '').trim());
    const negShortfall = negMatch?.[1] ? Number(negMatch[1]) : 0;
    const availableQty = rawAvailableQty - (Number.isInteger(negShortfall) && negShortfall > 0 ? negShortfall : 0);
    const effectiveThreshold = Number(r.effectiveThreshold ?? globalThreshold);
    const unitType = r.unitType || 'PCS';
    const allowDecimalQty = Boolean(r.allowDecimalQty);
    const qtyScale = allowDecimalQty ? 1000 : 1;
    const knownCostValuePaisa = BigInt(r.knownCostValuePaisa ?? 0);
    const unknownCostUnits = Number(r.unknownCostUnits ?? 0);
    const knownQty = Math.max(0, rawAvailableQty - unknownCostUnits);
    const defCostMatch = /^DEFAULT_COST:(\d+)$/i.exec(String(r.designFabric || '').trim());
    const defCostPaisa = defCostMatch?.[1] ? BigInt(defCostMatch[1]) : null;
    const unitCostPaisa =
      knownQty > 0
        ? (knownCostValuePaisa * BigInt(qtyScale) + BigInt(knownQty) / 2n) / BigInt(knownQty)
        : defCostPaisa;
    const toIsoSafe = (val) => {
      if (val === null || val === undefined || val === '') return null;
      if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
      if (typeof val === 'number' || typeof val === 'bigint') {
        const d = new Date(Number(val));
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
      }
      const str = String(val).trim();
      const d = /^\d+$/.test(str) ? new Date(Number(str)) : new Date(str);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };
    const createdAtIso = toIsoSafe(r.createdAt) ?? new Date(0).toISOString();
    const nearestExpiryAt = toIsoSafe(r.nearestExpiryAt);
    const boxPriceMatch = /^BOX:(\d+)$/i.exec(String(r.boxBarcodeReason || '').trim());
    const packPriceMatch = /^PACK_PRICE:(\d+)$/i.exec(String(r.designDescription || '').trim());
    const boxPricePaisa = boxPriceMatch?.[1] || packPriceMatch?.[1] || null;

    return {
      id: r.id,
      sku: r.sku,
      sellingPricePaisa: BigInt(r.sellingPricePaisa).toString(),
      sellingPricePkr: formatPaisaToPkr(BigInt(r.sellingPricePaisa)),
      unitCostPaisa: unitCostPaisa !== null ? unitCostPaisa.toString() : null,
      unitCostDisplay: unitCostPaisa !== null ? formatPaisaToPkr(unitCostPaisa) : 'Unknown',
      customThreshold: r.customThreshold !== null && r.customThreshold !== undefined ? Number(r.customThreshold) : null,
      effectiveThreshold,
      isLowStock: availableQty <= effectiveThreshold * qtyScale,
      unitType,
      unitLabel: getUnitLabel(unitType),
      allowDecimalQty,
      qtyScale,
      isQuickTap: Boolean(r.isQuickTap),
      quickTapOrder: Number(r.quickTapOrder ?? 0),
      packSizeBase: r.packSizeBase !== null && r.packSizeBase !== undefined ? Number(r.packSizeBase) : null,
      packUnitLabel: r.packUnitLabel ?? null,
      boxPricePaisa,
      isActive: Boolean(r.isActive),
      designId: r.designId,
      designCode: r.designCode,
      designName: r.designName,
      brand: r.brand ?? null,
      sizeName: r.sizeName,
      sizeCode: r.sizeCode,
      colorName: r.colorName,
      colorCode: r.colorCode,
      colorHex: r.colorHex ?? null,
      availableQty,
      availableQtyDisplay: formatQtyDisplay(availableQty, qtyScale, unitType),
      knownCostValuePaisa: knownCostValuePaisa.toString(),
      knownCostValuePkr: formatPaisaToPkr(knownCostValuePaisa),
      unknownCostUnits,
      activeBatchCount: Number(r.activeBatchCount ?? 0),
      nearestExpiryAt,
      createdAt: createdAtIso,
    };
  });

  const last = items[items.length - 1];
  return {
    globalDefaultThreshold: globalThreshold,
    items,
    nextCursor: hasMore && last ? { createdAt: last.createdAt, id: last.id } : null,
  };
}

const listVariantBatchesSchema = z.object({
  variantId: z.string().trim().min(1),
});

async function listVariantBatches(prisma, input) {
  const parsed = listVariantBatchesSchema.parse(input);
  const globalThreshold = await getGlobalLowStockThreshold(prisma);

  const variant = await prisma.productVariant.findUnique({
    where: { id: parsed.variantId },
    include: {
      design: { select: { designCode: true, name: true } },
      size: { select: { name: true, code: true } },
      color: { select: { name: true, code: true } },
    },
  });
  if (!variant) {
    throw new AppError('NOT_FOUND', 'Product variant was not found.');
  }

  const batches = await prisma.stockBatch.findMany({
    where: { variantId: variant.id },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
  });

  return {
    variantId: variant.id,
    sku: variant.sku,
    designCode: variant.design.designCode,
    designName: variant.design.name,
    sizeName: variant.size.name,
    colorName: variant.color.name,
    customThreshold: variant.lowStockThreshold,
    effectiveThreshold: variant.lowStockThreshold ?? globalThreshold,
    globalDefaultThreshold: globalThreshold,
    batches: batches.map(serializeBatch),
  };
}

const listMovementsSchema = z.object({
  limit: z.number().int().min(1).max(100).optional().default(30),
  cursor: z
    .object({
      createdAt: z.string().datetime(),
      id: z.string().min(1),
    })
    .nullable()
    .optional(),
  variantId: z.string().trim().min(1).optional(),
  movementType: z.enum(MOVEMENT_TYPES).optional(),
});

async function listStockMovements(prisma, input = {}) {
  const parsed = listMovementsSchema.parse(input);
  const limit = parsed.limit;

  const where = {
    ...(parsed.variantId ? { variantId: parsed.variantId } : {}),
    ...(parsed.movementType ? { movementType: parsed.movementType } : {}),
    ...(parsed.cursor
      ? {
          OR: [
            { createdAt: { lt: new Date(parsed.cursor.createdAt) } },
            {
              createdAt: new Date(parsed.cursor.createdAt),
              id: { lt: parsed.cursor.id },
            },
          ],
        }
      : {}),
  };

  const rows = await prisma.stockMovement.findMany({
    where,
    include: {
      variant: {
        select: {
          sku: true,
          design: { select: { name: true, designCode: true } },
          size: { select: { name: true } },
          color: { select: { name: true } },
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(serializeMovement);
  const last = items[items.length - 1];

  return {
    items,
    nextCursor: hasMore && last ? { createdAt: last.createdAt, id: last.id } : null,
  };
}

/**
 * Service-level stock integrity verification.
 * Verifies SUM(StockBatch.remainingQty) === SUM(StockMovement.quantityDelta)
 * per variant and globally.
 *
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {{ variantId?: string }} [input]
 */
async function verifyStockIntegrity(prisma, input = {}) {
  const variantFilter = input?.variantId ? 'WHERE pv."id" = ?' : '';
  const params = input?.variantId ? [input.variantId] : [];

  const rows = await prisma.$queryRawUnsafe(
    `
    SELECT
      pv."id" AS "variantId",
      pv."sku" AS "sku",
      COALESCE(b."batchRemaining", 0) AS "batchRemaining",
      COALESCE(m."movementNet", 0) AS "movementNet"
    FROM "ProductVariant" pv
    LEFT JOIN (
      SELECT "variantId", SUM("remainingQty") AS "batchRemaining"
      FROM "StockBatch"
      GROUP BY "variantId"
    ) b ON b."variantId" = pv."id"
    LEFT JOIN (
      SELECT "variantId", SUM("quantityDelta") AS "movementNet"
      FROM "StockMovement"
      GROUP BY "variantId"
    ) m ON m."variantId" = pv."id"
    ${variantFilter}
    `,
    ...params,
  );

  let globalBatchRemaining = 0;
  let globalMovementNet = 0;
  const discrepancies = [];

  for (const r of rows) {
    const batchRemaining = Number(r.batchRemaining ?? 0);
    const movementNet = Number(r.movementNet ?? 0);
    globalBatchRemaining += batchRemaining;
    globalMovementNet += movementNet;

    if (batchRemaining !== movementNet) {
      discrepancies.push({
        variantId: r.variantId,
        sku: r.sku,
        batchRemaining,
        movementNet,
        delta: batchRemaining - movementNet,
      });
    }
  }

  return {
    ok: discrepancies.length === 0 && globalBatchRemaining === globalMovementNet,
    checkedVariants: rows.length,
    globalBatchRemaining,
    globalMovementNet,
    discrepancies,
  };
}

const listExpiryAlertsSchema = z.object({
  status: z.enum(['ALL', 'EXPIRED', 'EXPIRING_SOON', 'ALERT_ONLY']).optional().default('ALL'),
  warningDays: z.number().int().min(1).max(365).optional(),
  search: z.string().trim().max(120).optional(),
});

async function getExpiryWarningDays(db) {
  const setting = await db.appSetting.findUnique({
    where: { key: 'inventory.expiryWarningDays' },
    select: { value: true },
  });
  const parsed = Number(setting?.value ?? 30);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
    return 30;
  }
  return parsed;
}

/**
 * Lists all remaining stock batches with an expiry date, classified into
 * EXPIRED, EXPIRING_SOON (within warningDays), and OK.
 */
async function listExpiryAlerts(prisma, input = {}, opts = {}) {
  const parsed = listExpiryAlertsSchema.parse(input ?? {});
  const warningDays = parsed.warningDays ?? (await getExpiryWarningDays(prisma));
  const now = opts.now instanceof Date ? opts.now : new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const warningCutoff = new Date(startOfToday.getTime() + warningDays * 24 * 60 * 60 * 1000);

  const batches = await prisma.stockBatch.findMany({
    where: {
      remainingQty: { gt: 0 },
      expiryDate: { not: null },
      variant: {
        isActive: true,
        design: { isActive: true },
      },
    },
    include: {
      variant: {
        include: {
          design: {
            select: {
              id: true,
              name: true,
              designCode: true,
              brand: true,
              category: { select: { name: true } },
            },
          },
        },
      },
    },
    orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }],
  });

  const searchTerm = parsed.search?.toLowerCase() ?? '';
  let expiredCount = 0;
  let expiringSoonCount = 0;
  let expiredValuePaisa = 0n;
  let expiringSoonValuePaisa = 0n;
  const items = [];

  for (const b of batches) {
    const expiry = b.expiryDate;
    if (!expiry) continue;

    const unitType = b.variant.unitType || 'PCS';
    const qtyScale = getQtyScale(b.variant);
    const msDiff = expiry.getTime() - startOfToday.getTime();
    const daysRemaining = Math.floor(msDiff / (24 * 60 * 60 * 1000));

    let expiryStatus = 'OK';
    if (expiry < startOfToday) {
      expiryStatus = 'EXPIRED';
    } else if (expiry <= warningCutoff) {
      expiryStatus = 'EXPIRING_SOON';
    }

    const batchCostPaisa =
      b.costStatus === 'KNOWN' && b.costPerUnitPaisa !== null
        ? computeScaledAmountPaisa(b.remainingQty, b.costPerUnitPaisa, qtyScale)
        : 0n;

    if (expiryStatus === 'EXPIRED') {
      expiredCount += 1;
      expiredValuePaisa += batchCostPaisa;
    } else if (expiryStatus === 'EXPIRING_SOON') {
      expiringSoonCount += 1;
      expiringSoonValuePaisa += batchCostPaisa;
    }

    if (parsed.status === 'EXPIRED' && expiryStatus !== 'EXPIRED') continue;
    if (parsed.status === 'EXPIRING_SOON' && expiryStatus !== 'EXPIRING_SOON') continue;
    if (parsed.status === 'ALERT_ONLY' && expiryStatus === 'OK') continue;

    if (searchTerm) {
      const hay = `${b.variant.design.name} ${b.variant.design.brand || ''} ${b.variant.sku} ${b.batchNo || ''} ${b.sourceRef || ''}`.toLowerCase();
      if (!hay.includes(searchTerm)) continue;
    }

    items.push({
      batchId: b.id,
      variantId: b.variantId,
      sku: b.variant.sku,
      productName: b.variant.design.name,
      brand: b.variant.design.brand ?? null,
      categoryName: b.variant.design.category?.name ?? '',
      unitType,
      unitLabel: getUnitLabel(unitType),
      qtyScale,
      remainingQty: b.remainingQty,
      remainingQtyDisplay: formatQtyDisplay(b.remainingQty, qtyScale, unitType),
      costStatus: b.costStatus,
      batchCostPaisa: batchCostPaisa.toString(),
      batchCostDisplay: b.costStatus === 'KNOWN' ? formatPaisaToPkr(batchCostPaisa) : 'Unknown',
      expiryDate: expiry.toISOString(),
      batchNo: b.batchNo ?? null,
      sourceRef: b.sourceRef ?? null,
      daysRemaining,
      expiryStatus,
    });
  }

  return {
    warningDays,
    expiredCount,
    expiringSoonCount,
    totalTrackedCount: batches.length,
    expiredValuePaisa: expiredValuePaisa.toString(),
    expiredValueDisplay: formatPaisaToPkr(expiredValuePaisa),
    expiringSoonValuePaisa: expiringSoonValuePaisa.toString(),
    expiringSoonValueDisplay: formatPaisaToPkr(expiringSoonValuePaisa),
    items,
  };
}

module.exports = {
  BATCH_SOURCE_TYPES,
  MOVEMENT_TYPES,
  DEFAULT_LOW_STOCK_THRESHOLD,
  requireActor,
  runStockTxWithRetry,
  getGlobalLowStockThreshold,
  resolveCostInput,
  createBatchWithMovement,
  consumeStockFifo,
  receiveStock,
  adjustStock,
  updateVariantThreshold,
  listInventory,
  listVariantBatches,
  listStockMovements,
  listExpiryAlerts,
  verifyStockIntegrity,
};
