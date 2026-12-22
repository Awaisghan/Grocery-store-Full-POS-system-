import { createRequire } from 'module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  parseQtyInputToBase,
  formatQtyNumber,
  formatQtyDisplay,
  computeScaledAmountPaisa,
  computeAmountToWeightBase,
  computePackConversion,
} = require('../../electron/utils/quantity.cjs');

describe('electron/utils/quantity (zero-float milli-units)', () => {
  it('parses and formats integer and decimal milli-unit quantities cleanly', () => {
    expect(parseQtyInputToBase('5', 1)).toBe(5);
    expect(() => parseQtyInputToBase('0.5', 1)).toThrow();
    expect(parseQtyInputToBase('0.5', 1000)).toBe(500);
    expect(parseQtyInputToBase('1.25', 1000)).toBe(1250);
    expect(parseQtyInputToBase('0.125', 1000)).toBe(125);
    expect(() => parseQtyInputToBase('0.1234', 1000)).toThrow();

    expect(formatQtyNumber(5, 1)).toBe('5');
    expect(formatQtyNumber(500, 1000)).toBe('0.5');
    expect(formatQtyNumber(1250, 1000)).toBe('1.25');
    expect(formatQtyNumber(1000, 1000)).toBe('1');
    expect(formatQtyDisplay(1250, 1000, 'KG')).toBe('1.25 kg');
    expect(formatQtyDisplay(3, 1, 'PCS')).toBe('3 pcs');
  });

  it('computes exact BigInt paisa totals with zero floating-point drift', () => {
    // 0.5 kg @ Rs 160/kg (16000 paisa) = Rs 80 (8000 paisa)
    expect(computeScaledAmountPaisa(500, 16000n, 1000)).toBe(8000n);
    // 1.25 kg @ Rs 160/kg = Rs 200 (20000 paisa)
    expect(computeScaledAmountPaisa(1250, 16000n, 1000)).toBe(20000n);
    // 3 pcs @ Rs 85.50 (8550 paisa) = Rs 256.50 (25650 paisa)
    expect(computeScaledAmountPaisa(3, 8550n, 1)).toBe(25650n);
  });

  it('computes amount-to-weight (e.g. Rs 200 sugar @ Rs 160/kg -> 1.25 kg)', () => {
    const res = computeAmountToWeightBase(20000n, 16000n, 1000);
    expect(res.qtyBase).toBe(1250);
    expect(res.actualLineTotalPaisa).toBe(20000n);
  });

  it('converts Carton/Bori purchases to unit quantities and costs accurately', () => {
    // 5 Cartons x 24 pcs @ Rs 2,400/carton -> 120 pcs @ Rs 100/pc
    const carton = computePackConversion({
      packCount: 5,
      packSizeBase: 24,
      packCostPaisa: 240000n,
      qtyScale: 1,
    });
    expect(carton.totalQtyBase).toBe(120);
    expect(carton.unitCostPaisa).toBe(10000n);
    expect(carton.lineGrossPaisa).toBe(1200000n);

    // 2 Boris x 50 kg (50000g) @ Rs 7,500/bori -> 100 kg (100000g) @ Rs 150/kg
    const bori = computePackConversion({
      packCount: 2,
      packSizeBase: 50000,
      packCostPaisa: 750000n,
      qtyScale: 1000,
    });
    expect(bori.totalQtyBase).toBe(100000);
    expect(bori.unitCostPaisa).toBe(15000n);
    expect(bori.lineGrossPaisa).toBe(1500000n);
  });
});
