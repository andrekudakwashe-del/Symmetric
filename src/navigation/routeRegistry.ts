import { ActiveTab, Salesperson } from '../types';
import { getLandingTabForUser, isModuleAllowedForUser } from '../services/roleNavigationService';

export type KnownRouteTab =
  | 'home'
  | 'pos'
  | 'items'
  | 'counter'
  | 'more'
  | 'today'
  | 'orders'
  | 'receipts'
  | 'dashboard'
  | 'reports'
  | 'cash_balancing'
  | 'multi_currency'
  | 'cash_count'
  | 'cash_log'
  | 'reconciliation'
  | 'sales_report'
  | 'sales'
  | 'income_statement'
  | 'fixed_costs'
  | 'customers'
  | 'change_report'
  | 'credit_report'
  | 'audit_log'
  | 'suppliers'
  | 'grn_daily_report'
  | 'direct_grv'
  | 'inventory'
  | 'procurement_reorder'
  | 'reorder_hub'
  | 'goods_received'
  | 'stock_movement'
  | 'stocktake'
  | 'fifo_reports'
  | 'inventory_setup'
  | 'staff_access'
  | 'salespeople'
  | 'branch_setup'
  | 'super_admin'
  | 'data_management'
  | 'sheets'
  | 'report_builder'
  | 'custom_reports'
  | 'p2p_mesh'
  | 'connectivity';

export interface RouteMeta {
  title: string;
  parentTab: KnownRouteTab | null;
  parentLabel?: string;
  isRootTab?: boolean;
  showBackBar: boolean;
}

/**
 * Compile-time enforced Route Registry.
 * Every route rendered in App.tsx MUST declare a title and deterministic parentTab
 * so users always have a guaranteed escape path even after a direct reload.
 */
