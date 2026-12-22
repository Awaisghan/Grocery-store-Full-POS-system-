const { AppError } = require('./errors.cjs');

const UNIT_TYPES = /** @type {const} */ (['PCS', 'KG', 'GRAM', 'LITER']);

const UNIT_META = {
  PCS: { unitType: 'PCS', label: 'pcs', allowDecimalQty: false, qtyScale: 1 },
  KG: { unitType: 'KG', label: 'kg', allowDecimalQty: true, qtyScale: 1000 },
  GRAM: { unitType: 'GRAM', label: 'g', allowDecimalQty: false, qtyScale: 1 },
  LITER: { unitType: 'LITER', label: 'liter', allowDecimalQty: true, qtyScale: 1000 },
};

const MAX_QTY_BASE = 100_000_000; // 100,000 kg/L or 100,000,000 pcs

function getUnitMeta(unitType) {
  const key = String(unitType || 'PCS').trim().toUpperCase();
  return UNIT_META[key] ?? UNIT_META.PCS;
}

function getQtyScale(variantLike) {
  if (!variantLike) return 1;
  if (variantLike.qtyScale === 1000 || variantLike.allowDecimalQty === true) {
    return 1000;
  }
  return 1;
}

function getUnitLabel(unitType) {
  return getUnitMeta(unitType).label;
}

/**
 * Parses a decimal or integer quantity string/number into an exact integer base value
 * (whole units when qtyScale === 1, milli-units/grams/ml when qtyScale === 1000).
 * Zero floating-point arithmetic.
 *
 * @param {string | number} raw
 * @param {1 | 1000} [qtyScale=1]
 * @param {{ allowZero?: boolean }} [opts]
 * @returns {number}
 */
function parseQtyInputToBase(raw, qtyScale = 1, opts = {}) {
  const allowZero = Boolean(opts.allowZero);
  if (qtyScale !== 1 && qtyScale !== 1000) {
    throw new AppError('VALIDATION_ERROR', `Invalid quantity scale: ${qtyScale}`);
  }

  const str = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim();
  if (!str) {
    throw new AppError('VALIDATION_ERROR', 'Quantity is required.');
  }

  if (qtyScale === 1) {
    if (!/^\d+$/.test(str)) {
      throw new AppError('VALIDATION_ERROR', 'Quantity must be a whole number for this unit.');
    }
    const val = Number(str);
    if (!Number.isSafeInteger(val) || (!allowZero && val <= 0) || val > MAX_QTY_BASE) {
      throw new AppError('VALIDATION_ERROR', 'Quantity is out of valid range.');
    }
    return val;
  }

  // qtyScale === 1000 (up to 3 decimal places, e.g. 0.5, 1.25, 0.125)
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(str);
  if (!match) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Decimal quantity must be a positive number with at most 3 decimal places (e.g. 0.5, 1.250).',
    );
  }

  const wholePart = Number(match[1]);
  const fracPart = Number((match[2] || '').padEnd(3, '0'));
  const base = wholePart * 1000 + fracPart;

  if (!Number.isSafeInteger(base) || (!allowZero && base <= 0) || base > MAX_QTY_BASE) {
    throw new AppError('VALIDATION_ERROR', 'Quantity is out of valid range.');
  }
  return base;
}

/**
 * Formats an integer base quantity to a clean human-readable number string (no unit).
 * Examples:
 *  - (5, 1) -> "5"
 *  - (1000, 1000) -> "1"
 *  - (500, 1000) -> "0.5"
 *  - (1250, 1000) -> "1.25"
 *  - (125, 1000) -> "0.125"
 */
