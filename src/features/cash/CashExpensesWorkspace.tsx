import { useState } from 'react';
import { CashWorkspace } from '../cash/CashWorkspace';
import { ExpensesWorkspace } from '../expenses/ExpensesWorkspace';

interface CashExpensesWorkspaceProps {
  initialTab?: 'cash' | 'expenses';
}

export function CashExpensesWorkspace({ initialTab = 'cash' }: CashExpensesWorkspaceProps) {
  const [tab, setTab] = useState<'cash' | 'expenses'>(initialTab);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'cash' ? 'btn-primary' : ''}`}
          onClick={() => setTab('cash')}
        >
          Cash Drawer (Galla)
        </button>
        <button
          type="button"
          className={`btn ${tab === 'expenses' ? 'btn-primary' : ''}`}
          onClick={() => setTab('expenses')}
        >
          Shop Expenses (Kharche)
        </button>
      </div>

      {tab === 'cash' ? <CashWorkspace /> : <ExpensesWorkspace />}
    </div>
  );
}
