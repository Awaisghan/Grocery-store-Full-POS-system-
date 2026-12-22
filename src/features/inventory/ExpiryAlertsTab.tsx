import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CalendarClock, RefreshCw, Search } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import type { ExpiryAlertsResponse } from '../../types/ipc';

export function ExpiryAlertsTab() {
  const [data, setData] = useState<ExpiryAlertsResponse | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALERT_ONLY' | 'EXPIRED' | 'EXPIRING_SOON' | 'ALL'>('ALERT_ONLY');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!window.poshak?.inventory?.listExpiryAlerts) return;
    setLoading(true);
    setError(null);
    try {
      const res = await window.poshak.inventory.listExpiryAlerts({
        status: statusFilter,
        search: search.trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setData(res.data);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Summary KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 12 }}>
        <div className="dash-kpi dash-kpi-crimson">
          <div className="dash-kpi-header">
            <span className="dash-kpi-label">Expired Batches</span>
            <span className="dash-kpi-icon" style={{ background: '#fef2f2', color: '#b91c1c' }}>
              <AlertTriangle size={15} />
            </span>
          </div>
          <div className="dash-kpi-value" style={{ color: '#b91c1c' }}>
            {data?.expiredCount ?? 0}
          </div>
          <div className="dash-kpi-sub">
            FIFO Value at risk: <strong>{data?.expiredValueDisplay ?? 'Rs 0'}</strong>
          </div>
        </div>

        <div className="dash-kpi dash-kpi-amber">
          <div className="dash-kpi-header">
            <span className="dash-kpi-label">
              Expiring Soon (&le; {data?.warningDays ?? 30} days)
            </span>
            <span className="dash-kpi-icon" style={{ background: '#fffbeb', color: '#b45309' }}>
              <CalendarClock size={15} />
            </span>
          </div>
          <div className="dash-kpi-value" style={{ color: '#b45309' }}>
            {data?.expiringSoonCount ?? 0}
          </div>
          <div className="dash-kpi-sub">
            FIFO Value: <strong>{data?.expiringSoonValueDisplay ?? 'Rs 0'}</strong>
          </div>
        </div>

        <div className="dash-kpi dash-kpi-emerald">
          <div className="dash-kpi-header">
            <span className="dash-kpi-label">Total Expiry-Tracked Batches</span>
            <span className="dash-kpi-icon" style={{ background: '#ecfdf5', color: '#14532d' }}>
              <CalendarClock size={15} />
            </span>
          </div>
          <div className="dash-kpi-value" style={{ color: '#14532d' }}>
            {data?.totalTrackedCount ?? 0}
          </div>
          <div className="dash-kpi-sub">Active in-stock batches with expiry date</div>
        </div>
      </div>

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
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn ${statusFilter === 'ALERT_ONLY' ? 'btn-primary' : ''}`}
              onClick={() => setStatusFilter('ALERT_ONLY')}
            >
              Expired &amp; Expiring Soon
            </button>
            <button
              type="button"
              className={`btn ${statusFilter === 'EXPIRED' ? 'btn-primary' : ''}`}
              onClick={() => setStatusFilter('EXPIRED')}
            >
              Expired Only ({data?.expiredCount ?? 0})
            </button>
            <button
              type="button"
              className={`btn ${statusFilter === 'EXPIRING_SOON' ? 'btn-primary' : ''}`}
              onClick={() => setStatusFilter('EXPIRING_SOON')}
            >
              Expiring Soon ({data?.expiringSoonCount ?? 0})
            </button>
            <button
              type="button"
              className={`btn ${statusFilter === 'ALL' ? 'btn-primary' : ''}`}
              onClick={() => setStatusFilter('ALL')}
            >
              All Tracked ({data?.totalTrackedCount ?? 0})
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ position: 'relative', minWidth: 220 }}>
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
                className="input"
                style={{ paddingLeft: 30 }}
                placeholder="Search product, batch #, invoice..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={14} />
              Refresh
            </button>
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {loading ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
            Checking batch expiry dates...
          </div>
        ) : !data || data.items.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
            No matching batches found for this filter.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="kv-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Batch / Ref</th>
                  <th>Expiry Date</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Remaining Stock</th>
                  <th style={{ textAlign: 'right' }}>FIFO Value</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.batchId}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{item.productName}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {item.brand ? `${item.brand} · ` : ''}
                        {item.categoryName}
                      </div>
                    </td>
                    <td>
                      <div className="mono" style={{ fontSize: 12 }}>
                        {item.batchNo || '—'}
                      </div>
                      {item.sourceRef && (
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{item.sourceRef}</div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                      {new Date(item.expiryDate).toLocaleDateString('en-GB', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </td>
                    <td>
                      {item.expiryStatus === 'EXPIRED' ? (
                        <Badge variant="danger">
                          EXPIRED ({Math.abs(item.daysRemaining)}d ago)
                        </Badge>
                      ) : item.expiryStatus === 'EXPIRING_SOON' ? (
                        <Badge variant="warning">
                          {item.daysRemaining === 0
                            ? 'Expires Today'
                            : `Expires in ${item.daysRemaining}d`}
                        </Badge>
                      ) : (
                        <Badge variant="success">OK ({item.daysRemaining}d left)</Badge>
                      )}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 600 }}>
                      {item.remainingQtyDisplay}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {item.batchCostDisplay}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
