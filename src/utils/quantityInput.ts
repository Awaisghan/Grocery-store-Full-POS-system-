export type GroceryUnitType = 'PCS' | 'KG' | 'GRAM' | 'LITER';

export interface UnitMeta {
  unitType: GroceryUnitType;
  label: string;
  allowDecimalQty: boolean;
  qtyScale: 1 | 1000;
}

export const UNIT_META: Record<GroceryUnitType, UnitMeta> = {
  PCS: { unitType: 'PCS', label: 'pcs', allowDecimalQty: false, qtyScale: 1 },
  KG: { unitType: 'KG', label: 'kg', allowDecimalQty: true, qtyScale: 1000 },
  GRAM: { unitType: 'GRAM', label: 'g', allowDecimalQty: false, qtyScale: 1 },
  LITER: { unitType: 'LITER', label: 'liter', allowDecimalQty: true, qtyScale: 1000 },
};

export function getUnitMeta(unitType?: string | null): UnitMeta {
  const key = (unitType || 'PCS').trim().toUpperCase() as GroceryUnitType;
  return UNIT_META[key] ?? UNIT_META.PCS;
}

export function formatQtyNumber(qtyBase: number, qtyScale: 1 | 1000 = 1): string {
  const sign = qtyBase < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(qtyBase));
  if (qtyScale !== 1000) {
    return `${sign}${abs}`;
  }
  const whole = Math.floor(abs / 1000);
  const rem = abs % 1000;
  if (rem === 0) return `${sign}${whole}`;
  const frac = String(rem).padStart(3, '0').replace(/0+$/, '');
  return `${sign}${whole}.${frac}`;
}

export function formatQtyDisplay(
  qtyBase: number,
  qtyScale: 1 | 1000 = 1,
  unitType: string = 'PCS',
): string {
  const { label } = getUnitMeta(unitType);
  return `${formatQtyNumber(qtyBase, qtyScale)} ${label}`;
}

export function tryParseQtyInputToBase(raw: string, qtyScale: 1 | 1000 = 1): number | null {
  const str = raw.trim();
  if (!str) return null;
  if (qtyScale === 1) {
    if (!/^\d+$/.test(str)) return null;
    const val = Number(str);
    return Number.isSafeInteger(val) && val > 0 ? val : null;
  }
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(str);
  if (!match) return null;
  const whole = Number(match[1]);
  const frac = Number((match[2] || '').padEnd(3, '0'));
  const base = whole * 1000 + frac;
  return Number.isSafeInteger(base) && base > 0 ? base : null;
}

export function computeScaledAmountPaisa(
  qtyBase: number,
  ratePerFullUnitPaisa: bigint,
  qtyScale: 1 | 1000 = 1,
): bigint {
  const q = BigInt(qtyBase);
  if (qtyScale === 1) return q * ratePerFullUnitPaisa;
  return (q * ratePerFullUnitPaisa + 500n) / 1000n;
}

export function computeAmountToWeightBase(
  targetPaisa: bigint,
  pricePerUnitPaisa: bigint,
  qtyScale: 1 | 1000 = 1000,
): { qtyBase: number; actualLineTotalPaisa: bigint } | null {
  if (targetPaisa <= 0n || pricePerUnitPaisa <= 0n) return null;
  const scale = BigInt(qtyScale);
  const raw = (targetPaisa * scale + pricePerUnitPaisa / 2n) / pricePerUnitPaisa;
  const qtyBase = Number(raw < 1n ? 1n : raw);
  if (!Number.isSafeInteger(qtyBase) || qtyBase <= 0) return null;
  return {
    qtyBase,
    actualLineTotalPaisa: computeScaledAmountPaisa(qtyBase, pricePerUnitPaisa, qtyScale),
  };
}
