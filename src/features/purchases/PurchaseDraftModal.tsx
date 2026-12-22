import { useEffect, useMemo, useState } from 'react';
import { Package, Plus, ScanBarcode, Trash2 } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { CurrencyInput } from '../../components/ui/CurrencyInput';
import { Modal } from '../../components/ui/Modal';
import { formatPaisaToDisplay, tryParsePkrToPaisa, validatePkrInput } from '../../utils/currencyInput';
import {
  computeScaledAmountPaisa,
  formatQtyDisplay,
  formatQtyNumber,
  tryParseQtyInputToBase,
} from '../../utils/quantityInput';
import type {
  GroceryProductItem,
  PurchaseInvoiceItemRecord,
  PurchaseLineInput,
  SupplierItem,
} from '../../types/ipc';

interface DraftLineState {
  key: string;
  variantId: string;
  purchaseMode: 'UNIT' | 'PACK';
  quantity: string;
  unitCostPkr: string;
  packCount: string;
  packSize: string;
  packUnitLabel: string;
  packCostPkr: string;
  discountPkr: string;
  expiryDate: string;
  batchNo: string;
}

interface PurchaseDraftModalProps {
  open: boolean;
  editingInvoice: PurchaseInvoiceItemRecord | null;
  onClose: () => void;
  onSaved: (saved: PurchaseInvoiceItemRecord, message: string) => void;
}

function makeDefaultLine(product?: GroceryProductItem): DraftLineState {
  const hasPack = Boolean(product?.packSizeDisplay);
  return {
    key: `line-${Date.now()}-${Math.random()}`,
    variantId: product?.id ?? '',
    purchaseMode: hasPack ? 'PACK' : 'UNIT',
    quantity: '1',
    unitCostPkr: '',
    packCount: '1',
    packSize: product?.packSizeDisplay ?? (product?.unitType === 'KG' ? '50' : '24'),
    packUnitLabel: product?.packUnitLabel ?? (product?.unitType === 'KG' ? 'Bori' : 'Carton'),
    packCostPkr: '',
    discountPkr: '',
    expiryDate: '',
    batchNo: '',
  };
}

