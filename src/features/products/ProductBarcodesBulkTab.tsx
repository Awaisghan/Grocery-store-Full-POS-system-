import { useCallback, useEffect, useRef, useState } from 'react';
import { Barcode, Plus, RefreshCw, ScanBarcode, Search, Trash2 } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import type { GroceryProductItem } from '../../types/ipc';

interface ProductBarcodesBulkTabProps {
  initialProductId?: string;
}

export function ProductBarcodesBulkTab({ initialProductId }: ProductBarcodesBulkTabProps = {}) {
  const [products, setProducts] = useState<GroceryProductItem[]>([]);
  const [selectedId, setSelectedId] = useState(initialProductId ?? '');
  const [scanToSearch, setScanToSearch] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [newLabel, setNewLabel] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const newBarcodeInputRef = useRef<HTMLInputElement | null>(null);

  const loadProducts = useCallback(async (keepSelectedId?: string) => {
    if (!window.poshak?.groceryProducts) return;
    setLoading(true);
    try {
      const res = await window.poshak.groceryProducts.list({
        limit: 100,
        includeInactive: false,
      });
      if (res.ok) {
        setProducts(res.data.items);
        setSelectedId((prev) => {
          const target = keepSelectedId ?? prev;
          if (target && res.data.items.some((p) => p.id === target)) {
            return target;
          }
          return res.data.items[0]?.id ?? '';
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    window.poshak?.groceryProducts
      .list({ limit: 100, includeInactive: false })
      .then((res) => {
        if (cancelled) return;
        setLoading(false);
        if (res.ok) {
          setProducts(res.data.items);
          if (initialProductId && res.data.items.some((p) => p.id === initialProductId)) {
            setSelectedId(initialProductId);
          } else if (res.data.items.length > 0) {
            setSelectedId(res.data.items[0].id);
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialProductId]);

  const selectedProduct = products.find((p) => p.id === selectedId) ?? null;

  const handleSearchSelect = async () => {
    const q = scanToSearch.trim();
    if (!q || !window.poshak?.groceryProducts) return;
    setError(null);
    setSuccessMsg(null);

    const res = await window.poshak.groceryProducts.list({
      limit: 20,
      search: q,
      includeInactive: false,
    });
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    if (res.data.items.length === 0) {
      setError(`No product found matching "${q}".`);
      return;
    }
    const found = res.data.items[0];
    setProducts((prev) => {
      if (prev.some((p) => p.id === found.id)) return prev;
      return [found, ...prev];
    });
    setSelectedId(found.id);
    setSuccessMsg(`Selected "${found.name}" (${found.sellingPricePkr}). Ready to scan new barcodes.`);
    window.setTimeout(() => newBarcodeInputRef.current?.focus(), 40);
  };

  const handleAddBarcode = async () => {
    if (!selectedProduct || !window.poshak?.groceryProducts) return;
    const code = newBarcode.trim();
    if (!code) return;

    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await window.poshak.groceryProducts.update({
        id: selectedProduct.id,
        addBarcodes: [{ code, label: newLabel.trim() || null }],
      });
      if (!res.ok) {
        setError(res.error.message);
        setNewBarcode('');
        newBarcodeInputRef.current?.focus();
        return;
      }
      setProducts((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
      setNewBarcode('');
      setNewLabel('');
      setSuccessMsg(`Added barcode ${code} to "${res.data.name}" (Total: ${res.data.barcodes.length}).`);
      newBarcodeInputRef.current?.focus();
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveBarcode = async (barcodeId: string, code: string) => {
    if (!selectedProduct || !window.poshak?.groceryProducts) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await window.poshak.groceryProducts.update({
        id: selectedProduct.id,
        deactivateBarcodeIds: [barcodeId],
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setProducts((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
      setSuccessMsg(`Removed barcode ${code}.`);
    } finally {
      setSaving(false);
    }
  };

  const handleClearAll = async () => {
    if (!selectedProduct || selectedProduct.barcodes.length === 0 || !window.poshak?.groceryProducts) {
      return;
    }
    const ok = window.confirm(
      `Remove all ${selectedProduct.barcodes.length} barcode(s) from "${selectedProduct.name}"?`,
    );
    if (!ok) return;

    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await window.poshak.groceryProducts.update({
        id: selectedProduct.id,
        deactivateBarcodeIds: selectedProduct.barcodes.map((b) => b.id),
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setProducts((prev) => prev.map((p) => (p.id === res.data.id ? res.data : p)));
      setSuccessMsg(`Cleared all barcodes for "${res.data.name}".`);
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
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            marginBottom: 14,
          }}
        >
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ScanBarcode size={18} color="#14532d" />
              Product Barcode(s) — Fast Multi-Barcode Entry
            </h2>
            <p className="card-subtitle" style={{ marginBottom: 0 }}>
              Ek hi price wale items (e.g. Biscuits Half Roll / Rs. 50 Biscuits) select karein aur USB scanner se lagatar saare company barcodes add karte jayein.
            </p>
          </div>
          {selectedProduct && (
            <Badge variant="success">
              {selectedProduct.barcodes.length} Barcode{selectedProduct.barcodes.length === 1 ? '' : 's'} Linked
            </Badge>
          )}
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {successMsg && <div className="alert alert-success">{successMsg}</div>}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div>
            <label className="field-label">Scan to Search Product (Barcode / Name / Code)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <div style={{ position: 'relative', flex: 1 }}>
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
                  style={{ paddingLeft: 32 }}
                  value={scanToSearch}
                  onChange={(e) => setScanToSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSearchSelect();
                    }
                  }}
                  placeholder="Scan existing barcode or type name..."
                />
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => void handleSearchSelect()}
              >
                Find
              </button>
            </div>
          </div>

          <div>
            <label className="field-label">Select Product Manually</label>
            <select
              className="input"
              value={selectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setError(null);
                setSuccessMsg(null);
                window.setTimeout(() => newBarcodeInputRef.current?.focus(), 40);
              }}
            >
              {products.length === 0 ? (
                <option value="">No products yet — create one in Grocery Products first</option>
              ) : (
                products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sellingPricePkr} / {p.unitLabel}) — {p.barcodes.length} barcodes
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* Fast Scan New Barcode Row */}
        <div
          style={{
            padding: 14,
            borderRadius: 10,
            background: '#f0fdf4',
            border: '1.5px solid #86efac',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            alignItems: 'flex-end',
            marginBottom: 14,
          }}
        >
          <div style={{ flex: '2 1 240px' }}>
            <label className="field-label" style={{ color: '#14532d' }}>
              Scan New Barcode (Press Enter / USB Scanner Auto-Adds Immediately)
            </label>
            <input
              ref={newBarcodeInputRef}
              type="text"
              className="input mono"
              disabled={!selectedProduct || saving}
              value={newBarcode}
              onChange={(e) => setNewBarcode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddBarcode();
                }
              }}
              placeholder="Ready to scan company barcode..."
            />
          </div>

          <div style={{ flex: '1.2 1 160px' }}>
            <label className="field-label" style={{ color: '#14532d' }}>
              Item Name / Label (Optional)
            </label>
            <input
              type="text"
              className="input"
              disabled={!selectedProduct || saving}
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddBarcode();
                }
              }}
              placeholder="e.g. Super, Marie, Prince"
            />
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!selectedProduct || !newBarcode.trim() || saving}
              onClick={() => void handleAddBarcode()}
            >
              <Plus size={14} />
              Add
            </button>
            <button
              type="button"
              className="btn"
              disabled={loading || saving}
              onClick={() => void loadProducts(selectedId)}
            >
              <RefreshCw size={14} />
              Refresh
            </button>
            <button
              type="button"
              className="btn"
              disabled={!selectedProduct || selectedProduct.barcodes.length === 0 || saving}
              onClick={() => void handleClearAll()}
              style={{ color: '#b91c1c' }}
            >
              <Trash2 size={14} />
              Clear All
            </button>
          </div>
        </div>

        {/* Numbered Product(s) Barcode List (Sr.# 1, 2, 3...) */}
        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 8,
            }}
          >
            <span style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--text-primary)' }}>
              {selectedProduct
                ? `Barcodes List — ${selectedProduct.name} (${selectedProduct.sellingPricePkr} / ${selectedProduct.unitLabel})`
                : 'Barcodes List'}
            </span>
            {selectedProduct && (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Category: <strong>{selectedProduct.categoryName}</strong>
              </span>
            )}
          </div>

          {loading ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
              Loading products...
            </div>
          ) : !selectedProduct ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
              Select a product above to view or add barcodes.
            </div>
          ) : selectedProduct.barcodes.length === 0 ? (
            <div
              style={{
                padding: 24,
                textAlign: 'center',
                color: 'var(--text-muted)',
                border: '1px dashed var(--border-strong)',
                borderRadius: 8,
              }}
            >
              No barcodes linked to <strong>{selectedProduct.name}</strong> yet. Scan a barcode above to add #1!
            </div>
          ) : (
            <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: 8 }}>
              <table className="kv-table">
                <thead>
                  <tr>
                    <th style={{ width: 70 }}>Sr.#</th>
                    <th>Barcode</th>
                    <th>Item Label (Optional)</th>
                    <th>Type</th>
                    <th style={{ textAlign: 'right', width: 100 }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedProduct.barcodes.map((b, idx) => (
                    <tr key={b.id}>
                      <td className="tabular-nums" style={{ fontWeight: 700 }}>
                        {idx + 1}
                      </td>
                      <td>
                        <span
                          className="mono"
                          style={{
                            fontWeight: 700,
                            fontSize: 13.5,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Barcode size={14} color="#14532d" />
                          {b.code}
                        </span>
                      </td>
                      <td>{b.label ? <strong>{b.label}</strong> : <span style={{ color: 'var(--text-muted)' }}>—</span>}</td>
                      <td>
                        <Badge variant={b.isPrimary ? 'success' : 'neutral'}>
                          {b.symbology}
                          {b.isPrimary ? ' · Primary' : ''}
                        </Badge>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn"
                          disabled={saving}
                          onClick={() => void handleRemoveBarcode(b.id, b.code)}
                          style={{ padding: '3px 8px', fontSize: 12, color: '#b91c1c' }}
                        >
                          <Trash2 size={12} />
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
