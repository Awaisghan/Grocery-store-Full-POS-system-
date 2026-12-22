import { useState } from 'react';
import { BarcodesWorkspace } from '../barcodes/BarcodesWorkspace';
import { ExpiryAlertsTab } from '../inventory/ExpiryAlertsTab';
import { LiveInventoryTab } from '../inventory/LiveInventoryTab';
import { MovementLedgerTab } from '../inventory/MovementLedgerTab';
import { GroceryCategoriesTab } from './GroceryCategoriesTab';
import { GroceryProductsTab } from './GroceryProductsTab';
import { ProductBarcodesBulkTab } from './ProductBarcodesBulkTab';

export type ProductsStockTabId =
  | 'products'
  | 'bulk-barcodes'
  | 'live-stock'
  | 'expiry'
  | 'movements'
  | 'categories'
  | 'labels';

interface ProductsWorkspaceProps {
  initialTab?: ProductsStockTabId;
}

export function ProductsWorkspace({ initialTab = 'products' }: ProductsWorkspaceProps) {
  const [tab, setTab] = useState<ProductsStockTabId>(initialTab);
  const [bulkProductId, setBulkProductId] = useState<string | undefined>(undefined);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`btn ${tab === 'products' ? 'btn-primary' : ''}`}
          onClick={() => setTab('products')}
        >
          Grocery Products
        </button>
        <button
          type="button"
          className={`btn ${tab === 'bulk-barcodes' ? 'btn-primary' : ''}`}
          onClick={() => setTab('bulk-barcodes')}
        >
          Product Barcode(s)
        </button>
        <button
          type="button"
          className={`btn ${tab === 'live-stock' ? 'btn-primary' : ''}`}
          onClick={() => setTab('live-stock')}
        >
          Live Stock &amp; Batches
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
          Stock Ledger
        </button>
        <button
          type="button"
          className={`btn ${tab === 'categories' ? 'btn-primary' : ''}`}
          onClick={() => setTab('categories')}
        >
          Categories
        </button>
        <button
          type="button"
          className={`btn ${tab === 'labels' ? 'btn-primary' : ''}`}
          onClick={() => setTab('labels')}
        >
          Labels &amp; Lookup
        </button>
      </div>

      {tab === 'products' ? (
        <GroceryProductsTab
          onOpenBulkBarcodes={(productId) => {
            setBulkProductId(productId);
            setTab('bulk-barcodes');
          }}
        />
      ) : tab === 'bulk-barcodes' ? (
        <ProductBarcodesBulkTab initialProductId={bulkProductId} />
      ) : tab === 'live-stock' ? (
        <LiveInventoryTab />
      ) : tab === 'expiry' ? (
        <ExpiryAlertsTab />
      ) : tab === 'movements' ? (
        <MovementLedgerTab />
      ) : tab === 'categories' ? (
        <GroceryCategoriesTab />
      ) : (
        <BarcodesWorkspace />
      )}
    </div>
  );
}