export function PurchaseDraftModal({
  open,
  editingInvoice,
  onClose,
  onSaved,
}: PurchaseDraftModalProps) {
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [products, setProducts] = useState<GroceryProductItem[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [invoiceDiscountPkr, setInvoiceDiscountPkr] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLineState[]>([]);
  const [scanCode, setScanCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const apiUnavailable =
    typeof window !== 'undefined' && (!window.poshak?.suppliers || !window.poshak?.purchases);

  useEffect(() => {
    if (!open || !window.poshak?.suppliers || !window.poshak?.groceryProducts) return;
    let cancelled = false;

    Promise.all([
      window.poshak.suppliers.list({ limit: 100, includeInactive: false }),
      window.poshak.groceryProducts.list({ limit: 100, includeInactive: false }),
    ]).then(([supRes, prodRes]) => {
      if (cancelled) return;
      setError(null);
      setScanCode('');

      if (!supRes.ok) {
        setError(supRes.error.message);
      } else {
        setSuppliers(supRes.data.items);
      }
      if (!prodRes.ok) {
        setError(prodRes.error.message);
      } else {
        setProducts(prodRes.data.items);
      }

      if (editingInvoice) {
        setSupplierId(editingInvoice.supplierId);
        setSupplierInvoiceNo(editingInvoice.supplierInvoiceNo ?? '');
        setInvoiceDate(editingInvoice.invoiceDate.slice(0, 10));
        setInvoiceDiscountPkr(
          BigInt(editingInvoice.invoiceDiscountPaisa) > 0n
            ? (Number(editingInvoice.invoiceDiscountPaisa) / 100).toFixed(2)
            : '',
        );
        setNotes(editingInvoice.notes ?? '');
        setLines(
          (editingInvoice.items ?? []).map((item, idx) => {
            const scale = item.qtyScale === 1000 ? 1000 : 1;
            const isPack = item.purchaseMode === 'PACK';
            return {
              key: `${item.id}-${idx}`,
              variantId: item.variantId,
              purchaseMode: isPack ? 'PACK' : 'UNIT',
              quantity: formatQtyNumber(item.quantity, scale),
              unitCostPkr: (Number(item.unitCostPaisa) / 100).toFixed(2),
              packCount: item.packCount ? String(item.packCount) : '1',
              packSize: item.packSizeBase ? formatQtyNumber(item.packSizeBase, scale) : '24',
              packUnitLabel: item.packUnitLabel ?? 'Carton',
              packCostPkr: item.packCostPaisa ? (Number(item.packCostPaisa) / 100).toFixed(2) : '',
              discountPkr:
                BigInt(item.discountPaisa) > 0n
                  ? (Number(item.discountPaisa) / 100).toFixed(2)
                  : '',
              expiryDate: item.expiryDate ? item.expiryDate.slice(0, 10) : '',
              batchNo: item.batchNo ?? '',
            };
          }),
        );
      } else {
        setSupplierId(supRes.ok ? supRes.data.items[0]?.id ?? '' : '');
        setSupplierInvoiceNo('');
        setInvoiceDate(new Date().toISOString().slice(0, 10));
        setInvoiceDiscountPkr('');
        setNotes('');
        const firstProd = prodRes.ok ? prodRes.data.items[0] : undefined;
        setLines(firstProd ? [makeDefaultLine(firstProd)] : []);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [open, editingInvoice]);

  const computeLinePreview = (line: DraftLineState) => {
    const prod = productMap.get(line.variantId);
    const scale: 1 | 1000 = prod?.allowDecimalQty ? 1000 : 1;
    const unitType = prod?.unitType ?? 'PCS';
    const disc = tryParsePkrToPaisa(line.discountPkr) ?? 0n;

    if (line.purchaseMode === 'PACK') {
      const packCount = /^\d+$/.test(line.packCount.trim()) ? Number(line.packCount.trim()) : 0;
      const packSizeBase = tryParseQtyInputToBase(line.packSize, scale) ?? 0;
      const packCostPaisa = tryParsePkrToPaisa(line.packCostPkr) ?? 0n;
      if (packCount <= 0 || packSizeBase <= 0) {
        return { qtyBase: 0, unitCostPaisa: 0n, gross: 0n, net: 0n, disc, scale, unitType };
      }
      const qtyBase = packCount * packSizeBase;
      const unitCostPaisa =
        (packCostPaisa * BigInt(scale) + BigInt(packSizeBase) / 2n) / BigInt(packSizeBase);
      const gross = computeScaledAmountPaisa(qtyBase, unitCostPaisa, scale);
      return {
        qtyBase,
        unitCostPaisa,
        gross,
        net: gross > disc ? gross - disc : 0n,
        disc,
        scale,
        unitType,
      };
    }

    const qtyBase = tryParseQtyInputToBase(line.quantity, scale) ?? 0;
    const unitCostPaisa = tryParsePkrToPaisa(line.unitCostPkr) ?? 0n;
    const gross = qtyBase > 0 ? computeScaledAmountPaisa(qtyBase, unitCostPaisa, scale) : 0n;
    return {
      qtyBase,
      unitCostPaisa,
      gross,
      net: gross > disc ? gross - disc : 0n,
      disc,
      scale,
      unitType,
    };
  };

  const totals = useMemo(() => {
    let subtotal = 0n;
    let itemDiscounts = 0n;
    for (const line of lines) {
      const p = computeLinePreview(line);
      if (p.qtyBase > 0) {
        subtotal += p.net;
        itemDiscounts += p.disc;
      }
    }
    const invDisc = tryParsePkrToPaisa(invoiceDiscountPkr) ?? 0n;
    const grandTotal = subtotal > invDisc ? subtotal - invDisc : 0n;
    return { subtotal, itemDiscounts, invDisc, grandTotal };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, invoiceDiscountPkr, productMap]);

  const handleBarcodeAdd = async () => {
    const code = scanCode.trim();
    if (!code || !window.poshak) return;
    setError(null);
    const res = await window.poshak.barcodes.lookup({ code });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    if (res.data.status !== 'FOUND_ACTIVE' || !res.data.variant) {
      setError(`Barcode "${code}" cannot be added (${res.data.status}).`);
      return;
    }

    const matchedId = res.data.variant.id;
    const prod = productMap.get(matchedId);
    setScanCode('');
    setLines((prev) => [...prev, makeDefaultLine(prod ?? ({ id: matchedId } as GroceryProductItem))]);
  };

  const addEmptyLine = () => {
    setLines((prev) => [...prev, makeDefaultLine(products[0])]);
  };

  const updateLine = (key: string, patch: Partial<DraftLineState>) => {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const handleProductChange = (key: string, nextVariantId: string) => {
    const prod = productMap.get(nextVariantId);
    updateLine(key, {
      variantId: nextVariantId,
      packSize: prod?.packSizeDisplay ?? (prod?.unitType === 'KG' ? '50' : '24'),
      packUnitLabel: prod?.packUnitLabel ?? (prod?.unitType === 'KG' ? 'Bori' : 'Carton'),
    });
  };

  const removeLine = (key: string) => {
    setLines((prev) => prev.filter((l) => l.key !== key));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak) return;
    setError(null);

    if (!supplierId) {
      setError('Select an active supplier.');
      return;
    }
    if (lines.length === 0) {
      setError('Add at least one product line.');
      return;
    }

    const parsedItems: PurchaseLineInput[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const l = lines[i];
      if (!l.variantId) {
        setError(`Select a product on line ${i + 1}.`);
        return;
      }
      const prod = productMap.get(l.variantId);
      const scale: 1 | 1000 = prod?.allowDecimalQty ? 1000 : 1;

      const discCheck = validatePkrInput(l.discountPkr, { required: false });
      if (!discCheck.valid) {
        setError(`Line ${i + 1} discount: ${discCheck.error}`);
        return;
      }

      const expiryIso = l.expiryDate.trim()
        ? new Date(`${l.expiryDate.trim()}T00:00:00.000Z`).toISOString()
        : null;

      if (l.purchaseMode === 'PACK') {
        const packCount = Number(l.packCount);
        if (!/^\d+$/.test(l.packCount.trim()) || !Number.isInteger(packCount) || packCount <= 0) {
          setError(`Line ${i + 1}: enter a valid positive Carton/Bori count.`);
          return;
        }
        const packSizeBase = tryParseQtyInputToBase(l.packSize, scale);
        if (!packSizeBase) {
          setError(`Line ${i + 1}: enter a valid pack size (${scale === 1000 ? 'e.g. 50' : 'whole number'}).`);
          return;
        }
        const packCostCheck = validatePkrInput(l.packCostPkr, { required: true });
        if (!packCostCheck.valid) {
          setError(`Line ${i + 1} pack cost: ${packCostCheck.error}`);
          return;
        }
        parsedItems.push({
          variantId: l.variantId,
          purchaseMode: 'PACK',
          packCount,
          packSizeBase,
          packUnitLabel: l.packUnitLabel.trim() || 'Carton',
          packCostPkr: packCostCheck.normalizedForIpc!,
          discountPkr: discCheck.normalizedForIpc ?? undefined,
          expiryDate: expiryIso,
          batchNo: l.batchNo.trim() || null,
        });
      } else {
        const qtyBase = tryParseQtyInputToBase(l.quantity, scale);
        if (!qtyBase) {
          setError(`Line ${i + 1}: enter a valid positive quantity.`);
          return;
        }
        const costCheck = validatePkrInput(l.unitCostPkr, { required: true });
        if (!costCheck.valid) {
          setError(`Line ${i + 1} unit cost: ${costCheck.error}`);
          return;
        }
        parsedItems.push({
          variantId: l.variantId,
          purchaseMode: 'UNIT',
          quantity: qtyBase,
          unitCostPkr: costCheck.normalizedForIpc!,
          discountPkr: discCheck.normalizedForIpc ?? undefined,
          expiryDate: expiryIso,
          batchNo: l.batchNo.trim() || null,
        });
      }
    }

    const invDiscCheck = validatePkrInput(invoiceDiscountPkr, { required: false });
    if (!invDiscCheck.valid) {
      setError(`Invoice discount: ${invDiscCheck.error}`);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        supplierId,
        supplierInvoiceNo: supplierInvoiceNo.trim() || null,
        invoiceDate: new Date(`${invoiceDate}T00:00:00.000Z`).toISOString(),
        invoiceDiscountPkr: invDiscCheck.normalizedForIpc ?? undefined,
        notes: notes.trim() || null,
        items: parsedItems,
      };

      const res = editingInvoice
        ? await window.poshak.purchases.updateDraft({ id: editingInvoice.id, ...payload })
        : await window.poshak.purchases.createDraft(payload);

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      onSaved(res.data, editingInvoice ? 'Purchase draft updated.' : 'Purchase draft saved.');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={editingInvoice ? 'Edit Purchase Draft' : 'New Purchase Invoice (Unit / Carton / Bori + Expiry)'}
      maxWidth={880}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {apiUnavailable && (
          <div className="alert alert-error">Purchase API is unavailable. Please restart the app.</div>
        )}
        {error && <div className="alert alert-error">{error}</div>}
        {suppliers.length === 0 && (
          <div className="alert alert-warning" style={{ fontSize: 12 }}>
            No active suppliers found. Add a supplier in <strong>Suppliers</strong> first.
          </div>
        )}
        {products.length === 0 && (
          <div className="alert alert-warning" style={{ fontSize: 12 }}>
            No active grocery products found. Create a product in <strong>Products &amp; Categories</strong> first.
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 150px', gap: 10 }}>
          <div>
            <label className="field-label">Supplier *</label>
            <select
              className="input"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              required
            >
              <option value="">Select supplier...</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Supplier Bill / Invoice #</label>
            <input
              className="input"
              placeholder="e.g. SUP-2026-88"
              value={supplierInvoiceNo}
              onChange={(e) => setSupplierInvoiceNo(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label">Invoice Date</label>
            <input
              type="date"
              className="input"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              required
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <input
            className="input"
            placeholder="Scan company barcode to add product line..."
            value={scanCode}
            onChange={(e) => setScanCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleBarcodeAdd();
              }
            }}
          />
          <button type="button" className="btn" onClick={() => void handleBarcodeAdd()}>
            <ScanBarcode size={15} />
            Add by Barcode
          </button>
          <button type="button" className="btn" onClick={addEmptyLine}>
            <Plus size={15} />
            Add Line
          </button>
        </div>

        {/* Purchase Lines */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 320, overflowY: 'auto' }}>
          {lines.map((line) => {
            const prod = productMap.get(line.variantId);
            const preview = computeLinePreview(line);
            const unitLabel = prod?.unitLabel ?? 'pcs';

            return (
              <div
                key={line.key}
                style={{
                  border: '1px solid var(--border-strong)',
                  borderRadius: 8,
                  padding: 10,
                  background: '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <div style={{ flex: '2 1 240px' }}>
                    <label className="field-label">Product</label>
                    <select
                      className="input"
                      value={line.variantId}
                      onChange={(e) => handleProductChange(line.key, e.target.value)}
                    >
                      <option value="">Select product...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.brand ? ` (${p.brand})` : ''} · {p.unitLabel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className={`btn ${line.purchaseMode === 'UNIT' ? 'btn-primary' : ''}`}
                      style={{ padding: '7px 10px', fontSize: 12 }}
                      onClick={() => updateLine(line.key, { purchaseMode: 'UNIT' })}
                    >
                      By {unitLabel}
                    </button>
                    <button
                      type="button"
                      className={`btn ${line.purchaseMode === 'PACK' ? 'btn-primary' : ''}`}
                      style={{ padding: '7px 10px', fontSize: 12 }}
                      onClick={() => updateLine(line.key, { purchaseMode: 'PACK' })}
                    >
                      <Package size={13} />
                      By Carton / Bori
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '7px 8px', color: '#b91c1c' }}
                    onClick={() => removeLine(line.key)}
                    disabled={lines.length === 1}
                    title="Remove line"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                {line.purchaseMode === 'PACK' ? (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '90px 105px 105px 135px 110px',
                      gap: 8,
                      alignItems: 'end',
                    }}
                  >
                    <div>
                      <label className="field-label">Count</label>
                      <input
                        type="number"
                        min={1}
                        className="input"
                        value={line.packCount}
                        onChange={(e) => updateLine(line.key, { packCount: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="field-label">Pack Type</label>
                      <input
                        className="input"
                        value={line.packUnitLabel}
                        onChange={(e) => updateLine(line.key, { packUnitLabel: e.target.value })}
                        placeholder="Carton / Bori"
                      />
                    </div>
                    <div>
                      <label className="field-label">Size ({unitLabel})</label>
                      <input
                        className="input"
                        value={line.packSize}
                        onChange={(e) => updateLine(line.key, { packSize: e.target.value })}
                        placeholder={prod?.allowDecimalQty ? 'e.g. 50' : 'e.g. 24'}
                      />
                    </div>
                    <CurrencyInput
                      label={`Cost / ${line.packUnitLabel || 'Pack'}`}
                      value={line.packCostPkr}
                      onChange={(val) => updateLine(line.key, { packCostPkr: val })}
                    />
                    <CurrencyInput
                      label="Discount"
                      value={line.discountPkr}
                      required={false}
                      onChange={(val) => updateLine(line.key, { discountPkr: val })}
                    />
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '120px 150px 120px 1fr',
                      gap: 8,
                      alignItems: 'end',
                    }}
                  >
                    <div>
                      <label className="field-label">Qty ({unitLabel})</label>
                      <input
                        className="input"
                        value={line.quantity}
                        onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                        placeholder={prod?.allowDecimalQty ? 'e.g. 50 or 12.5' : 'e.g. 24'}
                      />
                    </div>
                    <CurrencyInput
                      label={`Unit Cost / ${unitLabel}`}
                      value={line.unitCostPkr}
                      onChange={(val) => updateLine(line.key, { unitCostPkr: val })}
                    />
                    <CurrencyInput
                      label="Discount"
                      value={line.discountPkr}
                      required={false}
                      onChange={(val) => updateLine(line.key, { discountPkr: val })}
                    />
                    <div />
                  </div>
                )}

                {/* Expiry Date, Batch No., and live Carton/Bori Conversion Preview */}
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 10,
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingTop: 4,
                    borderTop: '1px dashed var(--border-color)',
                  }}
                >
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                      <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Expiry Date:</span>
                      <input
                        type="date"
                        className="input"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                        value={line.expiryDate}
                        onChange={(e) => updateLine(line.key, { expiryDate: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                      <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>Batch #:</span>
                      <input
                        className="input"
                        style={{ padding: '4px 8px', fontSize: 12, width: 115 }}
                        placeholder="Optional"
                        value={line.batchNo}
                        onChange={(e) => updateLine(line.key, { batchNo: e.target.value })}
                      />
                    </label>
                  </div>

                  {preview.qtyBase > 0 && (
                    <Badge variant="success">
                      Stock In: {formatQtyDisplay(preview.qtyBase, preview.scale, preview.unitType)} @{' '}
                      {formatPaisaToDisplay(preview.unitCostPaisa)}/{unitLabel} ={' '}
                      {formatPaisaToDisplay(preview.net)}
                    </Badge>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: 10 }}>
          <div>
            <label className="field-label">Notes (optional)</label>
            <input
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional purchase notes..."
            />
          </div>
          <CurrencyInput
            label="Invoice Discount (PKR)"
            value={invoiceDiscountPkr}
            required={false}
            onChange={setInvoiceDiscountPkr}
          />
        </div>

        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 6,
            padding: 10,
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            fontSize: 13,
            background: 'var(--bg-subtle)',
          }}
        >
          <span>Subtotal: <strong>{formatPaisaToDisplay(totals.subtotal)}</strong></span>
          <span>Item Discounts: <strong>{formatPaisaToDisplay(totals.itemDiscounts)}</strong></span>
          <span>Invoice Discount: <strong>{formatPaisaToDisplay(totals.invDisc)}</strong></span>
          <span>Grand Total: <strong>{formatPaisaToDisplay(totals.grandTotal)}</strong></span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving...' : editingInvoice ? 'Save Draft Changes' : 'Save as Draft'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
