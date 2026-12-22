const { z } = require('zod');
const { AppError } = require('../utils/errors.cjs');
const { formatPaisaToPkr } = require('../utils/currency.cjs');

async function allocateHoldNo(tx) {
  await tx.$executeRawUnsafe(
    'INSERT OR IGNORE INTO "DocumentSequence" ("name", "nextValue") VALUES (\'HELD_SALE\', 0);',
  );
  const rows = await tx.$queryRawUnsafe(
    'UPDATE "DocumentSequence" SET "nextValue" = "nextValue" + 1 WHERE "name" = \'HELD_SALE\' RETURNING "nextValue";',
  );
  const seq = Number(rows?.[0]?.nextValue ?? 0);
  if (!Number.isInteger(seq) || seq < 1) {
    throw new AppError('INTERNAL_ERROR', 'Failed to allocate held bill number.');
  }
  return `HOLD-${String(seq).padStart(4, '0')}`;
}

function serializeHeldSale(row) {
  let items = [];
  try {
    items = JSON.parse(row.itemsJson);
  } catch {
    items = [];
  }
  return {
    id: row.id,
    holdNo: row.holdNo,
    label: row.label ?? null,
    customerId: row.customerId ?? null,
    customerName: row.customerName ?? null,
    items,
    invoiceDiscountPkr: row.invoiceDiscountPkr ?? '',
    notes: row.notes ?? null,
    itemCount: row.itemCount,
    subtotalPaisa: row.subtotalPaisa.toString(),
    subtotalDisplay: formatPaisaToPkr(row.subtotalPaisa),
    actorId: row.actorId,
    actorName: row.actorName,
    createdAt: row.createdAt.toISOString(),
  };
}

const parkHeldSaleSchema = z.object({
  label: z.string().trim().max(80).nullable().optional(),
  customerId: z.string().trim().max(80).nullable().optional(),
  customerName: z.string().trim().max(120).nullable().optional(),
  items: z.array(z.record(z.string(), z.unknown())).min(1, 'Cannot park an empty cart.').max(200),
  invoiceDiscountPkr: z.string().trim().max(40).optional().default(''),
  notes: z.string().trim().max(300).nullable().optional(),
  subtotalPaisa: z.string().regex(/^\d+$/, 'Subtotal must be non-negative paisa').optional().default('0'),
});

async function parkHeldSale(prisma, input, actor) {
  const parsed = parkHeldSaleSchema.parse(input);
  const subtotalPaisa = BigInt(parsed.subtotalPaisa);

  const created = await prisma.$transaction(async (tx) => {
    const holdNo = await allocateHoldNo(tx);
    return tx.heldSale.create({
      data: {
        holdNo,
        label: parsed.label?.trim() || null,
        customerId: parsed.customerId?.trim() || null,
        customerName: parsed.customerName?.trim() || null,
        itemsJson: JSON.stringify(parsed.items),
        invoiceDiscountPkr: parsed.invoiceDiscountPkr ?? '',
        notes: parsed.notes?.trim() || null,
        itemCount: parsed.items.length,
        subtotalPaisa,
        actorId: actor?.actorId ?? 'owner',
        actorName: actor?.actorName ?? 'Shop Owner',
      },
    });
  });

  return serializeHeldSale(created);
}

async function listHeldSales(prisma) {
  const rows = await prisma.heldSale.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
  });
  return rows.map(serializeHeldSale);
}

const deleteHeldSaleSchema = z.object({
  id: z.string().trim().min(1),
});

async function deleteHeldSale(prisma, input) {
  const parsed = deleteHeldSaleSchema.parse(input);
  const existing = await prisma.heldSale.findUnique({ where: { id: parsed.id } });
  if (!existing) {
    throw new AppError('NOT_FOUND', 'Held bill was not found.');
  }
  await prisma.heldSale.delete({ where: { id: existing.id } });
  return { deleted: true, id: existing.id };
}

module.exports = {
  parkHeldSale,
  listHeldSales,
  deleteHeldSale,
};
