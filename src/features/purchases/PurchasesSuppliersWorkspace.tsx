import { useState } from 'react';
import { SmartPurchaseTab } from './SmartPurchaseTab';
import { SuppliersAndBillsTab } from './SuppliersAndBillsTab';

interface PurchasesSuppliersWorkspaceProps {
  initialTab?: 'purchases' | 'suppliers';
}

export function PurchasesSuppliersWorkspace({
  initialTab = 'purchases',
}: PurchasesSuppliersWorkspaceProps) {
  const [tab, setTab] = useState<'purchases' | 'suppliers'>(initialTab);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        ...(tab === 'purchases' ? { flex: '1 1 0', minHeight: 0 } : {}),
      }}
    >
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'purchases' ? 'btn-primary' : ''}`}
          onClick={() => setTab('purchases')}
        >
          New Purchase (Khareedari)
        </button>
        <button
          type="button"
          className={`btn ${tab === 'suppliers' ? 'btn-primary' : ''}`}
          onClick={() => setTab('suppliers')}
        >
          Suppliers &amp; Bills (Hisaab)
        </button>
      </div>

      {tab === 'purchases' ? <SmartPurchaseTab /> : <SuppliersAndBillsTab />}
    </div>
  );
}
