import { useCallback, useEffect, useRef, useState } from 'react';
import { Barcode, Edit3, History, Plus, Search, Trash2 } from 'lucide-react';
import { CurrencyInput } from '../../components/ui/CurrencyInput';
import { Modal } from '../../components/ui/Modal';
import { ProductHistoryModal } from './ProductHistoryModal';
import { formatPaisaPlain, tryParsePkrToPaisa } from '../../utils/currencyInput';
import { formatQtyNumber } from '../../utils/quantityInput';
import type {
  AuditCursor,
  GroceryProductItem,
  GroceryUnitType,
  ProductCategoryItem,
} from '../../types/ipc';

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

export function GroceryProductsTab() {
  const [products, setProducts] = useState<GroceryProductItem[]>([]);
  const [categories, setCategories] = useState<ProductCategoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<AuditCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState<'' | GroceryUnitType>('');
  const [onlyQuickTap, setOnlyQuickTap] = useState(false);
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<GroceryProductItem | null>(null);
  const [itemCode, setItemCode] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [unitType, setUnitType] = useState<GroceryUnitType>('PCS');
  const [sellingPricePkr, setSellingPricePkr] = useState('');
  const [lowStockThreshold, setLowStockThreshold] = useState('');
  const [packSizeInput, setPackSizeInput] = useState('');
  const [packUnitLabel, setPackUnitLabel] = useState('Box');
  const [isActive, setIsActive] = useState(true);
  const [initialStockInput, setInitialStockInput] = useState('');
  const [initialCostPkr, setInitialCostPkr] = useState('');
  const [barcodeViewTarget, setBarcodeViewTarget] = useState<GroceryProductItem | null>(null);
  const [historyTarget, setHistoryTarget] = useState<GroceryProductItem | null>(null);
  const [barcodeViewFilter, setBarcodeViewFilter] = useState('');
  const [popupScanCode, setPopupScanCode] = useState('');
  const [popupScanLabel, setPopupScanLabel] = useState('');
  const [popupBusy, setPopupBusy] = useState(false);
  const [popupError, setPopupError] = useState<string | null>(null);
  const popupScanInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedRowIdx, setSelectedRowIdx] = useState(0);
  const [selectedColIdx, setSelectedColIdx] = useState(0); // 0: Name, 1: Cost, 2: Retail, 3: Stock, 4: Barcodes, 5: Edit
  const [editingCell, setEditingCell] = useState<{
    productId: string;
    colIdx: number;
    value: string;
  } | null>(null);
  const [inlineSaving, setInlineSaving] = useState(false);
  const rowRefs = useRef<Array<HTMLTableRowElement | null>>([]);

  // Multi-barcode scan list state (Piece barcode vs Box barcode + optional Box Price)
  const [scanInput, setScanInput] = useState('');
  const [boxScanInput, setBoxScanInput] = useState('');
  const [boxPricePkr, setBoxPricePkr] = useState('');
  const [pendingBarcodes, setPendingBarcodes] = useState<PendingBarcode[]>([]);
  const [deactivateIds, setDeactivateIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const boxScanInputRef = useRef<HTMLInputElement | null>(null);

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
        if (!append) {
          setSelectedRowIdx(0);
        }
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

  const openCreateModal = useCallback(() => {
    setEditing(null);
    setItemCode('');
    setName('');
    setCategoryId(categories[0]?.id ?? '');
    setUnitType('PCS');
    setSellingPricePkr('');
    setLowStockThreshold('');
    setPackSizeInput('');
    setPackUnitLabel('Box');
    setIsActive(true);
    setInitialStockInput('');
    setInitialCostPkr('');
    setScanInput('');
    setBoxScanInput('');
    setBoxPricePkr('');
    setPendingBarcodes([]);
    setDeactivateIds([]);
    setModalError(null);
    setModalOpen(true);
  }, [categories]);

  const openEditModal = useCallback((item: GroceryProductItem) => {
    setEditing(item);
    setItemCode(item.code ?? '');
    setName(item.name);
    setCategoryId(item.categoryId);
    setUnitType(item.unitType);
    setSellingPricePkr(paisaToEditablePkr(item.sellingPricePaisa));
    setLowStockThreshold(
      item.lowStockThreshold !== null && item.lowStockThreshold !== undefined
        ? String(item.lowStockThreshold)
        : '',
    );
    setPackSizeInput(item.packSizeDisplay ?? '');
    setPackUnitLabel(item.packUnitLabel ?? (item.unitType === 'KG' ? 'Bori' : 'Box'));
    setIsActive(item.isActive);
    setInitialCostPkr(item.unitCostPaisa ? paisaToEditablePkr(item.unitCostPaisa) : '');
    setInitialStockInput(
      item.availableQty !== undefined
        ? item.allowDecimalQty
          ? formatQtyNumber(item.availableQty, item.qtyScale)
          : String(item.availableQty)
        : '',
    );
    setScanInput('');
    setBoxScanInput('');
    const existingPackPaisa = (item as GroceryProductItem & { packPricePaisa?: string | null }).packPricePaisa;
    const existingBoxBc = item.barcodes.find((b) => /^BOX(?::(\d+))?$/i.test(b.label ?? ''));
    const existingBoxMatch = existingBoxBc ? /^BOX:(\d+)$/i.exec(existingBoxBc.label ?? '') : null;
    const resolvedPackPaisa = existingPackPaisa || existingBoxMatch?.[1] || null;
    setBoxPricePkr(resolvedPackPaisa ? paisaToEditablePkr(resolvedPackPaisa) : '');
    setPendingBarcodes([]);
    setDeactivateIds([]);
    setModalError(null);
    setModalOpen(true);
  }, []);

  const startInlineEditCell = useCallback((p: GroceryProductItem, colIdx: number) => {
    if (colIdx === 4) {
      setBarcodeViewTarget(p);
      setBarcodeViewFilter('');
      setPopupScanCode('');
      setPopupScanLabel('');
      setPopupError(null);
      return;
    }
    if (colIdx === 5) {
      openEditModal(p);
      return;
    }
    let initialVal = '';
    if (colIdx === 0) initialVal = p.name;
    else if (colIdx === 1) initialVal = p.unitCostPaisa ? paisaToEditablePkr(p.unitCostPaisa) : '';
    else if (colIdx === 2) initialVal = paisaToEditablePkr(p.sellingPricePaisa);
    else if (colIdx === 3) {
      initialVal =
        p.availableQty !== undefined
          ? p.allowDecimalQty
            ? formatQtyNumber(p.availableQty, p.qtyScale)
            : String(p.availableQty)
          : '0';
    }
    setEditingCell({ productId: p.id, colIdx, value: initialVal });
  }, [openEditModal]);

  const commitInlineEdit = useCallback(async () => {
    if (!editingCell || !window.poshak?.groceryProducts || inlineSaving) return;
    const { productId, colIdx, value } = editingCell;
    const trimmed = value.trim();
    setEditingCell(null);

    const payload: Parameters<typeof window.poshak.groceryProducts.update>[0] = { id: productId };
    if (colIdx === 0) {
      if (!trimmed) return;
      payload.name = trimmed;
    } else if (colIdx === 1) {
      if (!trimmed) return;
      payload.costPkr = trimmed;
    } else if (colIdx === 2) {
      if (!trimmed) return;
      payload.sellingPricePkr = trimmed;
    } else if (colIdx === 3) {
      if (trimmed === '') return;
      payload.stockInput = trimmed;
    } else {
      return;
    }

    setInlineSaving(true);
    setError(null);
    try {
      const res = await window.poshak.groceryProducts.update(payload);
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setProducts((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
    } finally {
      setInlineSaving(false);
    }
  }, [editingCell, inlineSaving]);

  const visibleProducts = onlyLowStock
    ? products.filter((p) => {
        const avail = p.availableQty ?? 0;
        const thresh = (p.lowStockThreshold ?? 2) * (p.qtyScale || 1);
        return avail <= thresh;
      })
    : products;

  // Excel-style keyboard navigation: F2 Add Product, ↑↓←→ move cells, Enter edits / opens Barcodes popup
  useEffect(() => {
    if (modalOpen || barcodeViewTarget || historyTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        openCreateModal();
        return;
      }
      if (editingCell || visibleProducts.length === 0) return;

      const targetTag = (e.target as HTMLElement | null)?.tagName;
      const isTypingInInput = targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (isTypingInInput) (e.target as HTMLElement).blur();
        setSelectedRowIdx((prev) => {
          const next = Math.min(visibleProducts.length - 1, prev + 1);
          rowRefs.current[next]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          if (next >= visibleProducts.length - 3 && nextCursor && !loadingMore) {
            void loadProducts(nextCursor, true);
          }
          return next;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (isTypingInInput) (e.target as HTMLElement).blur();
        setSelectedRowIdx((prev) => {
          const next = Math.max(0, prev - 1);
          rowRefs.current[next]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          return next;
        });
      } else if (e.key === 'ArrowRight' && !isTypingInInput) {
        e.preventDefault();
        setSelectedColIdx((prev) => Math.min(5, prev + 1));
      } else if (e.key === 'ArrowLeft' && !isTypingInInput) {
        e.preventDefault();
        setSelectedColIdx((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'Enter' && !isTypingInInput) {
        e.preventDefault();
        const activeProduct = visibleProducts[selectedRowIdx];
        if (activeProduct) {
          startInlineEditCell(activeProduct, selectedColIdx);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    modalOpen,
    barcodeViewTarget,
    historyTarget,
    onlyLowStock,
    editingCell,
    products,
    selectedRowIdx,
    selectedColIdx,
    nextCursor,
    loadingMore,
    loadProducts,
    startInlineEditCell,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProducts(null, false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadProducts]);

  const handlePopupAddBarcode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeViewTarget || !window.poshak?.groceryProducts) return;
    const code = popupScanCode.trim();
    if (!code) return;
    setPopupBusy(true);
    setPopupError(null);
    try {
      const res = await window.poshak.groceryProducts.update({
        id: barcodeViewTarget.id,
        addBarcodes: [{ code, label: popupScanLabel.trim() || null }],
      });
      if (!res.ok) {
        setPopupError(res.error.message);
        popupScanInputRef.current?.select();
        return;
      }
      setBarcodeViewTarget(res.data);
      setProducts((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
      setPopupScanCode('');
      setPopupScanLabel('');
      popupScanInputRef.current?.focus();
    } finally {
      setPopupBusy(false);
    }
  };

  const handlePopupRemoveBarcode = async (barcodeId: string) => {
    if (!barcodeViewTarget || !window.poshak?.groceryProducts) return;
    setPopupBusy(true);
    setPopupError(null);
    try {
      const res = await window.poshak.groceryProducts.update({
        id: barcodeViewTarget.id,
        deactivateBarcodeIds: [barcodeId],
      });
      if (!res.ok) {
        setPopupError(res.error.message);
        return;
      }
      setBarcodeViewTarget(res.data);
      setProducts((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
    } finally {
      setPopupBusy(false);
    }
  };

  const buildBoxBarcodeLabel = () => {
    const parsed = boxPricePkr.trim() ? tryParsePkrToPaisa(boxPricePkr.trim()) : null;
    return parsed !== null && parsed > 0n ? `BOX:${parsed.toString()}` : 'BOX';
  };

  const handleAddBarcodeChip = (kind: 'PCS' | 'BOX') => {
    const code = (kind === 'BOX' ? boxScanInput : scanInput).trim();
    if (!code) return;
    if (
      pendingBarcodes.some((b) => b.code === code) ||
      (editing?.barcodes.some((b) => b.code === code && !deactivateIds.includes(b.id)) ?? false)
    ) {
      setModalError(`Barcode "${code}" is already in this product's list.`);
      if (kind === 'BOX') {
        setBoxScanInput('');
        boxScanInputRef.current?.focus();
      } else {
        setScanInput('');
        scanInputRef.current?.focus();
      }
      return;
    }
    setModalError(null);
    setPendingBarcodes((prev) => [
      ...prev,
      { code, label: kind === 'BOX' ? buildBoxBarcodeLabel() : '' },
    ]);
    if (kind === 'BOX') {
      setBoxScanInput('');
      boxScanInputRef.current?.focus();
    } else {
      setScanInput('');
      scanInputRef.current?.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.groceryProducts) return;

    // If user typed/scanned a Piece or Box barcode and clicked Save directly without pressing + Add
    const extraPcsBarcode = scanInput.trim();
    const extraBoxBarcode = boxScanInput.trim();
    const allNewBarcodes = [...pendingBarcodes];
    if (extraPcsBarcode && !allNewBarcodes.some((b) => b.code === extraPcsBarcode)) {
      allNewBarcodes.push({ code: extraPcsBarcode, label: '' });
    }
    if (extraBoxBarcode && !allNewBarcodes.some((b) => b.code === extraBoxBarcode)) {
      allNewBarcodes.push({ code: extraBoxBarcode, label: buildBoxBarcodeLabel() });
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
          categoryId,
          unitType,
          sellingPricePkr: sellingPricePkr.trim(),
          lowStockThreshold: parsedThreshold,
          packSizeInput: packSizeInput.trim() || null,
          packUnitLabel: packSizeInput.trim() ? packUnitLabel.trim() || 'Box' : null,
          packPricePkr: boxPricePkr.trim() || null,
          isActive,
          costPkr: initialCostPkr.trim() || null,
          stockInput: initialStockInput.trim() !== '' ? initialStockInput.trim() : null,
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
          brand: null,
          categoryId,
          unitType,
          sellingPricePkr: sellingPricePkr.trim(),
          lowStockThreshold: parsedThreshold,
          packSizeInput: packSizeInput.trim() || null,
          packUnitLabel: packSizeInput.trim() ? packUnitLabel.trim() || 'Box' : null,
          packPricePkr: boxPricePkr.trim() || null,
          isQuickTap: false,
          barcodes: allNewBarcodes.map((b) => ({
            code: b.code,
            label: b.label || null,
          })),
          generateInternalBarcode: false,
          initialStockInput: initialStockInput.trim() || null,
          initialCostPkr: initialCostPkr.trim() || null,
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div>
          <h2 className="card-title" style={{ margin: 0 }}>Grocery Products</h2>
          <p className="card-subtitle" style={{ margin: 0 }}>
            <strong>↑↓←→</strong> Excel navigation · <strong>Enter</strong> inline edit / Barcodes · <strong>F2</strong> New Product
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreateModal}>
          <Plus size={15} />
          Add Product (F2)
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

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: onlyLowStock ? '#b91c1c' : '#334155' }}>
            <input
              type="checkbox"
              checked={onlyLowStock}
              onChange={(e) => setOnlyLowStock(e.target.checked)}
            />
            Low / 0 / Minus Stock Only
          </label>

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

        {loading ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
            Loading grocery products...
          </div>
        ) : products.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
            No products found. Click <strong>Add Product</strong> to add your first grocery item.
          </div>
        ) : (
          <div className="excel-grid-wrap">
            <table className="excel-grid-table">
              <thead>
                <tr>
                  <th style={{ background: '#cbd5e1', color: '#0f172a', textAlign: 'center', width: 42 }}>#</th>
                  <th style={{ background: '#e0f2fe', color: '#0369a1', textAlign: 'left', width: 96 }}>Item No</th>
                  <th style={{ background: '#f1f5f9', color: '#0f172a', textAlign: 'left' }}>Product Name</th>
                  <th style={{ background: '#f1f5f9', color: '#334155', textAlign: 'center', width: 64 }}>Unit</th>
                  <th style={{ background: '#fef3c7', color: '#92400e', textAlign: 'right', width: 86 }}>Cost</th>
                  <th style={{ background: '#dbeafe', color: '#1e40af', textAlign: 'right', width: 92 }}>Retail</th>
                  <th style={{ background: '#dcfce7', color: '#15803d', textAlign: 'right', width: 84 }}>Margin</th>
                  <th style={{ background: '#ccfbf1', color: '#0f766e', textAlign: 'right', width: 92 }}>Stock</th>
                  <th style={{ background: '#f1f5f9', color: '#0f172a', textAlign: 'center', width: 136 }}>Barcodes</th>
                  <th style={{ background: '#f1f5f9', color: '#0f172a', textAlign: 'center', width: 146 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleProducts.map((p, idx) => {
                  const avail = p.availableQty ?? 0;
                  const marginPaisa = p.unitMarginPaisa ? BigInt(p.unitMarginPaisa) : null;
                  const isRowSelected = idx === selectedRowIdx;
                  const activeCellStyle = (col: number): React.CSSProperties =>
                    isRowSelected && selectedColIdx === col
                      ? {
                          outline: '2px solid #15803d',
                          outlineOffset: '-2px',
                          background: '#ffffff',
                        }
                      : {};

                  const isEditingThis = (col: number) =>
                    editingCell?.productId === p.id && editingCell.colIdx === col;

                  return (
                    <tr
                      key={p.id}
                      ref={(el) => {
                        rowRefs.current[idx] = el;
                      }}
                      onClick={() => setSelectedRowIdx(idx)}
                      className={isRowSelected ? 'excel-row-selected' : undefined}
                      style={{ opacity: p.isActive ? 1 : 0.6, cursor: 'pointer' }}
                    >
                      <td className="excel-row-gutter tabular-nums">{idx + 1}</td>
                      <td className="mono tabular-nums" style={{ color: '#0369a1', fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {p.code}
                      </td>
                      <td
                        onClick={() => {
                          setSelectedRowIdx(idx);
                          setSelectedColIdx(0);
                        }}
                        onDoubleClick={() => startInlineEditCell(p, 0)}
                        style={{ fontWeight: 700, color: '#0f172a', ...activeCellStyle(0) }}
                      >
                        {isEditingThis(0) ? (
                          <input
                            autoFocus
                            type="text"
                            className="input"
                            style={{ padding: '2px 6px', fontSize: 12.5, fontWeight: 700 }}
                            value={editingCell?.value ?? ''}
                            onChange={(e) =>
                              setEditingCell((prev) => (prev ? { ...prev, value: e.target.value } : null))
                            }
                            onBlur={() => void commitInlineEdit()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitInlineEdit();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCell(null);
                              }
                            }}
                          />
                        ) : (
                          <>
                            {p.name}
                            {p.brand && (
                              <span style={{ fontWeight: 500, color: '#64748b', marginLeft: 6, fontSize: 11.5 }}>
                                ({p.brand})
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td style={{ textAlign: 'center', color: '#475569', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {p.unitLabel}
                      </td>
                      <td
                        onClick={() => {
                          setSelectedRowIdx(idx);
                          setSelectedColIdx(1);
                        }}
                        onDoubleClick={() => startInlineEditCell(p, 1)}
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          background: isRowSelected ? undefined : '#fffbeb',
                          ...activeCellStyle(1),
                        }}
                        className="tabular-nums"
                      >
                        {isEditingThis(1) ? (
                          <input
                            autoFocus
                            type="text"
                            inputMode="decimal"
                            className="input tabular-nums"
                            style={{ padding: '2px 5px', fontSize: 12.5, textAlign: 'right', width: 70 }}
                            value={editingCell?.value ?? ''}
                            onChange={(e) =>
                              setEditingCell((prev) => (prev ? { ...prev, value: e.target.value } : null))
                            }
                            onBlur={() => void commitInlineEdit()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitInlineEdit();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCell(null);
                              }
                            }}
                          />
                        ) : (
                          <strong style={{ color: '#92400e' }}>
                            {p.unitCostPaisa ? formatPaisaPlain(BigInt(p.unitCostPaisa)) : '—'}
                          </strong>
                        )}
                      </td>
                      <td
                        onClick={() => {
                          setSelectedRowIdx(idx);
                          setSelectedColIdx(2);
                        }}
                        onDoubleClick={() => startInlineEditCell(p, 2)}
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          background: isRowSelected ? undefined : '#eff6ff',
                          ...activeCellStyle(2),
                        }}
                        className="tabular-nums"
                      >
                        {isEditingThis(2) ? (
                          <input
                            autoFocus
                            type="text"
                            inputMode="decimal"
                            className="input tabular-nums"
                            style={{ padding: '2px 5px', fontSize: 12.5, textAlign: 'right', width: 74 }}
                            value={editingCell?.value ?? ''}
                            onChange={(e) =>
                              setEditingCell((prev) => (prev ? { ...prev, value: e.target.value } : null))
                            }
                            onBlur={() => void commitInlineEdit()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitInlineEdit();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCell(null);
                              }
                            }}
                          />
                        ) : (
                          <strong style={{ color: '#1e40af' }}>
                            {formatPaisaPlain(BigInt(p.sellingPricePaisa))}
                          </strong>
                        )}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', background: isRowSelected ? undefined : marginPaisa !== null && marginPaisa < 0n ? '#fef2f2' : '#f0fdf4' }} className="tabular-nums">
                        {marginPaisa === null ? (
                          <span style={{ color: 'var(--text-muted)' }}>—</span>
                        ) : (
                          <strong style={{ color: marginPaisa >= 0n ? '#15803d' : '#b91c1c' }}>
                            {formatPaisaPlain(marginPaisa)}
                          </strong>
                        )}
                      </td>
                      <td
                        onClick={() => {
                          setSelectedRowIdx(idx);
                          setSelectedColIdx(3);
                        }}
                        onDoubleClick={() => startInlineEditCell(p, 3)}
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          background: isRowSelected ? undefined : '#f0fdfa',
                          ...activeCellStyle(3),
                        }}
                        className="tabular-nums"
                      >
                        {isEditingThis(3) ? (
                          <input
                            autoFocus
                            type="text"
                            inputMode={p.allowDecimalQty ? 'decimal' : 'numeric'}
                            className="input tabular-nums"
                            style={{ padding: '2px 5px', fontSize: 12.5, textAlign: 'right', width: 74 }}
                            value={editingCell?.value ?? ''}
                            onChange={(e) =>
                              setEditingCell((prev) => (prev ? { ...prev, value: e.target.value } : null))
                            }
                            onBlur={() => void commitInlineEdit()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitInlineEdit();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCell(null);
                              }
                            }}
                          />
                        ) : (
                          <strong style={{ color: avail <= 0 ? '#b91c1c' : '#0f766e' }}>
                            {p.availableQtyDisplay ?? `${avail} ${p.unitLabel}`}
                          </strong>
                        )}
                      </td>
                      <td
                        onClick={() => {
                          setSelectedRowIdx(idx);
                          setSelectedColIdx(4);
                        }}
                        style={{ textAlign: 'center', whiteSpace: 'nowrap', ...activeCellStyle(4) }}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRowIdx(idx);
                            setSelectedColIdx(4);
                            setBarcodeViewTarget(p);
                            setBarcodeViewFilter('');
                            setPopupScanCode('');
                            setPopupScanLabel('');
                            setPopupError(null);
                          }}
                          title="Click or press Enter to view / scan barcodes directly"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: p.barcodes.length > 0 ? '#f0fdf4' : '#f8fafc',
                            border: `1px solid ${p.barcodes.length > 0 ? '#86efac' : '#cbd5e1'}`,
                            color: p.barcodes.length > 0 ? '#14532d' : '#475569',
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <Barcode size={12} />
                          <span>{p.barcodes.length > 0 ? `${p.barcodes.length} · View / Add` : '+ Add'}</span>
                        </button>
                      </td>
                      <td
                        onClick={() => {
                          setSelectedRowIdx(idx);
                          setSelectedColIdx(5);
                        }}
                        style={{ textAlign: 'center', whiteSpace: 'nowrap', ...activeCellStyle(5) }}
                      >
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '2px 8px', fontSize: 11.5 }}
                            title="View Sale & Purchase History"
                            onClick={(e) => {
                              e.stopPropagation();
                              setHistoryTarget(p);
                            }}
                          >
                            <History size={12} />
                            History
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '2px 9px', fontSize: 11.5 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRowIdx(idx);
                              setSelectedColIdx(5);
                              openEditModal(p);
                            }}
                          >
                            <Edit3 size={12} />
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor && (
          <div style={{ marginTop: 6, textAlign: 'center' }}>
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

      <Modal
        open={modalOpen}
        title={editing ? `Edit Product — ${editing.name}` : 'Add New Grocery Product'}
        onClose={() => !saving && setModalOpen(false)}
        maxWidth={640}
      >
        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {modalError && <div className="alert alert-error">{modalError}</div>}

          {/* Step 1: Item # & Name */}
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 10,
              padding: 12,
              display: 'grid',
              gridTemplateColumns: '0.72fr 1.68fr',
              gap: 10,
            }}
          >
            <div>
              <label className="field-label" style={{ color: '#0369a1', fontWeight: 700 }}>
                Item No (Auto: 1, 2, 3...)
              </label>
              <input
                type="text"
                className="input mono"
                style={{ fontWeight: 700, borderColor: '#bae6fd', background: '#ffffff' }}
                value={itemCode}
                onChange={(e) => setItemCode(e.target.value)}
                placeholder="Auto (1, 2, 3...)"
              />
            </div>
            <div>
              <label className="field-label" style={{ color: '#0f172a', fontWeight: 700 }}>
                Product Name *
              </label>
              <input
                autoFocus
                type="text"
                className="input"
                style={{ fontWeight: 700, fontSize: 14, background: '#ffffff' }}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Biscuits Rs. 50 / Cheeni (Sugar)"
              />
            </div>
          </div>

          {/* Step 2: Color-Coded Cost, Retail, Stock + Live Profit Margin Pill */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
            <div style={{ background: '#fffbeb', border: '1.5px solid #fcd34d', borderRadius: 10, padding: '8px 10px' }}>
              <CurrencyInput
                label="Khareed Cost"
                value={initialCostPkr}
                onChange={setInitialCostPkr}
                required={false}
                placeholder="e.g. 40"
              />
            </div>
            <div style={{ background: '#eff6ff', border: '1.5px solid #93c5fd', borderRadius: 10, padding: '8px 10px' }}>
              <CurrencyInput
                label={`Retail / Sale *`}
                value={sellingPricePkr}
                onChange={setSellingPricePkr}
                placeholder="e.g. 50"
                required
              />
            </div>
            <div style={{ background: '#f0fdfa', border: '1.5px solid #5eead4', borderRadius: 10, padding: '8px 10px' }}>
              <label className="field-label" style={{ color: '#0f766e', fontWeight: 700, marginBottom: 4 }}>
                {editing ? 'Current Stock' : 'Stock Qty'} ({unitType === 'KG' ? 'kg' : unitType === 'LITER' ? 'liter' : unitType === 'GRAM' ? 'g' : 'pcs'})
              </label>
              <input
                type="text"
                className="input tabular-nums"
                style={{ fontWeight: 700, background: '#ffffff' }}
                value={initialStockInput}
                onChange={(e) => setInitialStockInput(e.target.value)}
                placeholder={unitType === 'KG' ? 'e.g. 50' : unitType === 'LITER' ? 'e.g. 20' : 'e.g. 24'}
              />
            </div>
          </div>

          {/* Live Profit / Margin Preview Bar */}
          {(() => {
            const costP = initialCostPkr.trim() ? tryParsePkrToPaisa(initialCostPkr.trim()) : null;
            const sellP = sellingPricePkr.trim() ? tryParsePkrToPaisa(sellingPricePkr.trim()) : null;
            if (costP === null || sellP === null || sellP <= 0n) return null;
            const marginP = sellP - costP;
            const pctBps = (marginP * 1000n) / sellP;
            const pctStr = `${(Number(pctBps) / 10).toFixed(1)}%`;
            const isProfit = marginP >= 0n;
            return (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: isProfit ? '#dcfce7' : '#fee2e2',
                  border: `1px solid ${isProfit ? '#86efac' : '#fca5a5'}`,
                  color: isProfit ? '#14532d' : '#991b1b',
                  fontSize: 13,
                  fontWeight: 700,
                }}
              >
                <span>Live Profit / Margin per {unitType === 'KG' ? 'kg' : unitType === 'LITER' ? 'liter' : unitType === 'GRAM' ? 'g' : 'pc'}:</span>
                <span className="tabular-nums" style={{ fontSize: 14.5 }}>
                  {formatPaisaPlain(marginP)} ({pctStr})
                </span>
              </div>
            );
          })()}

          {/* Unit & Pack Size (1 Box = ? pcs) */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 0.95fr 0.95fr', gap: 10 }}>
            <div>
              <label className="field-label">Unit</label>
              <select
                className="input"
                value={unitType}
                onChange={(e) => {
                  const next = e.target.value as GroceryUnitType;
                  setUnitType(next);
                  if (!packSizeInput) {
                    setPackUnitLabel(next === 'KG' ? 'Bori' : 'Box');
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
            <div>
              <label className="field-label">Pack Size (1 {packUnitLabel || 'Box'} = ?)</label>
              <input
                type="text"
                className="input"
                value={packSizeInput}
                onChange={(e) => setPackSizeInput(e.target.value)}
                placeholder={unitType === 'KG' ? 'e.g. 50 kg' : 'e.g. 24 pcs'}
              />
            </div>
            <div>
              <label className="field-label">Pack Type</label>
              <select
                className="input"
                value={packUnitLabel}
                onChange={(e) => {
                  const nextLabel = e.target.value;
                  setPackUnitLabel(nextLabel);
                  if (nextLabel === 'Dozen' && !packSizeInput.trim()) {
                    setPackSizeInput('12');
                  }
                }}
              >
                <option value="Box">Box</option>
                <option value="Dozen">Dozen (12 pcs)</option>
                <option value="Pet">Pet (Bottles)</option>
                <option value="Packet">Packet</option>
                <option value="Carton">Carton</option>
                <option value="Bori">Bori</option>
              </select>
            </div>
          </div>

          {/* Separate Piece Barcode (1 pc) & Box Barcode + Box Rate (Full Box) */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.35fr', gap: 10, alignItems: 'end' }}>
            {/* Piece Barcode */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#14532d' }}>
                <Barcode size={14} />
                Piece Barcode (1 {unitType === 'KG' ? 'kg' : unitType === 'LITER' ? 'L' : unitType === 'GRAM' ? 'g' : 'pc'})
              </label>
              <div style={{ display: 'flex', gap: 5 }}>
                <input
                  ref={scanInputRef}
                  type="text"
                  className="input mono"
                  style={{ flex: 1 }}
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddBarcodeChip('PCS');
                    }
                  }}
                  placeholder="Scan 1 piece barcode..."
                />
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '6px 10px', fontWeight: 700, color: '#14532d' }}
                  onClick={() => handleAddBarcodeChip('PCS')}
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>

            {/* Box / Carton Barcode + Box Rate */}
            <div style={{ display: 'grid', gridTemplateColumns: '0.68fr 1.32fr', gap: 6, alignItems: 'end' }}>
              <div>
                <label className="field-label" style={{ fontWeight: 700, color: '#92400e', whiteSpace: 'nowrap' }}>
                  {packUnitLabel || 'Box'} Rate
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  className="input tabular-nums"
                  style={{ borderColor: '#fcd34d', background: '#fffbeb', fontWeight: 700 }}
                  value={boxPricePkr}
                  onChange={(e) => setBoxPricePkr(e.target.value)}
                  placeholder="e.g. 380"
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#92400e' }}>
                  <Barcode size={14} />
                  {packUnitLabel || 'Box'} Barcode {packSizeInput.trim() ? `(${packSizeInput.trim()})` : ''}
                </label>
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    ref={boxScanInputRef}
                    type="text"
                    className="input mono"
                    style={{ flex: 1, borderColor: '#fcd34d' }}
                    value={boxScanInput}
                    onChange={(e) => setBoxScanInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddBarcodeChip('BOX');
                      }
                    }}
                    placeholder="Scan box barcode..."
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '6px 10px', fontWeight: 700, color: '#92400e', borderColor: '#fcd34d', background: '#fffbeb' }}
                    onClick={() => handleAddBarcodeChip('BOX')}
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Added Piece & Box Barcodes */}
          {((editing?.barcodes.filter((b) => !deactivateIds.includes(b.id)).length ?? 0) > 0 ||
            pendingBarcodes.length > 0) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {editing?.barcodes
                .filter((b) => !deactivateIds.includes(b.id))
                .map((b) => {
                  const boxMatch = /^BOX(?::(\d+))?$/i.exec(b.label ?? '');
                  const isBox = Boolean(boxMatch);
                  const boxPriceLabel = boxMatch?.[1] ? ` · Rs ${formatPaisaPlain(BigInt(boxMatch[1]))}` : '';
                  return (
                    <span
                      key={b.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '4px 8px',
                        borderRadius: 8,
                        background: isBox ? '#fffbeb' : '#ffffff',
                        border: `1px solid ${isBox ? '#f59e0b' : '#bbf7d0'}`,
                        fontSize: 12,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          padding: '1px 5px',
                          borderRadius: 4,
                          background: isBox ? '#fde68a' : '#dcfce7',
                          color: isBox ? '#92400e' : '#14532d',
                        }}
                      >
                        {isBox ? `${(packUnitLabel || 'BOX').toUpperCase()}${boxPriceLabel}` : 'PCS'}
                      </span>
                      <span className="mono" style={{ fontWeight: 600 }}>{b.code}</span>
                      {b.label && !isBox && <span style={{ color: '#14532d' }}>({b.label})</span>}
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
                  );
                })}
              {pendingBarcodes.map((b, idx) => {
                const boxMatch = /^BOX(?::(\d+))?$/i.exec(b.label ?? '');
                const isBox = Boolean(boxMatch);
                const boxPriceLabel = boxMatch?.[1] ? ` · Rs ${formatPaisaPlain(BigInt(boxMatch[1]))}` : '';
                return (
                  <span
                    key={`${b.code}-${idx}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '4px 8px',
                      borderRadius: 8,
                      background: isBox ? '#fef3c7' : '#dcfce7',
                      border: `1px solid ${isBox ? '#d97706' : '#16a34a'}`,
                      fontSize: 12,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 800,
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: isBox ? '#f59e0b' : '#15803d',
                        color: '#ffffff',
                      }}
                    >
                      {isBox ? `${(packUnitLabel || 'BOX').toUpperCase()}${boxPriceLabel}` : 'PCS'}
                    </span>
                    <span className="mono" style={{ fontWeight: 700 }}>{b.code}</span>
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
                );
              })}
            </div>
          )}

          {editing && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>Active</span>
              </label>
            </div>
          )}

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

              {/* Direct Scan & Add Barcodes Right Inside Popup */}
              <form
                onSubmit={(e) => void handlePopupAddBarcode(e)}
                style={{
                  display: 'flex',
                  gap: 6,
                  flexWrap: 'wrap',
                  padding: '10px',
                  borderRadius: 8,
                  background: '#f0fdf4',
                  border: '1.5px dashed #15803d',
                }}
              >
                <input
                  ref={popupScanInputRef}
                  autoFocus
                  type="text"
                  className="input mono"
                  style={{ flex: '1.4 1 180px', fontSize: 13 }}
                  placeholder="Scan new barcode & press Enter..."
                  value={popupScanCode}
                  onChange={(e) => setPopupScanCode(e.target.value)}
                  disabled={popupBusy}
                />
                <input
                  type="text"
                  className="input"
                  style={{ flex: '1 1 120px', fontSize: 12.5 }}
                  placeholder="Flavor / label (opt.)"
                  value={popupScanLabel}
                  onChange={(e) => setPopupScanLabel(e.target.value)}
                  disabled={popupBusy}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ padding: '6px 12px', fontSize: 12.5 }}
                  disabled={popupBusy || !popupScanCode.trim()}
                >
                  <Plus size={14} />
                  {popupBusy ? 'Adding...' : 'Add'}
                </button>
              </form>

              {popupError && (
                <div className="alert alert-error" style={{ marginBottom: 0, padding: '6px 10px', fontSize: 12 }}>
                  {popupError}
                </div>
              )}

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
                  maxHeight: 300,
                  overflowY: 'auto',
                  border: '1px solid #cbd5e1',
                  borderRadius: 8,
                }}
              >
                <table className="pos-bill-table">
                  <thead>
                    <tr>
                      <th style={{ width: 48, textAlign: 'center' }}>Sr.#</th>
                      <th>Barcode Number</th>
                      <th>Label / Flavor</th>
                      <th style={{ width: 44, textAlign: 'center' }}>Del</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={4} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>
                          No barcodes yet. Scan above to add directly!
                        </td>
                      </tr>
                    ) : (
                      filtered.map((b, idx) => (
                        <tr key={b.id}>
                          <td className="tabular-nums" style={{ textAlign: 'center', fontWeight: 700 }}>
                            {idx + 1}
                          </td>
                          <td className="mono" style={{ fontWeight: 700, color: '#0f172a' }}>
                            {b.code}
                          </td>
                          <td style={{ color: b.label ? '#14532d' : '#94a3b8', fontWeight: b.label ? 600 : 400 }}>
                            {b.label || '—'}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '2px 5px', color: '#b91c1c' }}
                              disabled={popupBusy}
                              onClick={() => void handlePopupRemoveBarcode(b.id)}
                              title="Remove barcode"
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setBarcodeViewTarget(null)}
                >
                  Done
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>
      <ProductHistoryModal
        open={Boolean(historyTarget)}
        product={historyTarget}
        onClose={() => setHistoryTarget(null)}
      />
    </div>
  );
}
