import { useState } from 'react';
import { ExpiryAlertsTab } from './ExpiryAlertsTab';
import { LiveInventoryTab } from './LiveInventoryTab';
import { MovementLedgerTab } from './MovementLedgerTab';

export function InventoryWorkspace() {
  const [tab, setTab] = useState<'live' | 'expiry' | 'movements'>('live');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'live' ? 'btn-primary' : ''}`}
          onClick={() => setTab('live')}
        >
          Live Inventory &amp; Batches
        </button>
        <button
          type="button"
          className={`btn ${tab === 'expiry' ? 'btn-primary' : ''}`}
          onClick={() => setTab('expiry')}
        >
          Expiry Alerts
        </button>
        <button
          type="button"
          className={`btn ${tab === 'movements' ? 'btn-primary' : ''}`}
          onClick={() => setTab('movements')}
        >
          Stock Movement Ledger
        </button>
      </div>

      {tab === 'live' ? (
        <LiveInventoryTab />
      ) : tab === 'expiry' ? (
        <ExpiryAlertsTab />
      ) : (
        <MovementLedgerTab />
      )}
    </div>
  );
}
