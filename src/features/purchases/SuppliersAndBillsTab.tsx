import { useCallback, useEffect, useState } from 'react';
import { Banknote, Eye, FileText, Plus, Search, Users } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { CurrencyInput } from '../../components/ui/CurrencyInput';
import { Modal } from '../../components/ui/Modal';
import { SupplierDetailView } from '../suppliers/SupplierDetailView';
import { PurchaseDetailModal } from './PurchaseDetailModal';
import { validatePkrInput } from '../../utils/currencyInput';
import type {
  PurchaseInvoiceItemRecord,
  SupplierItem,
  SupplierPayablesSummary,
} from '../../types/ipc';

export function SuppliersAndBillsTab() {
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [summary, setSummary] = useState<SupplierPayablesSummary | null>(null);
  const [bills, setBills] = useState<PurchaseInvoiceItemRecord[]>([]);
  const [supSearch, setSupSearch] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [billSearch, setBillSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Add Supplier modal
  const [addSupOpen, setAddSupOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [savingSup, setSavingSup] = useState(false);
  const [supFormError, setSupFormError] = useState<string | null>(null);

  // Quick Pay Cash modal (directly from supplier row!)
  const [payTarget, setPayTarget] = useState<SupplierItem | null>(null);
  const [payAmountPkr, setPayAmountPkr] = useState('');
  const [payNote, setPayNote] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  // View Purchase Bill detail modal
  const [detailInvoice, setDetailInvoice] = useState<PurchaseInvoiceItemRecord | null>(null);

  const reloadAll = useCallback(async () => {
    if (!window.poshak?.suppliers || !window.poshak?.purchases) return;
    setLoading(true);
    setError(null);
    try {
      const [supRes, sumRes, billRes] = await Promise.all([
        window.poshak.suppliers.list({
          limit: 50,
          search: supSearch.trim() || undefined,
          includeInactive: false,
          onlyWithPendingBalance: onlyPending,
        }),
        window.poshak.suppliers.summary(),
        window.poshak.purchases.list({
          limit: 25,
          search: billSearch.trim() || undefined,
        }),
      ]);

      if (!supRes.ok) {
        setError(supRes.error.message);
        return;
      }
      setSuppliers(supRes.data.items);
      if (sumRes.ok) setSummary(sumRes.data);
      if (billRes.ok) setBills(billRes.data.items);
    } finally {
      setLoading(false);
    }
  }, [supSearch, onlyPending, billSearch]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void reloadAll();
    }, 100);
    return () => window.clearTimeout(t);
  }, [reloadAll]);

  if (selectedSupplierId) {
    return (
      <SupplierDetailView
        supplierId={selectedSupplierId}
        onBack={() => {
          setSelectedSupplierId(null);
          void reloadAll();
        }}
      />
    );
  }

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.suppliers || !supName.trim()) return;
    setSavingSup(true);
    setSupFormError(null);
    try {
      const res = await window.poshak.suppliers.create({
        name: supName.trim(),
        phone: supPhone.trim() || null,
        address: supAddress.trim() || null,
      });
      if (!res.ok) {
        setSupFormError(res.error.message);
        return;
      }
      setAddSupOpen(false);
      setSupName('');
      setSupPhone('');
      setSupAddress('');
      setBanner(`Supplier "${res.data.name}" added.`);
      await reloadAll();
    } finally {
      setSavingSup(false);
    }
  };

  const handleQuickPaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.suppliers || !payTarget) return;
    const check = validatePkrInput(payAmountPkr, { required: true });
    if (!check.valid || !check.normalizedForIpc) {
      setPayError(check.error || 'Enter a valid payment amount.');
      return;
    }
    setPaying(true);
    setPayError(null);
    try {
      const res = await window.poshak.suppliers.recordPayment({
        clientRequestId: `sup-quick-pay-${payTarget.id}-${Date.now()}`,
        supplierId: payTarget.id,
        type: 'INVOICE_PAYMENT',
        method: 'CASH',
        amountPkr: check.normalizedForIpc,
        allocationMode: 'AUTO_FIFO',
        notes: payNote.trim() || `Cash payment to ${payTarget.name}`,
      });
      if (!res.ok) {
        setPayError(res.error.message);
        return;
      }
      setPayTarget(null);
      setPayAmountPkr('');
      setPayNote('');
      setBanner(
        `Paid ${res.data.payment.amountDisplay} to ${payTarget.name} (${res.data.payment.paymentNo}).`,
      );
      await reloadAll();
    } finally {
      setPaying(false);
    }
  };

  const statusBadge = (status: string) => {
    if (status === 'CONFIRMED' || status === 'PAID') return 'success';
    if (status === 'VOIDED' || status === 'UNPAID') return 'danger';
    return 'warning';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Top 3 Clear Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        <div className="dash-kpi dash-kpi-navy">
          <div className="dash-kpi-label">Active Suppliers</div>
          <div className="dash-kpi-value">{summary?.activeSupplierCount ?? suppliers.length}</div>
          <div className="dash-kpi-sub">{summary?.suppliersWithPayableCount ?? 0} with pending due</div>
        </div>
        <div className="dash-kpi dash-kpi-crimson">
          <div className="dash-kpi-label">Kul Udhaar Dena Hai (Total Payable)</div>
          <div className="dash-kpi-value" style={{ color: '#b91c1c' }}>
            {summary?.totalNetPayableDisplay ?? 'PKR 0'}
          </div>
          <div className="dash-kpi-sub">Total unpaid supplier balance</div>
        </div>
        <div className="dash-kpi dash-kpi-emerald">
          <div className="dash-kpi-label">Advance Jama (Unallocated)</div>
          <div className="dash-kpi-value" style={{ color: '#15803d' }}>
            {summary?.totalAvailableAdvanceDisplay ?? 'PKR 0'}
          </div>
          <div className="dash-kpi-sub">Available supplier advances</div>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 0 }}>{error}</div>}
      {banner && <div className="alert alert-success" style={{ marginBottom: 0 }}>{banner}</div>}

      {/* Section 1: Suppliers Khata (with Direct Pay Cash button!) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 800, fontSize: 15, color: '#0f172a' }}>
            <Users size={17} color="#0f5c5c" />
            <span>Suppliers Khata ({suppliers.length})</span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', width: 220 }}>
              <Search size={14} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                type="text"
                className="input"
                style={{ paddingLeft: 30, paddingTop: 5, paddingBottom: 5, fontSize: 12.5 }}
                value={supSearch}
                onChange={(e) => setSupSearch(e.target.value)}
                placeholder="Search supplier..."
              />
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={onlyPending}
                onChange={(e) => setOnlyPending(e.target.checked)}
              />
              Pending Due Only
            </label>
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: '5px 11px', fontSize: 12.5 }}
              onClick={() => {
                setSupFormError(null);
                setAddSupOpen(true);
              }}
            >
              <Plus size={14} /> Add Supplier
            </button>
          </div>
        </div>

        <div className="excel-grid-wrap">
          <table className="excel-grid-table">
            <thead>
              <tr>
                <th style={{ width: 90, background: '#14532d', color: '#fff' }}>Code</th>
                <th style={{ background: '#14532d', color: '#fff' }}>Supplier Name</th>
                <th style={{ width: 130, background: '#14532d', color: '#fff' }}>Phone</th>
                <th style={{ width: 135, textAlign: 'right', background: '#9f1239', color: '#fff' }}>Baqaya (Due)</th>
                <th style={{ width: 125, textAlign: 'right', background: '#15803d', color: '#fff' }}>Advance</th>
                <th style={{ width: 185, textAlign: 'center', background: '#0f172a', color: '#fff' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && suppliers.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>
                    Loading suppliers...
                  </td>
                </tr>
              ) : suppliers.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>
                    No suppliers found. Click <strong>+ Add Supplier</strong> to add one.
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => {
                  const hasDue = BigInt(s.totalInvoiceDuePaisa || '0') > 0n;
                  return (
                    <tr key={s.id}>
                      <td className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: '#0369a1' }}>
                        {s.supplierCode || '—'}
                      </td>
                      <td style={{ fontWeight: 700, color: '#0f172a' }}>{s.name}</td>
                      <td style={{ fontSize: 12.5, color: '#475569' }}>{s.phone || '—'}</td>
                      <td
                        className="tabular-nums"
                        style={{
                          textAlign: 'right',
                          fontWeight: 800,
                          color: hasDue ? '#b91c1c' : '#15803d',
                          background: hasDue ? '#fef2f2' : undefined,
                        }}
                      >
                        {s.totalInvoiceDueDisplay ?? 'PKR 0'}
                      </td>
                      <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 700, color: '#15803d' }}>
                        {s.availableAdvanceDisplay ?? 'PKR 0'}
                      </td>
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: '3px 9px', fontSize: 11.5 }}
                            disabled={!hasDue}
                            onClick={() => {
                              setPayTarget(s);
                              const dueBig = BigInt(s.totalInvoiceDuePaisa || '0');
                              const whole = dueBig / 100n;
                              const frac = dueBig % 100n;
                              setPayAmountPkr(
                                frac === 0n
                                  ? whole.toString()
                                  : `${whole.toString()}.${frac.toString().padStart(2, '0')}`,
                              );
                              setPayNote('');
                              setPayError(null);
                            }}
                          >
                            <Banknote size={12} /> Pay Cash
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '3px 9px', fontSize: 11.5 }}
                            onClick={() => setSelectedSupplierId(s.id)}
                          >
                            <Eye size={12} /> Khata
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 2: Recent Purchase Bills (Purane Bills — same screen!) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 800, fontSize: 15, color: '#0f172a' }}>
            <FileText size={17} color="#0f5c5c" />
            <span>Recent Purchase Bills ({bills.length})</span>
          </div>
          <div style={{ position: 'relative', width: 240 }}>
            <Search size={14} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              className="input"
              style={{ paddingLeft: 30, paddingTop: 5, paddingBottom: 5, fontSize: 12.5 }}
              value={billSearch}
              onChange={(e) => setBillSearch(e.target.value)}
              placeholder="Search bill #, supplier, or product name..."
            />
          </div>
        </div>

        <div className="excel-grid-wrap">
          <table className="excel-grid-table">
            <thead>
              <tr>
                <th style={{ width: 120, background: '#14532d', color: '#fff' }}>Bill #</th>
                <th style={{ background: '#14532d', color: '#fff' }}>Supplier</th>
                <th style={{ width: 105, background: '#14532d', color: '#fff' }}>Date</th>
                <th style={{ width: 70, textAlign: 'center', background: '#14532d', color: '#fff' }}>Items</th>
                <th style={{ width: 125, textAlign: 'right', background: '#0f172a', color: '#fff' }}>Total</th>
                <th style={{ width: 110, textAlign: 'center', background: '#14532d', color: '#fff' }}>Status</th>
                <th style={{ width: 85, textAlign: 'center', background: '#0f172a', color: '#fff' }}>View</th>
              </tr>
            </thead>
            <tbody>
              {bills.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 16, color: 'var(--text-muted)' }}>
                    No purchase bills recorded yet.
                  </td>
                </tr>
              ) : (
                bills.map((inv) => (
                  <tr key={inv.id}>
                    <td className="mono" style={{ fontWeight: 700, fontSize: 12, color: '#0369a1' }}>
                      {inv.invoiceNo ?? 'DRAFT'}
                    </td>
                    <td style={{ fontWeight: 700 }}>{inv.supplierName}</td>
                    <td style={{ fontSize: 12 }}>{inv.invoiceDate.slice(0, 10)}</td>
                    <td className="tabular-nums" style={{ textAlign: 'center', fontWeight: 700 }}>
                      {inv.itemCount ?? inv.items?.length ?? 0}
                    </td>
                    <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 800 }}>
                      {inv.grandTotalDisplay}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <Badge variant={statusBadge(inv.paymentStatus || inv.status)}>
                        {inv.status === 'CONFIRMED' ? inv.paymentStatus || 'CONFIRMED' : inv.status}
                      </Badge>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '3px 9px', fontSize: 11.5 }}
                        onClick={() => setDetailInvoice(inv)}
                      >
                        <Eye size={12} /> View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Supplier Modal */}
      <Modal open={addSupOpen} title="Add New Supplier" onClose={() => !savingSup && setAddSupOpen(false)} maxWidth={420}>
        <form onSubmit={(e) => void handleAddSupplier(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {supFormError && <div className="alert alert-error">{supFormError}</div>}
          <div>
            <label className="field-label">Supplier / Agency Name *</label>
            <input
              autoFocus
              type="text"
              className="input"
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="e.g. Pepsi Agency"
            />
          </div>
          <div>
            <label className="field-label">Phone (Optional)</label>
            <input
              type="text"
              className="input"
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
              placeholder="e.g. 0300-1234567"
            />
          </div>
          <div>
            <label className="field-label">Address (Optional)</label>
            <input
              type="text"
              className="input"
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              placeholder="e.g. Karkhana Bazar FSD"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" disabled={savingSup} onClick={() => setAddSupOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={savingSup}>
              {savingSup ? 'Saving...' : 'Save Supplier'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Pay Cash Modal */}
      <Modal
        open={Boolean(payTarget)}
        title={payTarget ? `Pay Cash — ${payTarget.name}` : 'Pay Cash'}
        onClose={() => !paying && setPayTarget(null)}
        maxWidth={420}
      >
        {payTarget && (
          <form onSubmit={(e) => void handleQuickPaySubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {payError && <div className="alert alert-error">{payError}</div>}
            <div style={{ padding: '8px 12px', borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <span>Pending Baqaya (Due):</span>
              <strong style={{ color: '#b91c1c' }}>{payTarget.totalInvoiceDueDisplay ?? 'PKR 0'}</strong>
            </div>
            <CurrencyInput
              label="Cash Amount Paid (PKR) *"
              value={payAmountPkr}
              onChange={setPayAmountPkr}
              required
            />
            <div>
              <label className="field-label">Note (Optional)</label>
              <input
                type="text"
                className="input"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="e.g. Cash paid to salesman"
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" disabled={paying} onClick={() => setPayTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={paying}>
                {paying ? 'Recording...' : 'Confirm Cash Payment'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Purchase Detail Modal */}
      <PurchaseDetailModal
        open={Boolean(detailInvoice)}
        invoice={detailInvoice}
        onClose={() => setDetailInvoice(null)}
        onUpdated={() => {
          setDetailInvoice(null);
          void reloadAll();
        }}
      />
    </div>
  );
}
