import { useCallback, useEffect, useRef, useState } from 'react';
import { Barcode, Edit3, PackagePlus, Plus, ScanBarcode, Search, Trash2, Zap } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { CurrencyInput } from '../../components/ui/CurrencyInput';
import { Modal } from '../../components/ui/Modal';
import { StockInModal } from '../inventory/StockInModal';
import type {
  AuditCursor,
  GroceryProductItem,
  GroceryUnitType,
  InventoryItem,
  ProductCategoryItem,
} from '../../types/ipc';

interface GroceryProductsTabProps {
  onOpenBulkBarcodes?: (productId: string) => void;
}

interface PendingBarcode {
  code: string;
  label: string;
}

const UNIT_OPTIONS: Array<{ value: GroceryUnitType; label: string }> = [
  { value: 'PCS', label: 'Pieces (pcs)' },
  { value: 'KG', label: 'Kilogram (kg — decimal)' },
  { value: 'GRAM', label: 'Grams (g)' },
  { value: 'LITER', label: 'Liter (liter — decimal)' },
];

function paisaToEditablePkr(paisaStr: string): string {
  const paisa = BigInt(paisaStr || '0');
  const whole = paisa / 100n;
  const frac = paisa % 100n;
  return frac === 0n ? whole.toString() : `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

export function GroceryProductsTab({ onOpenBulkBarcodes }: GroceryProductsTabProps = {}) {
  const [products, setProducts] = useState<GroceryProductItem[]>([]);
  const [categories, setCategories] = useState<ProductCategoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<AuditCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState<'' | GroceryUnitType>('');
  const [onlyQuickTap, setOnlyQuickTap] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<GroceryProductItem | null>(null);
  const [itemCode, setItemCode] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [unitType, setUnitType] = useState<GroceryUnitType>('PCS');
  const [sellingPricePkr, setSellingPricePkr] = useState('');
  const [lowStockThreshold, setLowStockThreshold] = useState('');
  const [packSizeInput, setPackSizeInput] = useState('');
  const [packUnitLabel, setPackUnitLabel] = useState('Carton');
  const [isQuickTap, setIsQuickTap] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [generateInternal, setGenerateInternal] = useState(false);
  const [initialStockInput, setInitialStockInput] = useState('');
  const [initialCostPkr, setInitialCostPkr] = useState('');
  const [initialExpiryDate, setInitialExpiryDate] = useState('');
  const [stockInTarget, setStockInTarget] = useState<InventoryItem | null>(null);
  const [barcodeViewTarget, setBarcodeViewTarget] = useState<GroceryProductItem | null>(null);
  const [barcodeViewFilter, setBarcodeViewFilter] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Multi-barcode scan list state
  const [scanInput, setScanInput] = useState('');
  const [scanLabelInput, setScanLabelInput] = useState('');
  const [pendingBarcodes, setPendingBarcodes] = useState<PendingBarcode[]>([]);
  const [deactivateIds, setDeactivateIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const loadProducts = useCallback(
    async (cursor: AuditCursor | null = null, append = false) => {
      if (!window.poshak?.groceryProducts) return;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await window.poshak.groceryProducts.list({
          limit: 30,
          cursor,
          search: search.trim() || undefined,
          categoryId: categoryFilter || undefined,
          unitType: unitFilter || undefined,
          isQuickTap: onlyQuickTap ? true : undefined,
          includeInactive,
        });
        if (!res.ok) {
          setError(res.error.message);
          return;
        }
        setProducts((prev) => (append ? [...prev, ...res.data.items] : res.data.items));
        setNextCursor(res.data.nextCursor);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [search, categoryFilter, unitFilter, onlyQuickTap, includeInactive],
  );

  useEffect(() => {
    let cancelled = false;
    window.poshak?.catalog.listCategories({ includeInactive: false }).then((res) => {
      if (!cancelled && res.ok) {
        setCategories(res.data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProducts(null, false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadProducts]);

  const openCreateModal = () => {
    setEditing(null);
    setItemCode('');
    setName('');
    setBrand('');
    setCategoryId(categories[0]?.id ?? '');
    setUnitType('PCS');
    setSellingPricePkr('');
    setLowStockThreshold('');
    setPackSizeInput('');
    setPackUnitLabel('Carton');
    setIsQuickTap(false);
    setIsActive(true);
    setGenerateInternal(false);
    setInitialStockInput('');
    setInitialCostPkr('');
    setInitialExpiryDate('');
    setScanInput('');
    setScanLabelInput('');
    setPendingBarcodes([]);
    setDeactivateIds([]);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (item: GroceryProductItem) => {
    setEditing(item);
    setItemCode(item.code ?? '');
    setName(item.name);
    setBrand(item.brand ?? '');
    setCategoryId(item.categoryId);
    setUnitType(item.unitType);
    setSellingPricePkr(paisaToEditablePkr(item.sellingPricePaisa));
    setLowStockThreshold(
      item.lowStockThreshold !== null && item.lowStockThreshold !== undefined
        ? String(item.lowStockThreshold)
        : '',
    );
    setPackSizeInput(item.packSizeDisplay ?? '');
    setPackUnitLabel(item.packUnitLabel ?? (item.unitType === 'KG' ? 'Bori' : 'Carton'));
    setIsQuickTap(item.isQuickTap);
    setIsActive(item.isActive);
    setGenerateInternal(false);
    setScanInput('');
    setScanLabelInput('');
    setPendingBarcodes([]);
    setDeactivateIds([]);
    setModalError(null);
    setModalOpen(true);
  };

  const handleAddBarcodeChip = () => {
    const code = scanInput.trim();
    if (!code) return;
    if (
      pendingBarcodes.some((b) => b.code === code) ||
      (editing?.barcodes.some((b) => b.code === code && !deactivateIds.includes(b.id)) ?? false)
    ) {
      setModalError(`Barcode "${code}" is already in this product's list.`);
      setScanInput('');
      scanInputRef.current?.focus();
      return;
    }
    setModalError(null);
    setPendingBarcodes((prev) => [...prev, { code, label: scanLabelInput.trim() }]);
    setScanInput('');
    setScanLabelInput('');
    scanInputRef.current?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.groceryProducts) return;

    // If user typed/scanned a barcode and clicked Save directly without pressing Add
    const extraBarcode = scanInput.trim();
    const allNewBarcodes = [...pendingBarcodes];
    if (extraBarcode && !allNewBarcodes.some((b) => b.code === extraBarcode)) {
      allNewBarcodes.push({ code: extraBarcode, label: scanLabelInput.trim() });
    }

    setSaving(true);
    setModalError(null);
    try {
      const parsedThreshold =
        lowStockThreshold.trim() !== '' ? Number.parseInt(lowStockThreshold.trim(), 10) : null;

      if (editing) {
        const res = await window.poshak.groceryProducts.update({
          id: editing.id,
          itemCode: itemCode.trim() || undefined,
          name: name.trim(),
          brand: brand.trim() || null,
          categoryId,
          unitType,
          sellingPricePkr: sellingPricePkr.trim(),
          lowStockThreshold: parsedThreshold,
          packSizeInput: packSizeInput.trim() || null,
          packUnitLabel: packSizeInput.trim() ? packUnitLabel.trim() || 'Carton' : null,
          isQuickTap,
          isActive,
          addBarcodes: allNewBarcodes.map((b) => ({
            code: b.code,
            label: b.label || null,
          })),
          deactivateBarcodeIds: deactivateIds,
        });
        if (!res.ok) {
          setModalError(res.error.message);
          return;
        }
      } else {
        const res = await window.poshak.groceryProducts.create({
          itemCode: itemCode.trim() || null,
          name: name.trim(),
          brand: brand.trim() || null,
          categoryId,
          unitType,
          sellingPricePkr: sellingPricePkr.trim(),
          lowStockThreshold: parsedThreshold,
          packSizeInput: packSizeInput.trim() || null,
          packUnitLabel: packSizeInput.trim() ? packUnitLabel.trim() || 'Carton' : null,
          isQuickTap,
          barcodes: allNewBarcodes.map((b) => ({
            code: b.code,
            label: b.label || null,
          })),
          generateInternalBarcode: generateInternal,
          initialStockInput: initialStockInput.trim() || null,
          initialCostPkr: initialCostPkr.trim() || null,
          initialExpiryDate: initialExpiryDate.trim()
            ? new Date(`${initialExpiryDate.trim()}T00:00:00.000Z`).toISOString()
            : null,
        });
        if (!res.ok) {
          setModalError(res.error.message);
          return;
        }
      }

      setModalOpen(false);
      await loadProducts(null, false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Card>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            marginBottom: 14,
          }}
        >
          <div>
            <h2 className="card-title">Grocery Products</h2>
            <p className="card-subtitle" style={{ marginBottom: 0 }}>
              Add products with unit (pcs / kg / g / liter) and scan one or multiple company barcodes (e.g. same-price biscuits).
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={openCreateModal}>
            <Plus size={15} />
            Add Product
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'center',
            marginBottom: 14,
          }}
        >
          <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 200 }}>
            <Search
              size={15}
              style={{
                position: 'absolute',
                left: 11,
                top: '50%',
                transform: 'translateY(-50%)',
                color: '#64748b',
                pointerEvents: 'none',
              }}
            />
            <input
              type="text"
              className="input"
              style={{ paddingLeft: 34 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by product name, brand, or scan barcode..."
            />
          </div>

          <select
            className="input"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{ minWidth: 165 }}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            className="input"
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value as '' | GroceryUnitType)}
            style={{ minWidth: 130 }}
          >
            <option value="">All Units</option>
            {UNIT_OPTIONS.map((u) => (
              <option key={u.value} value={u.value}>
                {u.label}
              </option>
            ))}
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={onlyQuickTap}
              onChange={(e) => setOnlyQuickTap(e.target.checked)}
            />
            Quick-Tap only
          </label>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
            />
            Show archived
          </label>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {toastMsg && <div className="alert alert-success">{toastMsg}</div>}

        {loading ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
            Loading grocery products...
          </div>
        ) : products.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
            No products found. Click <strong>Add Product</strong> to add your first grocery item.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="kv-table">
              <thead>
                <tr>
                  <th>Product &amp; Brand</th>
                  <th>Category</th>
                  <th>Unit / Pack</th>
                  <th style={{ textAlign: 'right' }}>Sale Rate</th>
                  <th>Company Barcodes</th>
                  <th>Flags</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} style={{ opacity: p.isActive ? 1 : 0.6 }}>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{p.name}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {p.brand ? `${p.brand} · ` : ''}
                        <span className="mono">{p.code}</span>
                      </div>
                    </td>
                    <td>
                      <Badge variant="neutral">{p.categoryName}</Badge>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <Badge variant={p.allowDecimalQty ? 'accent' : 'neutral'}>
                          {p.unitLabel}
                          {p.allowDecimalQty ? ' (decimal)' : ''}
                        </Badge>
                        {p.packSizeDisplay && (
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            1 {p.packUnitLabel || 'Pack'} = {p.packSizeDisplay} {p.unitLabel}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <strong className="tabular-nums">{p.sellingPricePkr}</strong>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>per {p.unitLabel}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {p.barcodes.length === 0 ? (
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No barcode</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setBarcodeViewTarget(p);
                            setBarcodeViewFilter('');
                          }}
                          title="Click to view all assigned company barcodes"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '4px 10px',
                            borderRadius: 999,
                            background: '#f0fdf4',
                            border: '1px solid #86efac',
                            color: '#14532d',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <Barcode size={13} />
                          <span>
                            {p.barcodes.length} {p.barcodes.length === 1 ? 'Barcode' : 'Barcodes'}
                          </span>
                          <span style={{ fontSize: 11, color: '#15803d', fontWeight: 700 }}>
                            · View
                          </span>
                        </button>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {p.isQuickTap && (
                          <Badge variant="success">
                            <Zap size={10} /> Quick-Tap
                          </Badge>
                        )}
                        {!p.isActive && <Badge variant="danger">Archived</Badge>}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '4px 8px', fontSize: 12 }}
                          onClick={() =>
                            setStockInTarget({
                              id: p.id,
                              sku: p.sku,
                              sellingPricePaisa: p.sellingPricePaisa,
                              sellingPricePkr: p.sellingPricePkr,
                              customThreshold: p.lowStockThreshold,
                              effectiveThreshold: p.lowStockThreshold ?? 2,
                              isLowStock: false,
                              unitType: p.unitType,
                              unitLabel: p.unitLabel,
                              allowDecimalQty: p.allowDecimalQty,
                              qtyScale: p.qtyScale,
                              isActive: p.isActive,
                              designId: p.designId,
                              designCode: p.code,
                              designName: p.name,
                              brand: p.brand,
                              sizeName: 'Standard',
                              sizeCode: 'STD',
                              colorName: 'Default',
                              colorCode: 'NA',
                              colorHex: null,
                              availableQty: 0,
                              knownCostValuePaisa: '0',
                              knownCostValuePkr: 'Rs 0',
                              unknownCostUnits: 0,
                              activeBatchCount: 0,
                              createdAt: p.createdAt,
                            })
                          }
                          title="Receive stock directly for this product"
                        >
                          <PackagePlus size={13} />
                          + Stock
                        </button>
                        {onOpenBulkBarcodes && (
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '4px 8px', fontSize: 12 }}
                            onClick={() => onOpenBulkBarcodes(p.id)}
                            title="Scan multiple barcodes for this product"
                          >
                            <ScanBarcode size={13} />
                            + Barcodes
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '4px 8px', fontSize: 12 }}
                          onClick={() => openEditModal(p)}
                        >
                          <Edit3 size={13} />
                          Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor && (
          <div style={{ marginTop: 14, textAlign: 'center' }}>
            <button
              type="button"
              className="btn"
              disabled={loadingMore}
              onClick={() => void loadProducts(nextCursor, true)}
            >
              {loadingMore ? 'Loading...' : 'Load More Products'}
            </button>
          </div>
        )}
      </Card>

      <Modal
        open={modalOpen}
        title={editing ? `Edit Product — ${editing.name}` : 'Add New Grocery Product'}
        onClose={() => !saving && setModalOpen(false)}
        maxWidth={640}
      >
        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {modalError && <div className="alert alert-error">{modalError}</div>}

          <div style={{ display: 'grid', gridTemplateColumns: '0.7fr 1.3fr 1fr', gap: 10 }}>
            <div>
              <label className="field-label">Item # (Optional)</label>
              <input
                type="text"
                className="input mono"
                value={itemCode}
                onChange={(e) => setItemCode(e.target.value)}
                placeholder="Auto (e.g. 267)"
              />
            </div>
            <div>
              <label className="field-label">Product Name *</label>
              <input
                type="text"
                className="input"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Biscuits Rs. 50 / Cheeni (Sugar)"
              />
            </div>
            <div>
              <label className="field-label">Brand (Optional)</label>
              <input
                type="text"
                className="input"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. LU, Tapal, Dalda, Loose"
              />
            </div>
          </div>

          <div className="grid-2">
            <div>
              <label className="field-label">Category *</label>
              <select
                className="input"
                required
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="" disabled>
                  Select category...
                </option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Unit *</label>
              <select
                className="input"
                value={unitType}
                onChange={(e) => {
                  const next = e.target.value as GroceryUnitType;
                  setUnitType(next);
                  if (!packSizeInput) {
                    setPackUnitLabel(next === 'KG' ? 'Bori' : 'Carton');
                  }
                }}
              >
                {UNIT_OPTIONS.map((u) => (
                  <option key={u.value} value={u.value}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid-2">
            <div>
              <CurrencyInput
                label={`Sale Rate (PKR per ${unitType === 'KG' ? 'kg' : unitType === 'LITER' ? 'liter' : unitType === 'GRAM' ? 'g' : 'pcs'})`}
                value={sellingPricePkr}
                onChange={setSellingPricePkr}
                placeholder="e.g. 50 or 160"
                required
              />
            </div>
            <div>
              <label className="field-label">Low-Stock Alert Threshold (Optional)</label>
              <input
                type="number"
                min={0}
                max={10000}
                className="input"
                value={lowStockThreshold}
                onChange={(e) => setLowStockThreshold(e.target.value)}
                placeholder="Default from Settings"
              />
            </div>
          </div>

          <div className="grid-2">
            <div>
              <label className="field-label">Default Carton / Bori Pack Size (Optional)</label>
              <input
                type="text"
                className="input"
                value={packSizeInput}
                onChange={(e) => setPackSizeInput(e.target.value)}
                placeholder={unitType === 'KG' ? 'e.g. 50 (for 50 kg bori)' : 'e.g. 24 (for 24 pcs carton)'}
              />
            </div>
            <div>
              <label className="field-label">Pack Label</label>
              <input
                type="text"
                className="input"
                value={packUnitLabel}
                onChange={(e) => setPackUnitLabel(e.target.value)}
                placeholder="Carton / Bori / Dozen / Pack"
              />
            </div>
          </div>

          {!editing && (
            <div
              style={{
                border: '1px solid #cbd5e1',
                borderRadius: 10,
                padding: 12,
                background: '#f8fafc',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 12.5, color: '#14532d' }}>
                Opening Stock (Optional — POS par foran bechne ke liye)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, alignItems: 'end' }}>
                <div>
                  <label className="field-label">
                    Initial Stock ({unitType === 'KG' ? 'kg' : unitType === 'LITER' ? 'liter' : unitType === 'GRAM' ? 'g' : 'pcs'})
                  </label>
                  <input
                    type="text"
                    className="input"
                    value={initialStockInput}
                    onChange={(e) => setInitialStockInput(e.target.value)}
                    placeholder={unitType === 'KG' ? 'e.g. 50' : 'e.g. 24'}
                  />
                </div>
                <CurrencyInput
                  label="Khareed Rate (PKR)"
                  value={initialCostPkr}
                  onChange={setInitialCostPkr}
                  required={false}
                  placeholder="e.g. 140"
                />
                <div>
                  <label className="field-label">Expiry Date (Optional)</label>
                  <input
                    type="date"
                    className="input"
                    value={initialExpiryDate}
                    onChange={(e) => setInitialExpiryDate(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Direct Company Barcode Scan & Multi-Barcode List */}
          <div
            style={{
              border: '1.5px dashed #15803d',
              borderRadius: 10,
              padding: 12,
              background: '#f0fdf4',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontWeight: 700, fontSize: 13, color: '#14532d', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ScanBarcode size={16} />
                Company Barcodes (Scan 1 or Multiple Same-Price Items)
              </span>
              <Badge variant="success">
                {(editing?.barcodes.filter((b) => !deactivateIds.includes(b.id)).length ?? 0) +
                  pendingBarcodes.length}{' '}
                mapped
              </Badge>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: '#166534' }}>
              USB scanner se barcode scan karein (ya type kar ke Enter dabayein). Same price wale items (e.g. Super Biscuit, Marie Biscuit) sab ek hi product mein add kar sakte hain.
            </p>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                ref={scanInputRef}
                type="text"
                className="input mono"
                style={{ flex: '2 1 180px' }}
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddBarcodeChip();
                  }
                }}
                placeholder="Scan or type barcode & press Enter..."
              />
              <input
                type="text"
                className="input"
                style={{ flex: '1.3 1 140px' }}
                value={scanLabelInput}
                onChange={(e) => setScanLabelInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddBarcodeChip();
                  }
                }}
                placeholder="Item label (e.g. Super Biscuit)"
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleAddBarcodeChip}
              >
                <Plus size={14} /> Add
              </button>
            </div>

            {/* Existing barcodes (when editing) + newly scanned pending barcodes */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {editing?.barcodes
                .filter((b) => !deactivateIds.includes(b.id))
                .map((b) => (
                  <span
                    key={b.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 8px',
                      borderRadius: 8,
                      background: '#ffffff',
                      border: '1px solid #bbf7d0',
                      fontSize: 12,
                    }}
                  >
                    <span className="mono" style={{ fontWeight: 600 }}>{b.code}</span>
                    {b.label && <span style={{ color: '#14532d' }}>({b.label})</span>}
                    <button
                      type="button"
                      title="Remove barcode"
                      onClick={() => setDeactivateIds((prev) => [...prev, b.id])}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: '#b91c1c',
                        cursor: 'pointer',
                        padding: 0,
                        display: 'inline-flex',
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </span>
                ))}
              {pendingBarcodes.map((b, idx) => (
                <span
                  key={`${b.code}-${idx}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 8px',
                    borderRadius: 8,
                    background: '#dcfce7',
                    border: '1px solid #16a34a',
                    fontSize: 12,
                  }}
                >
                  <span className="mono" style={{ fontWeight: 700 }}>{b.code}</span>
                  {b.label && <span style={{ color: '#14532d', fontWeight: 600 }}>({b.label})</span>}
                  <button
                    type="button"
                    title="Remove"
                    onClick={() =>
                      setPendingBarcodes((prev) => prev.filter((_, i) => i !== idx))
                    }
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: '#b91c1c',
                      cursor: 'pointer',
                      padding: 0,
                      display: 'inline-flex',
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </span>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={isQuickTap}
                onChange={(e) => setIsQuickTap(e.target.checked)}
              />
              <span>
                <strong>Show on POS Quick-Tap</strong> (for loose / non-barcode items)
              </span>
            </label>

            {!editing && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={generateInternal}
                  onChange={(e) => setGenerateInternal(e.target.checked)}
                />
                <span>Auto-generate internal barcode if none scanned</span>
              </label>
            )}

            {editing && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>Active</span>
              </label>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Save Product'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(barcodeViewTarget)}
        title={
          barcodeViewTarget
            ? `Company Barcodes — ${barcodeViewTarget.name} (${barcodeViewTarget.barcodes.length})`
            : 'Company Barcodes'
        }
        onClose={() => setBarcodeViewTarget(null)}
        maxWidth={560}
      >
        {barcodeViewTarget && (() => {
          const q = barcodeViewFilter.trim().toLowerCase();
          const filtered = q
            ? barcodeViewTarget.barcodes.filter(
                (b) =>
                  b.code.toLowerCase().includes(q) ||
                  (b.label ?? '').toLowerCase().includes(q),
              )
            : barcodeViewTarget.barcodes;

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  fontSize: 12.5,
                }}
              >
                <div>
                  <strong>{barcodeViewTarget.name}</strong>
                  {barcodeViewTarget.brand ? ` (${barcodeViewTarget.brand})` : ''}
                </div>
                <div style={{ color: '#14532d', fontWeight: 700 }}>
                  {barcodeViewTarget.sellingPricePkr} / {barcodeViewTarget.unitLabel}
                </div>
              </div>

              {barcodeViewTarget.barcodes.length > 5 && (
                <div style={{ position: 'relative' }}>
                  <Search
                    size={14}
                    style={{
                      position: 'absolute',
                      left: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: '#64748b',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    type="text"
                    className="input"
                    style={{ paddingLeft: 32, fontSize: 12.5 }}
                    placeholder="Filter by barcode number or flavor/label..."
                    value={barcodeViewFilter}
                    onChange={(e) => setBarcodeViewFilter(e.target.value)}
                  />
                </div>
              )}

              <div
                style={{
                  maxHeight: 320,
                  overflowY: 'auto',
                  border: '1px solid #cbd5e1',
                  borderRadius: 8,
                }}
              >
                <table className="pos-bill-table">
                  <thead>
                    <tr>
                      <th style={{ width: 54 }}>Sr.#</th>
                      <th>Barcode Number</th>
                      <th>Label / Flavor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={3} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>
                          No matching barcodes found.
                        </td>
                      </tr>
                    ) : (
                      filtered.map((b, idx) => (
                        <tr key={b.id}>
                          <td className="tabular-nums" style={{ color: '#64748b', fontWeight: 600 }}>
                            {idx + 1}
                          </td>
                          <td className="mono" style={{ fontWeight: 700, color: '#0f172a' }}>
                            {b.code}
                          </td>
                          <td style={{ color: b.label ? '#14532d' : '#94a3b8', fontWeight: b.label ? 600 : 400 }}>
                            {b.label || '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                {onOpenBulkBarcodes && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const id = barcodeViewTarget.id;
                      setBarcodeViewTarget(null);
                      onOpenBulkBarcodes(id);
                    }}
                  >
                    <ScanBarcode size={14} />
                    + Add / Manage Barcodes
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setBarcodeViewTarget(null)}
                >
                  Close
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <StockInModal
        open={Boolean(stockInTarget)}
        initialVariant={stockInTarget}
        onClose={() => setStockInTarget(null)}
        onSuccess={(msg) => {
          setToastMsg(msg);
          setStockInTarget(null);
        }}
      />
    </div>
  );
}
