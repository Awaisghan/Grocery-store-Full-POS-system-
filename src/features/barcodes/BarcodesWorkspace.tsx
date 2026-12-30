import { useCallback, useEffect, useState } from 'react';
import { Barcode as BarcodeIcon, Printer, RefreshCw, Search } from 'lucide-react';
import { Card } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { LabelPrintModal, type LabelTarget } from './LabelPrintModal';
import { VariantBarcodesModal } from './VariantBarcodesModal';
import type {
  AuditCursor,
  BarcodeItem,
  GroceryProductItem,
  ProductVariantItem,
} from '../../types/ipc';

function toVariantModalItem(p: GroceryProductItem): ProductVariantItem {
  return {
    id: p.id,
    designId: p.designId,
    designCode: p.code,
    designName: p.name,
    sizeId: '',
    sizeName: 'Standard',
    sizeCode: 'STD',
    colorId: '',
    colorName: 'Default',
    colorCode: 'NA',
    colorHex: null,
    sku: p.sku,
    sellingPricePaisa: p.sellingPricePaisa,
    sellingPricePkr: p.sellingPricePkr,
    isActive: p.isActive,
    designActive: true,
    sizeActive: true,
    colorActive: true,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function BarcodesWorkspace() {
  const [products, setProducts] = useState<GroceryProductItem[]>([]);
  const [nextCursor, setNextCursor] = useState<AuditCursor | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [manageVariant, setManageVariant] = useState<ProductVariantItem | null>(null);
  const [printTarget, setPrintTarget] = useState<LabelTarget | null>(null);
  const [printingProductId, setPrintingProductId] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    if (!window.poshak?.groceryProducts) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await window.poshak.groceryProducts.list({
        limit: 30,
        search: search.trim() || undefined,
        includeInactive: false,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setProducts(res.data.items);
      setNextCursor(res.data.nextCursor);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadProducts();
    }, 120);
    return () => clearTimeout(t);
  }, [loadProducts]);

  const handleLoadMore = async () => {
    if (!window.poshak?.groceryProducts || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await window.poshak.groceryProducts.list({
        limit: 30,
        cursor: nextCursor,
        search: search.trim() || undefined,
        includeInactive: false,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setProducts((prev) => [...prev, ...res.data.items]);
      setNextCursor(res.data.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleQuickPrint = async (p: GroceryProductItem) => {
    if (!window.poshak?.barcodes || printingProductId) return;
    setPrintingProductId(p.id);
    setError(null);
    try {
      const res = await window.poshak.barcodes.list({ variantId: p.id, includeInactive: false });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      const primary: BarcodeItem | undefined =
        res.data.find((b) => b.isPrimary && b.isActive) ?? res.data[0];

      if (!primary) {
        setManageVariant(toVariantModalItem(p));
        return;
      }

      setPrintTarget({
        code: primary.code,
        symbology: primary.symbology,
        productName: p.name,
        designCode: p.code,
        sizeName: 'Standard',
        colorName: 'Default',
        sku: p.sku,
        priceDisplay: `Rs. ${p.sellingPricePkr}`,
      });
    } finally {
      setPrintingProductId(null);
    }
  };

  const columns: ColumnDef<GroceryProductItem>[] = [
    {
      key: 'itemNo',
      header: 'Item No',
      render: (p) => (
        <strong className="mono" style={{ color: '#0369a1', fontSize: 12.5 }}>
          {p.code}
        </strong>
      ),
    },
    {
      key: 'name',
      header: 'Product Name',
      render: (p) => <strong style={{ color: '#0f172a', fontSize: 13.5 }}>{p.name}</strong>,
    },
    {
      key: 'cost',
      header: 'Cost',
      render: (p) => (
        <span className="tabular-nums" style={{ fontWeight: 700, color: '#92400e' }}>
          {p.unitCostDisplay ?? '—'}
        </span>
      ),
    },
    {
      key: 'price',
      header: 'Selling Price',
      render: (p) => (
        <strong className="tabular-nums" style={{ color: '#1e40af' }}>
          {p.sellingPricePkr}
        </strong>
      ),
    },
    {
      key: 'quantity',
      header: 'Quantity',
      render: (p) => {
        const qty = p.availableQty ?? 0;
        return (
          <strong className="tabular-nums" style={{ color: qty <= 0 ? '#b91c1c' : '#0f766e' }}>
            {p.availableQtyDisplay ?? `${qty} ${p.unitLabel}`}
          </strong>
        );
      },
    },
    {
      key: 'actions',
      header: 'Barcodes & Labels',
      render: (p) => (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn"
            style={{ padding: '4px 9px', fontSize: 12 }}
            onClick={() => setManageVariant(toVariantModalItem(p))}
          >
            <BarcodeIcon size={13} /> Manage Barcodes ({p.barcodes.length})
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '4px 9px', fontSize: 12 }}
            disabled={printingProductId === p.id}
            onClick={() => void handleQuickPrint(p)}
          >
            <Printer size={13} /> {printingProductId === p.id ? 'Loading...' : 'Print Label'}
          </button>
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Card
        title="Print Stickers & Barcodes (38×25mm)"
        subtitle="Search by Product Name, Item #, or Barcode — manage barcodes and print thermal grocery stickers."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {error && <div className="alert alert-error">{error}</div>}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 260 }}>
                <Search
                  size={14}
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30, width: '100%' }}
                  placeholder="Search by Product Name, Item #, or scan/type Barcode..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="btn"
                disabled={loading}
                onClick={() => void loadProducts()}
              >
                <RefreshCw size={14} /> Refresh
              </button>
            </div>

            <DataTable
              columns={columns}
              rows={products}
              rowKey={(p) => p.id}
              emptyMessage={
                loading
                  ? 'Loading products...'
                  : 'No products found matching your search.'
              }
            />

            {nextCursor && (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? 'Loading more...' : 'Load More Products'}
                </button>
              </div>
            )}
        </div>
      </Card>

      <VariantBarcodesModal
        open={Boolean(manageVariant)}
        variant={manageVariant}
        onClose={() => {
          setManageVariant(null);
          void loadProducts();
        }}
      />

      <LabelPrintModal
        open={Boolean(printTarget)}
        target={printTarget}
        onClose={() => setPrintTarget(null)}
      />
    </div>
  );
}
