import { useState } from 'react';
import { Printer } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Modal } from '../../components/ui/Modal';
import { formatPaisaPlain } from '../../utils/currencyInput';
import type { SaleRecord } from '../../types/ipc';

interface SaleDetailModalProps {
  open: boolean;
  sale: SaleRecord | null;
  onClose: () => void;
}

export function SaleDetailModal({ open, sale, onClose }: SaleDetailModalProps) {
  const [printing, setPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  if (!sale) return null;

  const payment = sale.payments[0];
  const totalMargin = BigInt(sale.grandTotalPaisa) - BigInt(sale.knownCogsPaisa);

  const handleReprint = async () => {
    if (!window.poshak) return;
    setPrinting(true);
    setPrintStatus(null);
    setPrintError(null);
    try {
      const res = await window.poshak.sales.printReceipt({
        saleId: sale.id,
        isReprint: true,
      });
      if (!res.ok) {
        setPrintError(res.error.message);
        return;
      }
      if (res.data.status === 'CANCELLED') {
        setPrintStatus('Receipt reprint dialog was cancelled.');
        return;
      }
      setPrintStatus(`Reprinted receipt for ${res.data.invoiceNo} (${res.data.paperWidthMm}mm).`);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Modal open={open} title={`Sale Invoice — ${sale.invoiceNo}`} onClose={onClose} maxWidth={960}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {printError && <div className="alert alert-error">{printError}</div>}
        {printStatus && <div className="alert alert-success">{printStatus}</div>}

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
          <Badge variant="success">{sale.status}</Badge>
          <span>Date: <strong>{new Date(sale.soldAt).toLocaleString()}</strong></span>
          <span>Cashier: <strong>{sale.actorName}</strong></span>
          {sale.customerName && (
            <span>Customer: <strong>{sale.customerName}</strong></span>
          )}
        </div>

        <div
          style={{
            overflowX: 'auto',
            maxHeight: 340,
            overflowY: 'auto',
            border: '1px solid var(--border-color)',
            borderRadius: 8,
          }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead>
              <tr style={{ background: '#14532d', color: '#ffffff' }}>
                <th style={{ padding: '6px 8px', textAlign: 'center', width: 38, position: 'sticky', top: 0, background: '#14532d' }}>#</th>
                <th style={{ padding: '6px 8px', textAlign: 'right', position: 'sticky', top: 0, background: '#14532d' }}>Cost</th>
                <th style={{ padding: '6px 8px', textAlign: 'left', position: 'sticky', top: 0, background: '#14532d' }}>Item #</th>
                <th style={{ padding: '6px 8px', textAlign: 'left', position: 'sticky', top: 0, background: '#14532d' }}>Item Name</th>
                <th style={{ padding: '6px 8px', textAlign: 'center', position: 'sticky', top: 0, background: '#14532d' }}>Qty</th>
                <th style={{ padding: '6px 8px', textAlign: 'right', position: 'sticky', top: 0, background: '#14532d' }}>Price</th>
                <th style={{ padding: '6px 8px', textAlign: 'right', position: 'sticky', top: 0, background: '#14532d' }}>Ext Price</th>
                <th style={{ padding: '6px 8px', textAlign: 'right', position: 'sticky', top: 0, background: '#14532d' }}>Disc</th>
                <th style={{ padding: '6px 8px', textAlign: 'right', position: 'sticky', top: 0, background: '#14532d' }}>Margin</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((item, idx) => {
                const knownCogs = BigInt(item.knownCogsPaisa);
                const finalNet = BigInt(item.finalLineNetPaisa);
                const allUnknown = item.unknownCostUnits >= item.quantity;
                const knownQty = item.quantity - item.unknownCostUnits;
                const scale = BigInt(item.qtyScale === 1000 ? 1000 : 1);
                const unitCostPaisa =
                  knownQty > 0 ? (knownCogs * scale + BigInt(knownQty) / 2n) / BigInt(knownQty) : null;
                const lineMargin = allUnknown ? null : finalNet - knownCogs;
                const discPaisa = BigInt(item.discountPaisa);

                return (
                  <tr
                    key={item.id}
                    style={{
                      background: idx % 2 === 1 ? '#f8fafc' : '#ffffff',
                      borderBottom: '1px solid #e2e8f0',
                    }}
                  >
                    <td className="tabular-nums" style={{ padding: '5px 8px', textAlign: 'center', fontWeight: 700, color: '#14532d', whiteSpace: 'nowrap' }}>
                      {idx + 1})
                    </td>
                    <td className="tabular-nums" style={{ padding: '5px 8px', textAlign: 'right', color: '#475569', whiteSpace: 'nowrap' }}>
                      {unitCostPaisa !== null ? formatPaisaPlain(unitCostPaisa) : '—'}
                    </td>
                    <td className="mono tabular-nums" style={{ padding: '5px 8px', fontSize: 11.5, color: '#475569', whiteSpace: 'nowrap' }}>
                      {item.skuSnapshot}
                    </td>
                    <td style={{ padding: '5px 8px', fontWeight: 600, color: '#0f172a' }}>
                      {item.productNameSnapshot}
                    </td>
                    <td className="tabular-nums" style={{ padding: '5px 8px', textAlign: 'center', fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {item.quantityDisplay ?? `${item.quantity} ${item.unitSnapshot ?? 'pcs'}`}
                    </td>
                    <td className="tabular-nums" style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {formatPaisaPlain(BigInt(item.unitPricePaisa))}
                    </td>
                    <td className="tabular-nums" style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>
                      {item.finalLineNetDisplay}
                    </td>
                    <td className="tabular-nums" style={{ padding: '5px 8px', textAlign: 'right', color: '#64748b', whiteSpace: 'nowrap' }}>
                      {discPaisa > 0n ? formatPaisaPlain(discPaisa) : '0'}
                    </td>
                    <td className="tabular-nums" style={{ padding: '5px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {lineMargin === null ? (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      ) : (
                        <strong style={{ color: lineMargin >= 0n ? '#15803d' : '#b91c1c' }}>
                          {formatPaisaPlain(lineMargin)}
                        </strong>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: 10,
            display: 'grid',
            gridTemplateColumns: '1fr 1fr 1fr',
            gap: 8,
            fontSize: 12.5,
            background: 'var(--bg-subtle)',
          }}
        >
          <div>Subtotal: <strong className="tabular-nums">{sale.subtotalDisplay}</strong></div>
          <div>Item Discounts: <strong className="tabular-nums">{sale.itemDiscountTotalDisplay}</strong></div>
          <div>Invoice Discount: <strong className="tabular-nums">{sale.invoiceDiscountDisplay}</strong></div>
          <div>FIFO Cost: <strong className="tabular-nums">{sale.knownCogsDisplay}</strong></div>
          <div>Grand Total: <strong className="tabular-nums">{sale.grandTotalDisplay}</strong></div>
          <div
            style={{
              padding: '3px 8px',
              borderRadius: 6,
              background: totalMargin >= 0n ? '#dcfce7' : '#fee2e2',
              color: totalMargin >= 0n ? '#14532d' : '#991b1b',
              fontWeight: 700,
            }}
          >
            Total Margin{sale.unknownCostUnits > 0 ? ' *' : ''}:{' '}
            <strong className="tabular-nums">{formatPaisaPlain(totalMargin)}</strong>
          </div>
          {payment && (
            <>
              <div>Cash Received: <strong className="tabular-nums">{payment.amountReceivedDisplay}</strong></div>
              <div>Change Returned: <strong className="tabular-nums">{payment.changeReturnedDisplay}</strong></div>
            </>
          )}
          {sale.unknownCostUnits > 0 && (
            <div style={{ gridColumn: '1 / -1', fontSize: 11.5, color: 'var(--text-muted)' }}>
              * {sale.unknownCostUnits} unit(s) in this bill had unknown purchase cost.
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={printing}
            onClick={() => void handleReprint()}
          >
            <Printer size={15} />
            {printing ? 'Printing...' : 'Reprint Receipt'}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