export const ROUTE_REGISTRY: Record<KnownRouteTab, RouteMeta> = {
  // Primary root / landing screens (use BottomNavigation directly)
  home: {
    title: 'POS Register',
    parentTab: null,
    isRootTab: true,
    showBackBar: false,
  },
  pos: {
    title: 'POS Register',
    parentTab: null,
    isRootTab: true,
    showBackBar: false,
  },
  items: {
    title: 'POS Items',
    parentTab: 'pos',
    parentLabel: 'Register',
    isRootTab: false,
    showBackBar: false,
  },
  counter: {
    title: 'Sales Counter',
    parentTab: 'pos',
    parentLabel: 'Register',
    isRootTab: false,
    showBackBar: false,
  },
  more: {
    title: 'POS Tools',
    parentTab: 'pos',
    parentLabel: 'Register',
    isRootTab: false,
    showBackBar: false,
  },
  dashboard: {
    title: 'Executive Dashboard',
    parentTab: null,
    isRootTab: true,
    showBackBar: false,
  },

  // Receipts & Orders
  today: {
    title: 'Receipts & Orders',
    parentTab: 'pos',
    parentLabel: 'Register',
    showBackBar: true,
  },
  orders: {
    title: 'Receipts & Orders',
    parentTab: 'pos',
    parentLabel: 'Register',
    showBackBar: true,
  },
  receipts: {
    title: 'Receipts & Orders',
    parentTab: 'pos',
    parentLabel: 'Register',
    showBackBar: true,
  },

  // Cash & Balancing
  cash_balancing: {
    title: 'Cash Balancing (Forms 1–4)',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
  multi_currency: {
    title: 'Multi-Currency & Exchange Rates',
    parentTab: 'cash_balancing',
    parentLabel: 'Cash Drawer',
    showBackBar: true,
  },
  cash_count: {
    title: 'Form 1 Cash Count',
    parentTab: 'cash_balancing',
    parentLabel: 'Cash Drawer',
    showBackBar: true,
  },
  cash_log: {
    title: 'Form 2 Cash Movements',
    parentTab: 'cash_balancing',
    parentLabel: 'Cash Drawer',
    showBackBar: true,
  },
  reconciliation: {
    title: 'Form 4 End-of-Day Reconciliation',
    parentTab: 'cash_balancing',
    parentLabel: 'Cash Drawer',
    showBackBar: true,
  },

  // Reports Hub & Financial Reports
  reports: {
    title: 'Reports & Audit Hub',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
  sales_report: {
    title: 'Sales, Profit & Top Stocks',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  sales: {
    title: 'Sales, Profit & Top Stocks',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  income_statement: {
    title: 'Income Statement (P&L)',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  fixed_costs: {
    title: 'Monthly Fixed Costs',
    parentTab: 'income_statement',
    parentLabel: 'Income Statement',
    showBackBar: true,
  },
  audit_log: {
    title: 'Terminal Audit Log',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  custom_reports: {
    title: 'Saved Custom Reports',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  report_builder: {
    title: 'Report Builder',
    parentTab: 'custom_reports',
    parentLabel: 'Custom Reports',
    showBackBar: true,
  },

  // Customers & Debtors
  customers: {
    title: 'Customer Directory',
    parentTab: 'pos',
    parentLabel: 'Register',
    showBackBar: true,
  },
  change_report: {
    title: 'Customer Change Left Behind',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  credit_report: {
    title: 'Credit Sales & Debtors',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },

  // Inventory & Supply Chain
  inventory: {
    title: 'Inventory Master Catalog',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
  stock_movement: {
    title: 'Stock Adjustments & Transfers',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  stocktake: {
    title: 'Stocktake & Physical Audit',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  fifo_reports: {
    title: 'FIFO Batch & Expiry Tracking',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  inventory_setup: {
    title: 'Inventory Setup & Rules',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  suppliers: {
    title: 'Supplier Directory',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  direct_grv: {
    title: 'Direct Delivery Receiving (GRV)',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  goods_received: {
    title: 'Goods Received Notes (GRN)',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  grn_daily_report: {
    title: 'Daily Goods Received Report',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  procurement_reorder: {
    title: 'Purchase Orders & Reorder Hub',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },
  reorder_hub: {
    title: 'Purchase Orders & Reorder Hub',
    parentTab: 'inventory',
    parentLabel: 'Inventory',
    showBackBar: true,
  },

  // Administration, Sync & Multi-Branch
  staff_access: {
    title: 'Staff Access & Permissions',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
  salespeople: {
    title: 'Staff Access & Permissions',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
  branch_setup: {
    title: 'Branch Setup & Partitions',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
  data_management: {
    title: 'Admin Data Center & Exports',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  sheets: {
    title: 'Google Sheets Sync',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
  p2p_mesh: {
    title: 'P2P Mesh & Local Hub Sync',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  connectivity: {
    title: 'P2P Mesh & Local Hub Sync',
    parentTab: 'reports',
    parentLabel: 'Reports',
    showBackBar: true,
  },
  super_admin: {
    title: 'SaaS Super Admin Console',
    parentTab: 'dashboard',
    parentLabel: 'Dashboard',
    showBackBar: true,
  },
};

export function getRouteMeta(tab: string | ActiveTab): RouteMeta {
  const key = String(tab || 'home') as KnownRouteTab;
  if (key in ROUTE_REGISTRY) {
    return ROUTE_REGISTRY[key];
  }
  return {
    title: key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    parentTab: 'home',
    parentLabel: 'Home',
    showBackBar: true,
  };
}

/**
 * Resolves a role-safe destination when navigating back from any screen.
 * Guarantees a user is never bounced into an "Access Restricted" dead-end.
 */
export function resolveSafeFallbackTab(
  currentTab: string,
  user: Salesperson | null | undefined
): KnownRouteTab {
  const meta = getRouteMeta(currentTab);
  const landing = (user ? getLandingTabForUser(user) : 'home') as KnownRouteTab;

  if (
    meta.parentTab &&
    meta.parentTab !== currentTab &&
    (!user || isModuleAllowedForUser(user, meta.parentTab))
  ) {
    return meta.parentTab;
  }

  return landing;
}
