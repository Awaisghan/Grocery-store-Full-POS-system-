import { useState } from 'react';
import { ProfitLossView } from './ProfitLossView';
import { StockReportsView } from './StockReportsView';

interface ReportsWorkspaceProps {
  initialTab?: 'pl' | 'stock';
}

export function ReportsWorkspace({ initialTab = 'pl' }: ReportsWorkspaceProps) {
  const [tab, setTab] = useState<'pl' | 'stock'>(initialTab);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'pl' ? 'btn-primary' : ''}`}
          onClick={() => setTab('pl')}
        >
          Profit &amp; Loss Report
        </button>
        <button
          type="button"
          className={`btn ${tab === 'stock' ? 'btn-primary' : ''}`}
          onClick={() => setTab('stock')}
        >
          Stock &amp; Valuation Report
        </button>
      </div>

      {tab === 'pl' ? <ProfitLossView /> : <StockReportsView />}
    </div>
  );
}
