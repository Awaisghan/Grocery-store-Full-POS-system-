import { useState } from 'react';
import { PosCheckoutTab } from './PosCheckoutTab';
import { SalesHistoryTab } from './SalesHistoryTab';
import { ProcessReturnTab } from '../returns/ProcessReturnTab';

export function PosWorkspace() {
  const [tab, setTab] = useState<'checkout' | 'returns' | 'history'>('checkout');

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        ...(tab === 'checkout' ? { flex: '1 1 0', minHeight: 0 } : {}),
      }}
    >
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'checkout' ? 'btn-primary' : ''}`}
          onClick={() => setTab('checkout')}
        >
          POS Checkout
        </button>
        <button
          type="button"
          className={`btn ${tab === 'returns' ? 'btn-primary' : ''}`}
          onClick={() => setTab('returns')}
        >
          Return / Exchange
        </button>
        <button
          type="button"
          className={`btn ${tab === 'history' ? 'btn-primary' : ''}`}
          onClick={() => setTab('history')}
        >
          Sales History &amp; Receipts
        </button>
      </div>

      {tab === 'checkout' ? (
        <PosCheckoutTab onOpenReturn={() => setTab('returns')} />
      ) : tab === 'returns' ? (
        <ProcessReturnTab />
      ) : (
        <SalesHistoryTab />
      )}
    </div>
  );
}
