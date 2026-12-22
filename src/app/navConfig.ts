import type { LucideIcon } from 'lucide-react';
import {
  BarChart3,
  ClipboardList,
  LayoutDashboard,
  Package,
  RotateCcw,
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
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, phase: 0, ready: true },
      { id: 'pos', label: 'POS Counter (Bill)', icon: ShoppingCart, phase: 3, ready: true },
      { id: 'products', label: 'Products & Stock', icon: Package, phase: 2, ready: true },
      { id: 'purchases', label: 'Purchases & Suppliers', icon: ClipboardList, phase: 3, ready: true },
      { id: 'customers', label: 'Customers (Udhaar)', icon: Users, phase: 4, ready: true },
      { id: 'cash', label: 'Galla & Expenses', icon: Wallet, phase: 5, ready: true },
      { id: 'returns', label: 'Returns & Exchanges', icon: RotateCcw, phase: 3, ready: true },
    ],
  },
  {
    label: 'Hisaab & System',
    items: [
      { id: 'reports-pl', label: 'Reports (P&L / Stock)', icon: BarChart3, phase: 5, ready: true },
      { id: 'settings', label: 'Settings & Backups', icon: Settings, phase: 1, ready: true },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

export function normalizeSidebarModule(id: ModuleId): ModuleId {
  if (id === 'inventory' || id === 'inventory-expiry' || id === 'barcodes') return 'products';
  if (id === 'suppliers') return 'purchases';
  if (id === 'expenses') return 'cash';
  if (id === 'reports-stock') return 'reports-pl';
  if (id === 'backups' || id === 'audit') return 'settings';
  return id;
}