function formatQtyNumber(qtyBase, qtyScale = 1) {
  const n = Number(qtyBase ?? 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(n));

  if (qtyScale !== 1000) {
    return `${sign}${abs}`;
  }

  const whole = Math.floor(abs / 1000);
  const rem = abs % 1000;
  if (rem === 0) {
    return `${sign}${whole}`;
  }
  const frac = String(rem).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${whole}.${frac}`;
}

/**
 * Formats an integer base quantity with its unit label (e.g. "1.25 kg", "5 pcs").
 */
function formatQtyDisplay(qtyBase, qtyScale = 1, unitType = 'PCS') {
  const label = getUnitLabel(unitType);
  return `${formatQtyNumber(qtyBase, qtyScale)} ${label}`;
}

/**
 * Computes exact BigInt paisa total for a base quantity and a per-full-unit rate in paisa.
 * Uses half-up integer rounding: (qtyBase * ratePaisa + floor(qtyScale / 2)) / qtyScale.
 * Matches the SQLite CHECK constraint identically.
 *
 * @param {number | bigint} qtyBase
 * @param {bigint} ratePerFullUnitPaisa
 * @param {1 | 1000} [qtyScale=1]
 * @returns {bigint}
 */
function computeScaledAmountPaisa(qtyBase, ratePerFullUnitPaisa, qtyScale = 1) {
  const q = BigInt(qtyBase);
  const rate = BigInt(ratePerFullUnitPaisa);
  if (qtyScale === 1) {
    return q * rate;
  }
  if (qtyScale === 1000) {
    return (q * rate + 500n) / 1000n;
  }
  throw new AppError('VALIDATION_ERROR', `Invalid quantity scale: ${qtyScale}`);
}

/**
 * Computes the exact integer milli-unit quantity for a target rupee/paisa amount
 * (e.g. "Rs. 200 of Sugar @ Rs. 160/kg" -> 1250 grams = 1.25 kg).
 *
 * @param {bigint} targetPaisa
 * @param {bigint} pricePerUnitPaisa
 * @param {1 | 1000} [qtyScale=1000]
 * @returns {{ qtyBase: number, actualLineTotalPaisa: bigint }}
 */
function computeAmountToWeightBase(targetPaisa, pricePerUnitPaisa, qtyScale = 1000) {
  const target = BigInt(targetPaisa);
  const price = BigInt(pricePerUnitPaisa);
  if (target <= 0n) {
    throw new AppError('VALIDATION_ERROR', 'Target amount must be greater than Rs. 0.');
  }
  if (price <= 0n) {
    throw new AppError('VALIDATION_ERROR', 'Unit price must be greater than Rs. 0.');
  }
  const scale = BigInt(qtyScale);
  const rawBase = (target * scale + price / 2n) / price;
  const qtyBase = Number(rawBase < 1n ? 1n : rawBase);
  if (!Number.isSafeInteger(qtyBase) || qtyBase > MAX_QTY_BASE) {
    throw new AppError('VALIDATION_ERROR', 'Calculated quantity is out of valid range.');
  }
  const actualLineTotalPaisa = computeScaledAmountPaisa(qtyBase, price, qtyScale);
  return { qtyBase, actualLineTotalPaisa };
}

/**
 * Converts a Carton/Bori/Pack purchase entry into base quantity & per-full-unit cost.
 * Example: 5 Cartons x 24 pcs @ Rs. 2,400/carton -> totalQtyBase = 120, unitCostPaisa = 10000n (Rs. 100/pc).
 * Example: 2 Boris x 50 kg (50000g) @ Rs. 7,500/bori -> totalQtyBase = 100000, unitCostPaisa = 15000n (Rs. 150/kg).
 *
 * @param {{ packCount: number, packSizeBase: number, packCostPaisa: bigint, qtyScale: 1 | 1000 }} params
 */
function computePackConversion({ packCount, packSizeBase, packCostPaisa, qtyScale = 1 }) {
  if (!Number.isInteger(packCount) || packCount <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Pack/Carton count must be a positive whole number.');
  }
  if (!Number.isInteger(packSizeBase) || packSizeBase <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Pack/Carton size must be greater than zero.');
  }
  const packCost = BigInt(packCostPaisa);
  if (packCost < 0n) {
    throw new AppError('VALIDATION_ERROR', 'Pack/Carton cost cannot be negative.');
  }

  const totalQtyBase = packCount * packSizeBase;
  if (!Number.isSafeInteger(totalQtyBase) || totalQtyBase > MAX_QTY_BASE) {
    throw new AppError('VALIDATION_ERROR', 'Converted purchase quantity exceeds maximum limit.');
  }

  const scale = BigInt(qtyScale);
  const sizeBig = BigInt(packSizeBase);
  const unitCostPaisa = (packCost * scale + sizeBig / 2n) / sizeBig;
  const lineGrossPaisa = computeScaledAmountPaisa(totalQtyBase, unitCostPaisa, qtyScale);

  return {
    totalQtyBase,
    unitCostPaisa,
    lineGrossPaisa,
  };
}

module.exports = {
  UNIT_TYPES,
  UNIT_META,
  MAX_QTY_BASE,
  getUnitMeta,
  getQtyScale,
  getUnitLabel,
  parseQtyInputToBase,
  formatQtyNumber,
  formatQtyDisplay,
  computeScaledAmountPaisa,
  computeAmountToWeightBase,
  computePackConversion,
};
