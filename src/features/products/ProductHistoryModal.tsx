import { useEffect, useState } from 'react';
import { Eye, ShoppingBag, ShoppingCart } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Modal } from '../../components/ui/Modal';
import { PurchaseDetailModal } from '../purchases/PurchaseDetailModal';
import { SaleDetailModal } from '../pos/SaleDetailModal';
import type {
  GroceryProductItem,
  PurchaseInvoiceItemRecord,
  SaleRecord,
} from '../../types/ipc';

interface ProductHistoryModalProps {
  open: boolean;
  product: GroceryProductItem | null;
  onClose: () => void;
}

type HistoryData = NonNullable<
  Awaited<ReturnType<NonNullable<typeof window.poshak>['groceryProducts']['history']>> extends infer R
    ? R extends { ok: true; data: infer D }
      ? D
      : never
    : never
>;

export function ProductHistoryModal({ open, product, onClose }: ProductHistoryModalProps) {
  const [tab, setTab] = useState<'purchases' | 'sales'>('purchases');
  const [data, setData] = useState<HistoryData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewPurchase, setViewPurchase] = useState<PurchaseInvoiceItemRecord | null>(null);
  const [viewSale, setViewSale] = useState<SaleRecord | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !product || !window.poshak?.groceryProducts) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      window.poshak?.groceryProducts
        .history({ id: product.id, limit: 60 })
        .then((res) => {
          if (cancelled) return;
          setLoading(false);
          if (!res.ok) {
            setError(res.error.message);
            return;
          }
          setData(res.data);
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [open, product]);

  const handleOpenPurchaseBill = async (invoiceId: string) => {
    if (!window.poshak?.purchases || openingId) return;
    setOpeningId(invoiceId);
    try {
      const res = await window.poshak.purchases.get({ id: invoiceId });
      if (res.ok) setViewPurchase(res.data);
    } finally {
      setOpeningId(null);
    }
  };

  const handleOpenSaleBill = async (saleId: string) => {
    if (!window.poshak?.sales || openingId) return;
    setOpeningId(saleId);
    try {
      const res = await window.poshak.sales.get({ id: saleId });
      if (res.ok) setViewSale(res.data);
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <>
      <Modal
        open={open && Boolean(product)}
        title={
          product ? `Sale & Purchase History — ${product.name} (Item No: ${product.code})` : 'History'
        }
        onClose={onClose}
        maxWidth={820}
      >
        {product && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {error && <div className="alert alert-error">{error}</div>}

            {/* Summary Strip */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
              <div style={{ padding: '8px 10px', borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Current Stock</div>
                <div className="tabular-nums" style={{ fontSize: 16, fontWeight: 800, color: (data?.product.availableQty ?? product.availableQty ?? 0) <= 0 ? '#b91c1c' : '#0f766e' }}>
                  {data?.product.availableQtyDisplay ?? product.availableQtyDisplay ?? '0'}
                </div>
              </div>
              <div style={{ padding: '8px 10px', borderRadius: 8, background: '#fffbeb', border: '1px solid #fcd34d' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#92400e' }}>Total Purchased</div>
                <div className="tabular-nums" style={{ fontSize: 16, fontWeight: 800, color: '#92400e' }}>
                  {data?.totalPurchasedQtyDisplay ?? '—'}
                </div>
              </div>
              <div style={{ padding: '8px 10px', borderRadius: 8, background: '#eff6ff', border: '1px solid #93c5fd' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#1e40af' }}>Total Sold</div>
                <div className="tabular-nums" style={{ fontSize: 16, fontWeight: 800, color: '#1e40af' }}>
                  {data?.totalSoldQtyDisplay ?? '—'}
                </div>
              </div>
              <div style={{ padding: '8px 10px', borderRadius: 8, background: '#f0fdf4', border: '1px solid #86efac' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#14532d' }}>Cost / Sale Rate</div>
                <div className="tabular-nums" style={{ fontSize: 14, fontWeight: 800, color: '#14532d' }}>
                  {product.unitCostDisplay ?? '—'} / {product.sellingPricePkr}
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className={`btn ${tab === 'purchases' ? 'btn-primary' : ''}`}
                onClick={() => setTab('purchases')}
              >
                <ShoppingCart size={14} /> Purchase History ({data?.purchases.length ?? 0})
              </button>
              <button
                type="button"
                className={`btn ${tab === 'sales' ? 'btn-primary' : ''}`}
                onClick={() => setTab('sales')}
              >
                <ShoppingBag size={14} /> Sale History ({data?.sales.length ?? 0})
              </button>
            </div>

            {loading ? (
              <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                Loading history...
              </div>
            ) : tab === 'purchases' ? (
              <div style={{ maxHeight: 360, overflowY: 'auto', border: '1px solid #cbd5e1', borderRadius: 6 }}>
                <table className="excel-grid-table">
                  <thead>
                    <tr>
                      <th style={{ background: '#14532d', color: '#fff' }}>Date</th>
                      <th style={{ background: '#14532d', color: '#fff' }}>Bill No</th>
                      <th style={{ background: '#14532d', color: '#fff' }}>Supplier</th>
                      <th style={{ textAlign: 'right', background: '#14532d', color: '#fff' }}>Qty</th>
                      <th style={{ textAlign: 'right', background: '#92400e', color: '#fff' }}>Cost Rate</th>
                      <th style={{ textAlign: 'right', background: '#0f172a', color: '#fff' }}>Total</th>
                      <th style={{ textAlign: 'center', background: '#0f172a', color: '#fff' }}>Bill</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!data || data.purchases.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                          Is product ka abhi koi purchase bill record nahi hua.
                        </td>
                      </tr>
                    ) : (
                      data.purchases.map((p) => (
                        <tr key={p.id}>
                          <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{p.invoiceDate.slice(0, 10)}</td>
                          <td className="mono" style={{ fontWeight: 700, color: '#0369a1', fontSize: 12 }}>
                            {p.invoiceNo}
                            {p.status !== 'CONFIRMED' && (
                              <span style={{ marginLeft: 5 }}>
                                <Badge variant={p.status === 'VOIDED' ? 'danger' : 'warning'}>{p.status}</Badge>
                              </span>
                            )}
                          </td>
                          <td style={{ fontWeight: 600 }}>{p.supplierName}</td>
                          <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 700 }}>
                            {p.quantityDisplay}
                            {p.packCount && p.packUnitLabel ? ` (${p.packCount} ${p.packUnitLabel})` : ''}
                          </td>
                          <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 700, color: '#92400e' }}>
                            {p.unitCostDisplay}
                          </td>
                          <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 800 }}>
                            {p.lineTotalDisplay}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '2px 8px', fontSize: 11.5 }}
                              disabled={openingId === p.invoiceId}
                              onClick={() => void handleOpenPurchaseBill(p.invoiceId)}
                            >
                              <Eye size={12} /> Open
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ maxHeight: 360, overflowY: 'auto', border: '1px solid #cbd5e1', borderRadius: 6 }}>
                <table className="excel-grid-table">
                  <thead>
                    <tr>
                      <th style={{ background: '#14532d', color: '#fff' }}>Date &amp; Time</th>
                      <th style={{ background: '#14532d', color: '#fff' }}>Invoice No</th>
                      <th style={{ background: '#14532d', color: '#fff' }}>Customer</th>
                      <th style={{ textAlign: 'right', background: '#14532d', color: '#fff' }}>Qty</th>
                      <th style={{ textAlign: 'right', background: '#1e40af', color: '#fff' }}>Sale Rate</th>
                      <th style={{ textAlign: 'right', background: '#0f172a', color: '#fff' }}>Total</th>
                      <th style={{ textAlign: 'center', background: '#0f172a', color: '#fff' }}>Bill</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!data || data.sales.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)' }}>
                          Is product ki abhi koi sale record nahi hui.
                        </td>
                      </tr>
                    ) : (
                      data.sales.map((s) => (
                        <tr key={s.id}>
                          <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>
                            {new Date(s.soldAt).toLocaleString('en-GB', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="mono" style={{ fontWeight: 700, color: '#0369a1', fontSize: 12 }}>
                            {s.invoiceNo}
                          </td>
                          <td style={{ fontWeight: 600 }}>{s.customerName}</td>
                          <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 700 }}>
                            {s.quantityDisplay}
                          </td>
                          <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 700, color: '#1e40af' }}>
                            {s.unitPriceDisplay}
                          </td>
                          <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 800 }}>
                            {s.lineTotalDisplay}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '2px 8px', fontSize: 11.5 }}
                              disabled={openingId === s.saleId}
                              onClick={() => void handleOpenSaleBill(s.saleId)}
                            >
                              <Eye size={12} /> Open
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      <PurchaseDetailModal
        open={Boolean(viewPurchase)}
        invoice={viewPurchase}
        onClose={() => setViewPurchase(null)}
        onUpdated={() => setViewPurchase(null)}
      />

      <SaleDetailModal
        open={Boolean(viewSale)}
        sale={viewSale}
        onClose={() => setViewSale(null)}
      />
    </>
  );
}
