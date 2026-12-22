import { useState } from 'react';
import { PurchasesWorkspace } from '../purchases/PurchasesWorkspace';
import { SuppliersView } from '../suppliers/SuppliersView';

interface PurchasesSuppliersWorkspaceProps {
  initialTab?: 'purchases' | 'suppliers';
}

export function PurchasesSuppliersWorkspace({
  initialTab = 'purchases',
}: PurchasesSuppliersWorkspaceProps) {
  const [tab, setTab] = useState<'purchases' | 'suppliers'>(initialTab);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'purchases' ? 'btn-primary' : ''}`}
          onClick={() => setTab('purchases')}
        >
          Purchase Invoices (Khareedari)
        </button>
        <button
          type="button"
          className={`btn ${tab === 'suppliers' ? 'btn-primary' : ''}`}
          onClick={() => setTab('suppliers')}
        >
          Suppliers &amp; Payables
        </button>
      </div>

      {tab === 'purchases' ? <PurchasesWorkspace /> : <SuppliersView />}
    </div>
  );
}
