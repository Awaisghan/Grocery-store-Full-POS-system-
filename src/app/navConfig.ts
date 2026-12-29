import type { LucideIcon } from 'lucide-react';
import {
  BarChart3,
  ClipboardList,
  LayoutDashboard,
  Package,
  Settings,
  ShoppingCart,
  Users,
  Wallet,
} from 'lucide-react';

export type ModuleId =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'purchases'
  | 'customers'
  | 'cash'
  | 'returns'
  | 'reports-pl'
  | 'settings'
  // Deep-link aliases (automatically open the right unified workspace + sub-tab)
  | 'inventory'
  | 'inventory-expiry'
  | 'barcodes'
  | 'suppliers'
  | 'expenses'
  | 'reports-stock'
  | 'audit'
  | 'backups';

export interface NavItem {
  id: ModuleId;
  label: string;
  icon: LucideIcon;
  color: string;
  phase: number;
  ready?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Rozana Ka Kaam',
    items: [
      { id: 'pos', label: 'POS Counter (Bill)', icon: ShoppingCart, color: '#22c55e', phase: 3, ready: true },
      { id: 'products', label: 'Products & Barcodes', icon: Package, color: '#38bdf8', phase: 2, ready: true },
      { id: 'purchases', label: 'Purchases & Suppliers', icon: ClipboardList, color: '#a78bfa', phase: 3, ready: true },
      { id: 'customers', label: 'Customers (Udhaar)', icon: Users, color: '#f59e0b', phase: 4, ready: true },
      { id: 'cash', label: 'Galla & Kharche', icon: Wallet, color: '#14b8a6', phase: 5, ready: true },
    ],
  },
  {
    label: 'Hisaab & System',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, color: '#f97316', phase: 0, ready: true },
      { id: 'reports-pl', label: 'Reports (P&L / Stock)', icon: BarChart3, color: '#6366f1', phase: 5, ready: true },
      { id: 'settings', label: 'Settings & Backups', icon: Settings, color: '#94a3b8', phase: 1, ready: true },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export function normalizeSidebarModule(id: ModuleId): ModuleId {
  if (id === 'inventory' || id === 'inventory-expiry' || id === 'barcodes') return 'products';
  if (id === 'suppliers') return 'purchases';
  if (id === 'expenses') return 'cash';
  if (id === 'returns') return 'pos';
  if (id === 'reports-stock') return 'reports-pl';
  if (id === 'backups' || id === 'audit') return 'settings';
  return id;
}
