import { useState } from 'react';
import { BarcodesWorkspace } from '../barcodes/BarcodesWorkspace';
import { LiveInventoryTab } from '../inventory/LiveInventoryTab';
import { GroceryProductsTab } from './GroceryProductsTab';

export type ProductsStockTabId = 'products' | 'live-stock' | 'labels';

interface ProductsWorkspaceProps {
  initialTab?: ProductsStockTabId;
}

export function ProductsWorkspace({ initialTab = 'products' }: ProductsWorkspaceProps) {
  const [tab, setTab] = useState<ProductsStockTabId>(initialTab);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'products' ? 'btn-primary' : ''}`}
          onClick={() => setTab('products')}
        >
          All Products
        </button>
        <button
          type="button"
          className={`btn ${tab === 'live-stock' ? 'btn-primary' : ''}`}
          onClick={() => setTab('live-stock')}
        >
          Live Stock
        </button>
        <button
          type="button"
          className={`btn ${tab === 'labels' ? 'btn-primary' : ''}`}
          onClick={() => setTab('labels')}
        >
          Print Stickers (38×25mm)
        </button>
      </div>

      {tab === 'products' ? (
        <GroceryProductsTab />
      ) : tab === 'live-stock' ? (
        <LiveInventoryTab />
      ) : (
        <BarcodesWorkspace />
      )}
    </div>
  );
}
