import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Salesperson, ActiveTab, Customer } from './types';
import {
  getCurrentUser,
  setCurrentUser,
  subscribeToDatabase,
  getSyncQueue,
  initializeRoomDatabase,
  logLogin,
  logLogout,
  logSessionTimeout,
  getCurrentCompany,
  getSubscriptionStatus,
  getSessionUser,
  setSessionUser,
  saveSalesperson,
  isBranchInLockdown,
  checkPreviousBusinessDayStatus,
} from './db/roomDatabase';
import { startBrowserStorageQuotaGuard } from './db/storageQuotaGuard';
import { AndroidStatusBar } from './components/layout/AndroidStatusBar';
import { TopHeader } from './components/layout/TopHeader';
import { BottomNavigation } from './components/layout/BottomNavigation';
import { getActiveCartItemCount, subscribeToPOSCart } from './utils/posCartStorage';
import { historyNavigationService } from './services/historyNavigationService';
import { OfflineIndicator } from './components/pwa/OfflineIndicator';
import { SyncProgressIndicator } from './components/common/SyncProgressIndicator';
import { ModuleErrorBoundary } from './components/common/ModuleErrorBoundary';
import { ShieldCheck, Clock, Wifi, Crown, AlertTriangle, Shield, X, ArrowLeft } from 'lucide-react';
import { PageNavigationBar } from './components/layout/PageNavigationBar';
import { getRouteMeta, resolveSafeFallbackTab } from './navigation/routeRegistry';
import { initializeSystemConfigAndSync, fetchGlobalSystemConfig } from './services/systemConfig';
import { persistentSyncEngine } from './services/persistentSyncEngine';
import { meshSyncService } from './services/meshSyncService';
import { HubStoragePressureBanner } from './components/sync/HubStoragePressureBanner';
import { FunctionalHamburgerMenu } from './components/layout/FunctionalHamburgerMenu';
import {
  getLandingTabForUser,
  isModuleAllowedForUser,
  getUserPrimaryModules,
} from './services/roleNavigationService';
import { isTabAllowedUnderLockdownOrStocktake } from './services/stocktakeAccessService';
import { prefetchAppModules } from './services/modulePrefetcher';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { isDeviceTimeAutomatic } from './utils/clockSecurity';
import type { ActiveLeaderInfo } from './utils/localHubConfig';
import type { ColdHubHydrationProgress } from './services/sync/coldHubHydrationQueue';
import { PWAUpdateBanner } from './components/pwa/PWAUpdateBanner';

// Resilient lazy-loaded operational & admin modules (dramatically reduces initial startup payload)
const LoginScreen = lazyWithRetry(() => import('./components/auth/LoginScreen').then(m => ({ default: m.LoginScreen })), 'LoginScreen');
const HomeDashboard = lazyWithRetry(() => import('./components/dashboard/HomeDashboard').then(m => ({ default: m.HomeDashboard })), 'HomeDashboard');
const TrialExpiredLockScreen = lazyWithRetry(() => import('./components/auth/TrialExpiredLockScreen').then(m => ({ default: m.TrialExpiredLockScreen })), 'TrialExpiredLockScreen');
const ExchangeRatesModal = lazyWithRetry(() => import('./components/common/ExchangeRatesModal').then(m => ({ default: m.ExchangeRatesModal })), 'ExchangeRatesModal');
const SuperAdminDashboard = lazyWithRetry(() => import('./components/admin/SuperAdminDashboard').then(m => ({ default: m.SuperAdminDashboard })), 'SuperAdminDashboard');
const LocalHubSettingsModal = lazyWithRetry(() => import('./components/sync/LocalHubSettingsModal').then(m => ({ default: m.LocalHubSettingsModal })), 'LocalHubSettingsModal');
const POSRegister = lazyWithRetry(() => import('./components/pos/POSRegister').then(m => ({ default: m.POSRegister })), 'POSRegister');
const POSOrdersHistory = lazyWithRetry(() => import('./components/pos/POSOrdersHistory').then(m => ({ default: m.POSOrdersHistory })), 'POSOrdersHistory');
const CashBalancingModule = lazyWithRetry(() => import('./components/forms/CashBalancingModule').then(m => ({ default: m.CashBalancingModule })), 'CashBalancingModule');
const CustomerListScreen = lazyWithRetry(() => import('./components/customers/CustomerListScreen').then(m => ({ default: m.CustomerListScreen })), 'CustomerListScreen');
const CustomerChangeReport = lazyWithRetry(() => import('./components/reports/CustomerChangeReport').then(m => ({ default: m.CustomerChangeReport })), 'CustomerChangeReport');
const CustomerCreditReport = lazyWithRetry(() => import('./components/reports/CustomerCreditReport').then(m => ({ default: m.CustomerCreditReport })), 'CustomerCreditReport');
const SalesReport = lazyWithRetry(() => import('./components/reports/SalesReport').then(m => ({ default: m.SalesReport })), 'SalesReport');
const StaffAccessManagementScreen = lazyWithRetry(() => import('./components/admin/StaffAccessManagementScreen').then(m => ({ default: m.StaffAccessManagementScreen })), 'StaffAccessManagementScreen');
const DirectGoodsReceivedView = lazyWithRetry(() => import('./components/inventory/DirectGoodsReceivedView').then(m => ({ default: m.DirectGoodsReceivedView })), 'DirectGoodsReceivedView');
const InventoryMasterView = lazyWithRetry(() => import('./components/inventory/InventoryMasterView').then(m => ({ default: m.InventoryMasterView })), 'InventoryMasterView');
const BluetoothPrinterModal = lazyWithRetry(() => import('./components/common/BluetoothPrinterModal').then(m => ({ default: m.BluetoothPrinterModal })), 'BluetoothPrinterModal');
const P2PMeshSyncHub = lazyWithRetry(() => import('./components/sync/P2PMeshSyncHub').then(m => ({ default: m.P2PMeshSyncHub })), 'P2PMeshSyncHub');
const AuditLogView = lazyWithRetry(() => import('./components/admin/AuditLogView').then(m => ({ default: m.AuditLogView })), 'AuditLogView');
const GoogleSheetsSyncModal = lazyWithRetry(() => import('./components/sheets/GoogleSheetsSyncModal').then(m => ({ default: m.GoogleSheetsSyncModal })), 'GoogleSheetsSyncModal');
const SalespersonManagementModal = lazyWithRetry(() => import('./components/admin/SalespersonManagementModal').then(m => ({ default: m.SalespersonManagementModal })), 'SalespersonManagementModal');
const GoodsReceivedView = lazyWithRetry(() => import('./components/inventory/GoodsReceivedView').then(m => ({ default: m.GoodsReceivedView })), 'GoodsReceivedView');
const StockMovementView = lazyWithRetry(() => import('./components/inventory/StockMovementView').then(m => ({ default: m.StockMovementView })), 'StockMovementView');
const BatchTrackingView = lazyWithRetry(() => import('./components/inventory/BatchTrackingView').then(m => ({ default: m.BatchTrackingView })), 'BatchTrackingView');
const ProcurementReorderHub = lazyWithRetry(() => import('./components/inventory/ProcurementReorderHub').then(m => ({ default: m.ProcurementReorderHub })), 'ProcurementReorderHub');
const InventorySetupView = lazyWithRetry(() => import('./components/inventory/InventorySetupView').then(m => ({ default: m.InventorySetupView })), 'InventorySetupView');
const StocktakeHubScreen = lazyWithRetry(() => import('./components/stocktake/StocktakeHubScreen').then(m => ({ default: m.StocktakeHubScreen })), 'StocktakeHubScreen');
const SupplierListScreen = lazyWithRetry(() => import('./components/suppliers/SupplierListScreen').then(m => ({ default: m.SupplierListScreen })), 'SupplierListScreen');
const DailyGoodsReceivedReport = lazyWithRetry(() => import('./components/inventory/DailyGoodsReceivedReport').then(m => ({ default: m.DailyGoodsReceivedReport })), 'DailyGoodsReceivedReport');
const DataManagementHub = lazyWithRetry(() => import('./components/admin/DataManagementHub').then(m => ({ default: m.DataManagementHub })), 'DataManagementHub');
const UniversalReportBuilder = lazyWithRetry(() => import('./components/reports/UniversalReportBuilder').then(m => ({ default: m.UniversalReportBuilder })), 'UniversalReportBuilder');
const CustomReportsListView = lazyWithRetry(() => import('./components/reports/CustomReportsListView').then(m => ({ default: m.CustomReportsListView })), 'CustomReportsListView');
const PermissionsMatrixModal = lazyWithRetry(() => import('./components/admin/PermissionsMatrixModal').then(m => ({ default: m.PermissionsMatrixModal })), 'PermissionsMatrixModal');
const TenantDiagnosticsModal = lazyWithRetry(() => import('./components/admin/TenantDiagnosticsModal').then(m => ({ default: m.TenantDiagnosticsModal })), 'TenantDiagnosticsModal');
const BranchSetupScreen = lazyWithRetry(() => import('./components/admin/BranchSetupScreen').then(m => ({ default: m.BranchSetupScreen })), 'BranchSetupScreen');
const SyncDiagnosticsModal = lazyWithRetry(() => import('./components/sync/SyncDiagnosticsModal').then(m => ({ default: m.SyncDiagnosticsModal })), 'SyncDiagnosticsModal');
const IncomeStatement = lazyWithRetry(() => import('./reports/IncomeStatement').then(m => ({ default: m.IncomeStatement })), 'IncomeStatement');
const FixedCosts = lazyWithRetry(() => import('./pages/Settings/FixedCosts').then(m => ({ default: m.FixedCosts })), 'FixedCosts');

const ViewLoadingFallback = () => (
  <div className="flex flex-col items-center justify-center p-8 min-h-[220px] space-y-2.5">
    <div className="w-7 h-7 border-2 border-indigo-500/20 border-t-indigo-500 rounded-full animate-spin" />
    <span className="text-[11px] font-bold text-slate-400">Opening view...</span>
  </div>
);

const ModalLoadingFallback = () => (
  <div className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
    <div className="bg-slate-900 border border-slate-700 rounded-2xl px-6 py-5 flex flex-col items-center space-y-3 shadow-2xl">
      <div className="w-8 h-8 border-2 border-amber-500/20 border-t-amber-400 rounded-full animate-spin" />
      <span className="text-xs font-bold text-slate-200">Opening panel...</span>
    </div>
  </div>
);

const isSuperAdminUser = (user: Salesperson | null | undefined): boolean => {
  if (!user) return false;
  const normRole = String(user.role || '').trim().toUpperCase().replace(/\s+/g, '_');
  const normEmail = String(user.email || '').trim().toLowerCase();
  return (
    normRole === 'SUPER_ADMIN' ||
    normRole === 'SUPER_ADMINISTRATOR' ||
    normEmail === 'andrekudakwashe@gmail.com'
  );
};

const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes inactivity timeout

export default function App() {
  // Session User restored on boot so browser refresh never logs the user out or drops state
  const [currentUser, setLoggedInUser] = useState<Salesperson | null>(() => {
    initializeRoomDatabase();
    return getSessionUser();
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const saved = getSessionUser();
    if (saved) return getLandingTabForUser(saved);
    return 'home';
  });
  const [dbVersion, setDbVersion] = useState(0);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [isPermissionsModalOpen, setIsPermissionsModalOpen] = useState(false);
  const [isSuperAdminModalOpen, setIsSuperAdminModalOpen] = useState(false);
  const [isDiagnosticsModalOpen, setIsDiagnosticsModalOpen] = useState(false);
  const [isTenantDiagnosticsModalOpen, setIsTenantDiagnosticsModalOpen] = useState(false);
  const [tenantAlert, setTenantAlert] = useState<{ type: string; message: string } | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const [editingReportTemplateId, setEditingReportTemplateId] = useState<string | null>(null);
  const [isHamburgerOpen, setIsHamburgerOpen] = useState(false);
  const [isPrinterModalOpen, setIsPrinterModalOpen] = useState(false);
  const [unpairedActiveLeader, setUnpairedActiveLeader] = useState<ActiveLeaderInfo | null>(
    () => meshSyncService.getHubSecurityStatus().unpairedActiveLeader || null
  );
  const [coldHydrationProgress, setColdHydrationProgress] = useState<ColdHubHydrationProgress | null>(
    () => meshSyncService.getHubSecurityStatus().hydrationProgress || null
  );
  const [isFailoverPairModalOpen, setIsFailoverPairModalOpen] = useState(false);
  const [isHubArchiveModalOpen, setIsHubArchiveModalOpen] = useState(false);

  // Inactivity tracking state
  const lastActivityRef = useRef<number>(Date.now());
  const [warningSeconds, setWarningSeconds] = useState<number | null>(null);
  const [lockoutMessage, setLockoutMessage] = useState<string | null>(null);

  // Cross-form navigation state (e.g. from Customer directory -> create sale for customer)
  const [salePreselectedCustomer, setSalePreselectedCustomer] = useState<Customer | string | null>(null);
  const [targetDirectGrvId, setTargetDirectGrvId] = useState<string | null>(null);
  const [targetPoIdForDirectGrv, setTargetPoIdForDirectGrv] = useState<string | null>(null);
  const [targetPoIdForNormalGrv, setTargetPoIdForNormalGrv] = useState<string | null>(null);
  const [eodRedirectDate, setEodRedirectDate] = useState<string | null>(null);

  // Active in-progress POS register draft items count
  const [cartCount, setCartCount] = useState<number>(() => getActiveCartItemCount());

  useEffect(() => {
    return subscribeToPOSCart((count) => {
      setCartCount(count);
    });
  }, []);

  // Navigation & Android Phone Hardware Back Button Handler
  const [toastNotification, setToastNotification] = useState<string | null>(null);
  const toastTimeoutRef = useRef<any>(null);

  const showToastNotification = (msg: string, durationMs = 3500) => {
    setToastNotification(msg);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => {
      setToastNotification(null);
    }, durationMs);
  };

  useEffect(() => {
    startBrowserStorageQuotaGuard();
  }, []);

  // Listen to EOD completion / business day updates to clear Day-Lock notifications and refresh active trading day
  useEffect(() => {
    const onEodDone = (evt: Event) => {
      const detail = (evt as CustomEvent<{ date?: string; nextBusinessDate?: string; zReportNumber?: string }>)?.detail;
      setEodRedirectDate(null);
      setDbVersion((v) => v + 1);
      setToastNotification(null);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      const nextDayMsg = detail?.nextBusinessDate
        ? ` Active Trading Day rolled to ${detail.nextBusinessDate}.`
        : '';
      showToastNotification(
        `✓ End of Day${detail?.zReportNumber ? ` (${detail.zReportNumber})` : ''} completed.${nextDayMsg}`,
        4500
      );
    };
    const onBusinessDayUpdated = () => {
      setDbVersion((v) => v + 1);
    };
    window.addEventListener('saimetric_eod_completed', onEodDone);
    window.addEventListener('saimetric_business_day_updated', onBusinessDayUpdated);
    return () => {
      window.removeEventListener('saimetric_eod_completed', onEodDone);
      window.removeEventListener('saimetric_business_day_updated', onBusinessDayUpdated);
    };
  }, []);

  // Listen to Local Hub IP roaming / security toast notifications (non-blocking)
  useEffect(() => {
    const onHubToast = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      if (detail?.message) {
        showToastNotification(detail.message, 4500);
      }
    };
    const onHubSecurityUpdated = (event: Event) => {
      const detail = (event as CustomEvent<any>).detail;
      if (detail) {
        setUnpairedActiveLeader(detail.unpairedActiveLeader || null);
        setColdHydrationProgress(detail.hydrationProgress || null);
      }
    };
    const onUnpairedLeader = (event: Event) => {
      const detail = (event as CustomEvent<ActiveLeaderInfo>).detail;
      if (detail?.hubId) {
        setUnpairedActiveLeader(detail);
      }
    };
    window.addEventListener('saimetric_hub_toast', onHubToast);
    window.addEventListener('saimetric_hub_security_updated', onHubSecurityUpdated);
    window.addEventListener('saimetric_unpaired_leader_detected', onUnpairedLeader);
    return () => {
      window.removeEventListener('saimetric_hub_toast', onHubToast);
      window.removeEventListener('saimetric_hub_security_updated', onHubSecurityUpdated);
      window.removeEventListener('saimetric_unpaired_leader_detected', onUnpairedLeader);
    };
  }, []);

  const handleOpenSuperAdmin = () => {
    setIsHamburgerOpen(false);
    setIsSuperAdminModalOpen(true);
  };

  const handleNavigateTab = (newTab: ActiveTab) => {
    const activeUser = currentUser || getSessionUser();
    const rawTab = String(newTab || '');
    if (rawTab === 'super_admin' || rawTab === 'SuperAdminDashboard') {
      if (isSuperAdminUser(activeUser)) {
        handleOpenSuperAdmin();
        return;
      }
      historyNavigationService.pushTab('super_admin');
      setActiveTab('super_admin');
      return;
    }

    const userBranch = activeUser?.branchId || activeUser?.branch_id;
    if (activeUser && !isTabAllowedUnderLockdownOrStocktake(activeUser, newTab, userBranch)) {
      showToastNotification(
        activeUser.isCasual || activeUser.isVisitingCounter
          ? 'Counter Kiosk Mode: Access restricted to active Stocktake counting.'
          : 'Branch Lockdown Active: All staff are routed directly to Stocktake.',
        3500
      );
      historyNavigationService.pushTab('stocktake');
      setActiveTab('stocktake');
      return;
    }

    // Day-Lock Gatekeeper: prevent opening new day sales/POS if previous business day was never closed with EOD
    if (newTab === 'pos' || newTab === 'items' || newTab === 'counter') {
      const eodCheck = checkPreviousBusinessDayStatus(userBranch);
      if (eodCheck.requiresEod && eodCheck.unclosedDate) {
        showToastNotification(
          `Day-Lock Active: End-of-Day (Z-Report) has not been run for ${eodCheck.unclosedDate}. Opening Form 4 for ${eodCheck.unclosedDate}.`,
          4500
        );
        setEodRedirectDate(eodCheck.unclosedDate);
        historyNavigationService.pushTab('reconciliation');
        setActiveTab('reconciliation');
        return;
      }
    }

    if (newTab !== 'reconciliation') {
      setEodRedirectDate(null);
    }

    historyNavigationService.pushTab(newTab);
    setActiveTab(newTab);
  };

  const handleReturnToPrimary = () => {
    const activeUser = currentUser || getSessionUser();
    const target = activeUser ? getLandingTabForUser(activeUser) : 'home';
    handleNavigateTab(target);
  };

  const handleGoBack = () => {
    const activeUser = currentUser || getSessionUser();
    const fallback = resolveSafeFallbackTab(String(activeTab), activeUser);
    historyNavigationService.goBack(fallback);
  };

  // Real-time Stocktake Lockdown Listener: Freeze POS and route all non-exempt staff to stocktake when lockdown broadcasts
  useEffect(() => {
    const handleLockdownEvent = (e: any) => {
      const detail = e?.detail;
      const activeUser = getSessionUser();
      if (detail && detail.isLocked && activeUser) {
        setActiveTab((prev) => {
          if (!isTabAllowedUnderLockdownOrStocktake(activeUser, prev, detail.branchId || activeUser.branchId || activeUser.branch_id)) {
            return 'stocktake';
          }
          return prev;
        });
      }
      setDbVersion((v) => v + 1);
    };
    window.addEventListener('saimetric_stocktake_lockdown_updated', handleLockdownEvent);
    window.addEventListener('saimetric_lockdown_updated', handleLockdownEvent);
    return () => {
      window.removeEventListener('saimetric_stocktake_lockdown_updated', handleLockdownEvent);
      window.removeEventListener('saimetric_lockdown_updated', handleLockdownEvent);
    };
  }, []);

  const handleNavigateToDirectGrv = (grvId?: string) => {
    if (grvId) {
      setTargetDirectGrvId(grvId);
    }
    handleNavigateTab('direct_grv');
  };

  // Initialize Android / Mobile Back Key & Escape listener
  useEffect(() => {
    historyNavigationService.init(
      activeTab,
      (targetTab) => {
        if (targetTab !== 'reconciliation') {
          setEodRedirectDate(null);
        }
        setActiveTab(targetTab as ActiveTab);
      },
      (msg) => {
        setToastNotification(msg);
        setTimeout(() => setToastNotification(null), 2500);
      }
    );
  }, []);

  // Sync open modals with hardware back button (so pressing back closes modal first)
  useEffect(() => {
    if (isHamburgerOpen) {
      historyNavigationService.registerModalHandler('hamburger', () => {
        setIsHamburgerOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('hamburger');
    }
  }, [isHamburgerOpen]);

  useEffect(() => {
    if (isSyncModalOpen) {
      historyNavigationService.registerModalHandler('sync_modal', () => {
        setIsSyncModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('sync_modal');
    }
  }, [isSyncModalOpen]);

  useEffect(() => {
    if (isAdminModalOpen) {
      historyNavigationService.registerModalHandler('admin_modal', () => {
        setIsAdminModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('admin_modal');
    }
  }, [isAdminModalOpen]);

  useEffect(() => {
    if (isPermissionsModalOpen) {
      historyNavigationService.registerModalHandler('permissions_modal', () => {
        setIsPermissionsModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('permissions_modal');
    }
  }, [isPermissionsModalOpen]);

  useEffect(() => {
    if (isSuperAdminModalOpen) {
      historyNavigationService.registerModalHandler('super_admin_modal', () => {
        setIsSuperAdminModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('super_admin_modal');
    }
  }, [isSuperAdminModalOpen]);

  useEffect(() => {
    if (isDiagnosticsModalOpen) {
      historyNavigationService.registerModalHandler('diagnostics_modal', () => {
        setIsDiagnosticsModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('diagnostics_modal');
    }
  }, [isDiagnosticsModalOpen]);

  useEffect(() => {
    if (isTenantDiagnosticsModalOpen) {
      historyNavigationService.registerModalHandler('tenant_diag_modal', () => {
        setIsTenantDiagnosticsModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('tenant_diag_modal');
    }
  }, [isTenantDiagnosticsModalOpen]);

  useEffect(() => {
    if (isPrinterModalOpen) {
      historyNavigationService.registerModalHandler('printer_modal', () => {
        setIsPrinterModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('printer_modal');
    }
  }, [isPrinterModalOpen]);

  useEffect(() => {
    if (isFailoverPairModalOpen || isHubArchiveModalOpen) {
      historyNavigationService.registerModalHandler('local_hub_settings_modal', () => {
        setIsFailoverPairModalOpen(false);
        setIsHubArchiveModalOpen(false);
        return true;
      });
    } else {
      historyNavigationService.unregisterModalHandler('local_hub_settings_modal');
    }
  }, [isFailoverPairModalOpen, isHubArchiveModalOpen]);

  // Inactivity timer effect (5 minutes)
  useEffect(() => {
    if (!currentUser) return;

    lastActivityRef.current = Date.now();

    let lastThrottledTime = 0;
    const handleUserActivity = () => {
      const now = Date.now();
      lastActivityRef.current = now;
      if (now - lastThrottledTime > 1000) {
        lastThrottledTime = now;
        setWarningSeconds((prev) => (prev !== null ? null : prev));
      }
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((evt) => window.addEventListener(evt, handleUserActivity, { passive: true }));

    const timer = setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remainingMs = INACTIVITY_TIMEOUT_MS - elapsed;

      if (remainingMs <= 0) {
        logSessionTimeout(currentUser);
        setCurrentUser(null);
        setLoggedInUser(null);
        setWarningSeconds(null);
        setLockoutMessage('Terminal automatically locked after 5 minutes of inactivity. Please enter your PIN to resume.');
      } else if (remainingMs <= 30000) {
        setWarningSeconds(Math.ceil(remainingMs / 1000));
      } else {
        setWarningSeconds(null);
      }
    }, 1000);

    return () => {
      clearInterval(timer);
      events.forEach((evt) => window.removeEventListener(evt, handleUserActivity));
    };
  }, [currentUser]);

  // Subscribe to Room DB changes ONLY when App-shell fields (pending badge, company/subscription, or user branch) actually change.
  // Prevents full-App re-render storms during background Local Hub / Internet sync bursts.
  const appShellSignatureRef = useRef<string>('');
  useEffect(() => {
    const computeShellSignature = () => {
      const comp = getCurrentCompany();
      const sub = getSubscriptionStatus(comp);
      const q = getSyncQueue(comp.company_id);
      const pending = q.filter((i) => i.status === 'pending' || i.status === 'failed').length;
      return `${comp.company_id}|${comp.company_name}|${sub.isExpired}|${sub.isTrial}|${sub.daysRemaining}|${pending}`;
    };

    appShellSignatureRef.current = computeShellSignature();

    const unsubscribe = subscribeToDatabase(() => {
      const nextSig = computeShellSignature();
      if (nextSig !== appShellSignatureRef.current) {
        appShellSignatureRef.current = nextSig;
        setDbVersion((v) => v + 1);
      }
      const sess = getSessionUser();
      if (sess && currentUser && (sess.branchId !== currentUser.branchId || sess.branch_id !== currentUser.branch_id)) {
        setLoggedInUser(sess);
      }
    });
    return () => unsubscribe();
  }, [currentUser]);

  const handleBranchChange = (branchId: string, branchName: string) => {
    if (currentUser) {
      const updated: Salesperson = {
        ...currentUser,
        branchId,
        branch_id: branchId,
        branchName,
      };
      setLoggedInUser(updated);
      setSessionUser(updated);
      saveSalesperson(updated);
    }
    setDbVersion((v) => v + 1);
    meshSyncService.triggerCloudSyncNow(true).catch(() => {});
  };

  // Lightweight boot config fetch on mount (never blocks LoginScreen typing or saturates mobile 4G)
  useEffect(() => {
    fetchGlobalSystemConfig().catch(() => {});

    // Only run full tenant list background sync before login if device is already bound to a store
    let isBound = false;
    try {
      isBound = localStorage.getItem('saimetric_device_registered') === 'true';
    } catch {}
    if (isBound) {
      const timer = setTimeout(() => {
        initializeSystemConfigAndSync().catch(() => {});
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, []);

  // Post-login background engines: staggered after authentication so the landing screen & first taps are 100% instant offline-first
  useEffect(() => {
    if (!currentUser) return;
    prefetchAppModules();

    const configSyncTimer = setTimeout(() => {
      initializeSystemConfigAndSync().catch(() => {});
    }, 1800);

    const engineInitTimer = setTimeout(() => {
      persistentSyncEngine.initialize().catch((err) => console.warn('[App] Sync engine init error:', err));
    }, 2400);

    // Pull cloud catalog, sales, cash logs, customers & expenses shortly after landing screen has painted
    const loginSyncTimer = setTimeout(() => {
      meshSyncService.triggerCloudSyncNow(true).catch(() => {});
    }, 3600);

    const unsubAlerts = persistentSyncEngine.subscribeAlerts((alert) => {
      setTenantAlert(alert);
    });
    return () => {
      clearTimeout(configSyncTimer);
      clearTimeout(engineInitTimer);
      clearTimeout(loginSyncTimer);
      unsubAlerts();
    };
  }, [Boolean(currentUser)]);

  // Multi-layered clock tampering monitor (boot, focus, online, visibility, and 60s interval)
  useEffect(() => {
    const runClockCheck = () => {
      isDeviceTimeAutomatic().catch(() => {});
    };
    runClockCheck();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        runClockCheck();
      }
    };

    window.addEventListener('focus', runClockCheck);
    window.addEventListener('online', runClockCheck);
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = setInterval(runClockCheck, 60000);

    return () => {
      window.removeEventListener('focus', runClockCheck);
      window.removeEventListener('online', runClockCheck);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(intervalId);
    };
  }, []);

  const handleLoginSuccess = (user: Salesperson) => {
    lastActivityRef.current = Date.now();
    setWarningSeconds(null);
    setLockoutMessage(null);
    logLogin(user);
    setCurrentUser(user);
    setLoggedInUser(user);
    const landingTab = getLandingTabForUser(user);
    const userBranch = user.branchId || user.branch_id;
    const eodCheck = checkPreviousBusinessDayStatus(userBranch);
    if (
      user.isCasual ||
      user.isVisitingCounter ||
      isBranchInLockdown(userBranch) ||
      !isTabAllowedUnderLockdownOrStocktake(user, landingTab, userBranch)
    ) {
      historyNavigationService.resetStack('stocktake');
      setActiveTab('stocktake');
    } else if (eodCheck.requiresEod && eodCheck.unclosedDate && (landingTab === 'pos' || landingTab === 'items' || landingTab === 'counter')) {
      showToastNotification(
        `Day-Lock Active: Prior business day (${eodCheck.unclosedDate}) requires End-of-Day closure before new sales can open.`,
        4500
      );
      setEodRedirectDate(eodCheck.unclosedDate);
      historyNavigationService.resetStack('reconciliation');
      setActiveTab('reconciliation');
    } else {
      setEodRedirectDate(null);
      historyNavigationService.resetStack(landingTab);
      setActiveTab(landingTab);
    }

    // Re-Handshake on Login: Dispatch fresh HANDSHAKE packet to Local Hub
    meshSyncService.sendHandshake(user.branchId || user.branch_id, user.branchName);

    // Run login tenant schema version migration check & queue drain
    persistentSyncEngine.handleLoginMigrationCheck();
    persistentSyncEngine.drainSyncQueue().catch(() => {});
  };

  const handleLogout = (reason: string = 'User Logged Out') => {
    if (currentUser) {
      logLogout(currentUser, reason);
    }
    setCurrentUser(null);
    setLoggedInUser(null);
    setWarningSeconds(null);
    setLockoutMessage(null);
    historyNavigationService.resetStack('home');
    setActiveTab('home');
  };

  const handleCreateSaleForCustomer = (customer: Customer) => {
    setSalePreselectedCustomer(customer.name);
    handleNavigateTab('items');
  };

  const handleNavigateWithContext = (tab: ActiveTab, contextCustomer?: string) => {
    if (contextCustomer) {
      setSalePreselectedCustomer(contextCustomer);
    }
    handleNavigateTab(tab);
  };

  const smartUpdateBanner = <PWAUpdateBanner />;

  // If user is not logged in, display the Android Material 3 Login Screen
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans w-full max-w-[100vw] overflow-x-clip">
        {smartUpdateBanner}
        <AndroidStatusBar
          isOffline={isOfflineMode}
          onToggleOffline={() => setIsOfflineMode(!isOfflineMode)}
        />
        <ModuleErrorBoundary moduleName="Login Screen">
          <Suspense fallback={<ViewLoadingFallback />}>
            <LoginScreen onLoginSuccess={handleLoginSuccess} lockoutMessage={lockoutMessage} />
          </Suspense>
        </ModuleErrorBoundary>
        <OfflineIndicator isSimulatedOffline={isOfflineMode} dockPosition="top" />
      </div>
    );
  }

  // Check SaaS 14-day trial & license status
  const currentCompany = getCurrentCompany();
  const subStatus = getSubscriptionStatus(currentCompany);
  const isSuperAdmin = isSuperAdminUser(currentUser);

  // If trial has expired and user is not Super Admin, display the TrialExpiredLockScreen
  if (!isSuperAdmin && subStatus.isExpired) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans w-full max-w-[100vw] overflow-x-clip">
        {smartUpdateBanner}
        <AndroidStatusBar
          isOffline={isOfflineMode}
          onToggleOffline={() => setIsOfflineMode(!isOfflineMode)}
        />
        <ModuleErrorBoundary moduleName="Subscription Lock">
          <Suspense fallback={<ViewLoadingFallback />}>
            <TrialExpiredLockScreen
              onUnlockSuccess={() => setDbVersion((v) => v + 1)}
              onLogout={() => handleLogout()}
            />
          </Suspense>
        </ModuleErrorBoundary>
      </div>
    );
  }

  // Calculate sync queue status isolated to active tenant
  const activeCompany = getCurrentCompany();
  const queue = getSyncQueue(activeCompany.company_id);
  const pendingCount = queue.filter((i) => i.status === 'pending' || i.status === 'failed').length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-[#6A4DFF] selection:text-white relative w-full max-w-[100vw] overflow-x-clip">
      {smartUpdateBanner}
      {/* 5-minute inactivity countdown warning (< 30s) */}
      {warningSeconds !== null && warningSeconds > 0 && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 bg-amber-500 text-slate-950 px-4 py-2 rounded-full shadow-2xl font-black text-xs flex items-center space-x-2 border-2 border-amber-300 animate-bounce">
          <Clock className="w-4 h-4 text-slate-950" />
          <span>Inactivity Lock in {warningSeconds}s — Move cursor or tap screen to stay active</span>
        </div>
      )}

      {/* Toast Notification (e.g. Android Hardware Back Key "Press back again to exit") */}
      {toastNotification && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 text-white pl-4 pr-3 py-2 rounded-full shadow-2xl font-bold text-xs flex items-center space-x-2 border border-slate-700 backdrop-blur-md animate-fadeIn max-w-[90vw]">
          <span className="truncate">{toastNotification}</span>
          <button
            onClick={() => {
              if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
              setToastNotification(null);
            }}
            className="text-slate-400 hover:text-white p-1 rounded-full transition-colors shrink-0"
            title="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 1. Android Simulated Status Bar */}
      <AndroidStatusBar
        isOffline={isOfflineMode}
        onToggleOffline={() => setIsOfflineMode(!isOfflineMode)}
        onOpenConnectivity={() => handleNavigateTab('p2p_mesh')}
      />

      {/* 2. Top Application Header with User Status, Profile & Direct Logout Button */}
      <TopHeader
        currentUser={currentUser}
        onLogout={handleLogout}
        pendingSyncCount={pendingCount}
        isOffline={isOfflineMode}
        onToggleOffline={() => setIsOfflineMode(!isOfflineMode)}
        onOpenSyncModal={() => setIsSyncModalOpen(true)}
        onOpenAdminModal={() => setIsAdminModalOpen(true)}
        onOpenPermissions={() => setIsPermissionsModalOpen(true)}
        onOpenSuperAdmin={isSuperAdmin ? handleOpenSuperAdmin : undefined}
        onOpenDiagnostics={() => setIsDiagnosticsModalOpen(true)}
        onOpenTenantDiagnostics={() => setIsTenantDiagnosticsModalOpen(true)}
        onOpenHamburgerMenu={() => setIsHamburgerOpen(true)}
        onOpenPrinterModal={() => setIsPrinterModalOpen(true)}
        onBranchChange={handleBranchChange}
        onTabChange={(tab) => {
          if (tab !== 'pos' && tab !== 'items' && tab !== 'counter' && tab !== 'sales') {
            setSalePreselectedCustomer(null);
          }
          handleNavigateTab(tab);
        }}
      />

      {/* Tenant Context Alert Banner (Subscription status, sheet switch, isolation mode) */}
      {tenantAlert && (
        <div className="bg-gradient-to-r from-indigo-950 via-purple-950 to-indigo-950 border-b border-indigo-700/60 px-3 sm:px-4 py-2 flex items-center justify-between text-xs text-indigo-200 animate-fadeIn">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>Tenant Update:</strong> {tenantAlert.message}
            </span>
          </div>
          <button
            onClick={() => setTenantAlert(null)}
            className="text-[11px] text-indigo-300 hover:text-white underline ml-3"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* SaaS Trial Status Alert Banner */}
      {!isSuperAdmin && subStatus.isTrial && !subStatus.isExpired && (
        <div className="bg-gradient-to-r from-amber-500/20 via-orange-500/20 to-amber-500/20 border-b border-amber-500/30 px-3 sm:px-4 py-2 flex items-center justify-between text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate">
              <strong>14-Day Free Trial:</strong> {subStatus.daysRemaining} day(s) remaining for <strong>{currentCompany.company_name}</strong> (Expires {subStatus.nextBillingDate})
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const msg = `Hi Andre, I am enjoying my SAIMETRIC POS trial for ${currentCompany.company_name} (${currentCompany.company_id}). I want to confirm payment for the full license.`;
              navigator.clipboard.writeText(msg);
              window.open(`https://wa.me/263771234567?text=${encodeURIComponent(msg)}`, '_blank');
            }}
            className="px-2.5 py-1 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] shadow-sm shrink-0 flex items-center gap-1 cursor-pointer"
          >
            <span>Confirm Payment</span>
            <span>&rarr;</span>
          </button>
        </div>
      )}

      {/* Super Admin Session Indicator */}
      {isSuperAdmin && (
        <div className="bg-gradient-to-r from-amber-500/20 via-purple-500/20 to-amber-500/20 border-b border-amber-500/30 px-3 sm:px-4 py-1.5 flex items-center justify-between text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <Crown className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate">
              Super Admin: <strong>Andre Kudakwashe</strong> • Active Workspace: <strong>{currentCompany.company_name}</strong> ({currentCompany.company_id})
            </span>
          </div>
          <button
            type="button"
            onClick={handleOpenSuperAdmin}
            className="px-2.5 py-0.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] shrink-0 cursor-pointer"
          >
            Manage SaaS Tenants &rarr;
          </button>
        </div>
      )}

      {/* 3. Main Screen View Area */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-2 sm:px-4 pt-2 sm:pt-4 overflow-x-clip">
        {/* Role Access Restriction Screen */}
        {currentUser && !isModuleAllowedForUser(currentUser, activeTab) ? (
          <div className="bg-slate-900 border border-amber-500/40 rounded-3xl p-6 sm:p-8 max-w-xl mx-auto my-8 text-center space-y-4 shadow-2xl animate-fadeIn">
            <div className="w-16 h-16 rounded-3xl bg-amber-400/20 text-amber-300 flex items-center justify-center mx-auto border border-amber-400/30">
              <Shield className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-black text-white">Module Access Restricted</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Your assigned role (<strong className="text-amber-400 font-mono">{currentUser.role}</strong>) does not have access to the <strong className="text-white">{String(activeTab).replace(/_/g, ' ')}</strong> module. The system ensures each staff member sees only what their role is meant for.
            </p>
            <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 text-left text-xs space-y-2">
              <p className="font-bold text-amber-300">Your Primary Role Modules:</p>
              <div className="flex flex-wrap gap-2 pt-1">
                {getUserPrimaryModules(currentUser).map((m, idx) => (
                  <button
                    key={`${m.id}-${idx}`}
                    type="button"
                    onClick={() => handleNavigateTab(m.id)}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-purple-900/60 text-slate-200 hover:text-white font-bold text-xs border border-slate-700 transition cursor-pointer"
                  >
                    #{idx + 1} {m.shortLabel}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleGoBack}
                className="py-2.5 px-5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs border border-slate-700 flex items-center gap-1.5 transition active:scale-95 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Go Back</span>
              </button>
              <button
                type="button"
                onClick={handleReturnToPrimary}
                className="py-2.5 px-6 rounded-xl bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] text-white font-black text-xs shadow-lg transition active:scale-95 cursor-pointer"
              >
                Return to Your Primary Screen
              </button>
            </div>
          </div>
        ) : (
          <>
            {(() => {
              const currentRouteMeta = getRouteMeta(activeTab);
              if (!currentRouteMeta.showBackBar) return null;
              const prevTab = historyNavigationService.getPreviousTab();
              const prevTitle = prevTab ? getRouteMeta(prevTab).title : null;
              return (
                <PageNavigationBar
                  routeMeta={currentRouteMeta}
                  previousTabTitle={prevTitle}
                  onGoBack={handleGoBack}
                  onGoHome={handleReturnToPrimary}
                />
              );
            })()}
          <ModuleErrorBoundary
            key={activeTab}
            moduleName={activeTab}
            onGoBack={handleGoBack}
            onReturnHome={handleReturnToPrimary}
          >
            <Suspense fallback={<ViewLoadingFallback />}>
            {/* POS REGISTER WORKFLOW (Screens 1, 2, 3) */}
        {(activeTab === 'home' ||
          activeTab === 'pos' ||
          activeTab === 'items' ||
          activeTab === 'counter' ||
          activeTab === 'more') && (
          <POSRegister
            currentUser={currentUser}
            onLogout={handleLogout}
            onNavigate={handleNavigateWithContext}
            preSelectedCustomerName={
              typeof salePreselectedCustomer === 'string'
                ? salePreselectedCustomer
                : salePreselectedCustomer?.name
            }
            activeGlobalTab={activeTab}
          />
        )}

        {/* RECEIPTS & INVOICE HISTORY (Screenshot Tab "Today" / Receipts) */}
        {(activeTab === 'today' || activeTab === 'orders' || activeTab === 'receipts') && (
          <POSOrdersHistory
            currentUser={currentUser}
            onNavigate={handleNavigateWithContext}
          />
        )}

        {/* REPORTS HUB (Screenshot Tab "Reports") */}
        {activeTab === 'reports' && (
          <div className="space-y-4 pb-24 animate-fadeIn">
            <div className="bg-gradient-to-r from-[#6A4DFF] via-[#7B5BFF] to-[#FF8A00] text-white rounded-3xl p-4 sm:p-5 shadow-xl flex items-center justify-between">
              <div>
                <h2 className="text-xl font-black">Audit & Debtor Reports</h2>
                <p className="text-xs text-white/80">Real-time ledgers, credit aging & change reports</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Universal No-Code Report Builder & Saved Reports (Super Admin Only) */}
              {isSuperAdmin && (
                <div
                  id="card-reports-nocode-builder"
                  onClick={() => handleNavigateTab('custom_reports')}
                  className="bg-gradient-to-br from-[#6A4DFF]/30 via-indigo-950/80 to-slate-900 border-2 border-[#6A4DFF]/60 hover:border-[#6A4DFF] rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-xl md:col-span-2 relative overflow-hidden"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-base font-black text-white group-hover:text-purple-300 flex items-center gap-2">
                      <span className="text-xl">✨</span>
                      <span>Universal No-Code Report Builder &amp; Saved Reports</span>
                    </span>
                    <div className="flex items-center space-x-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-purple-500/30 text-purple-200 text-xs font-bold font-mono border border-purple-500/40">
                        Super Admin
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold font-mono border border-emerald-500/30">
                        5-Step Wizard
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300">
                    Build ANY custom report from ANY table (Sales, Products, Inventory, Customers, Suppliers, Staff, Deliveries) without writing code. Auto-suggest joins, role-based access control, interactive charts, and CSV exports.
                  </p>
                </div>
              )}

              {/* Audit Log & Security Ledger Card */}
              <div
                id="card-reports-audit-log"
                onClick={() => handleNavigateTab('audit_log')}
                className="bg-gradient-to-br from-purple-950/80 via-slate-900 to-slate-900 border border-purple-500/40 hover:border-purple-400 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-lg md:col-span-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-base font-black text-white group-hover:text-purple-300 flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-purple-400" />
                    <span>POS Terminal Audit Log &amp; Security Ledger</span>
                  </span>
                  <div className="flex items-center space-x-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold font-mono border border-emerald-500/30 flex items-center space-x-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                      <span>Audit Log: ON</span>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-xs font-bold font-mono">
                      Security
                    </span>
                  </div>
                </div>
                <p className="text-xs text-slate-300">
                  Immutable tamper-evident records of logins, 5-minute inactivity logouts, and Manager PIN authorizations for Refunds, Voids, and Discounts &gt; 5%.
                </p>
              </div>

              {/* P2P WiFi Mesh Connections & Sync Ledger */}
              <div
                id="card-reports-p2p-mesh"
                onClick={() => handleNavigateTab('p2p_mesh')}
                className="bg-gradient-to-br from-indigo-950/80 via-slate-900 to-slate-900 border border-indigo-500/40 hover:border-indigo-400 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-lg md:col-span-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-base font-black text-white group-hover:text-indigo-300 flex items-center gap-2">
                    <Wifi className="w-5 h-5 text-indigo-400" />
                    <span>P2P WiFi Mesh Connections &amp; Sync Ledger</span>
                  </span>
                  <div className="flex items-center space-x-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold font-mono border border-emerald-500/30 flex items-center space-x-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                      <span>Mesh: Active</span>
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 text-xs font-bold font-mono">
                      3 to 50 Devices
                    </span>
                  </div>
                </div>
                <p className="text-xs text-slate-300">
                  Inspect active peer connections, NSD auto-discovery, epidemic broadcast hops, packet delivery acknowledgments, and opportunistic Google Sheets cloud sync.
                </p>
              </div>

              {/* Income Statement / True Profit & Loss Card */}
              <div
                id="card-reports-income-statement"
                onClick={() => handleNavigateTab('income_statement')}
                className="bg-gradient-to-br from-emerald-950/80 via-slate-900 to-slate-900 border-2 border-emerald-500/60 hover:border-emerald-400 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-xl md:col-span-2 relative overflow-hidden"
              >
                <div className="flex items-center justify-between">
                  <span className="text-base font-black text-white group-hover:text-emerald-300 flex items-center gap-2">
                    <span className="text-emerald-400 text-lg">📊</span>
                    <span>Income Statement / True Profit &amp; Loss (P&amp;L)</span>
                  </span>
                  <div className="flex items-center space-x-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold font-mono border border-emerald-500/30">
                      Prorated Fixed Costs
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-xs font-bold font-mono">
                      Accrual &amp; Cash
                    </span>
                  </div>
                </div>
                <p className="text-xs text-slate-300">
                  Calculates true net profit after Revenue, COGS, variable expenses, internal consumption, and monthly fixed overheads (Rent, Salaries, Internet) prorated to daily rates.
                </p>
              </div>

              <div
                onClick={() => handleNavigateTab('sales_report')}
                className="bg-gradient-to-br from-indigo-950/80 via-slate-900 to-slate-900 border border-indigo-500/40 hover:border-indigo-400 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-lg md:col-span-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-base font-black text-white group-hover:text-indigo-300 flex items-center gap-2">
                    <span className="text-indigo-400">📈</span>
                    <span>Sales, Profit & Top Stocks Report</span>
                  </span>
                  <span className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold font-mono border border-emerald-500/30">
                    Financial & Stock Insights
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  Comprehensive performance breakdown showing total revenue, gross profit, markup margins, product sales volume, and top moving stocks.
                </p>
              </div>

              <div
                onClick={() => handleNavigateTab('credit_report')}
                className="bg-slate-900 border border-slate-800 hover:border-orange-500/50 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-white group-hover:text-orange-400">
                    Form 3 Credit Sales & Debtor Ledger
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-xs font-bold font-mono">
                    Debtors
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Track overdue balances, days owing, and customer credit limits with WhatsApp reminders.
                </p>
              </div>

              <div
                onClick={() => handleNavigateTab('change_report')}
                className="bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-white group-hover:text-emerald-400">
                    Customer Change Left Behind
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold font-mono">
                    Unsettled
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Track change held in shop trust for customers, settle balances or apply to new purchases.
                </p>
              </div>

              <div
                onClick={() => handleNavigateTab('cash_balancing')}
                className="bg-slate-900 border border-slate-800 hover:border-purple-500/50 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-md"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-white group-hover:text-purple-400">
                    Forms 1–4 Cash Drawer Balancing
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-xs font-bold font-mono">
                    Audit
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Form 1 (Count), Form 2 (Movements), Form 3 (Credit/Change), Form 4 (Variance Audit).
                </p>
              </div>

              <div
                onClick={() => handleNavigateTab('data_management')}
                className="bg-gradient-to-br from-indigo-950/80 to-slate-900 border border-indigo-500/40 hover:border-indigo-400 rounded-3xl p-5 cursor-pointer transition active:scale-[0.99] space-y-2 group shadow-md md:col-span-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-black text-white group-hover:text-indigo-300 flex items-center gap-2">
                    <span>📊</span>
                    <span>Admin Data Center & All Reports Export</span>
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold font-mono">
                    Import / Export
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  Export or import Inventory, Customers, and Suppliers. Single-click CSV export for all 12 operational reports & system master backups.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* CASH BALANCING MODULE (UNIFIED FORMS 1-4) */}
        {activeTab === 'cash_balancing' && (
          <CashBalancingModule
            currentUser={currentUser}
            initialSubTab="form1"
            preselectedCustomer={
              typeof salePreselectedCustomer === 'string'
                ? salePreselectedCustomer
                : salePreselectedCustomer?.name
            }
            onNavigateHome={handleReturnToPrimary}
            onNavigateToPOS={() => handleNavigateTab('pos')}
            onNavigateToCreditReport={() => handleNavigateTab('credit_report')}
            onNavigateToDirectGrv={handleNavigateToDirectGrv}
          />
        )}

        {/* MULTI-CURRENCY & EXCHANGE RATES */}
        {activeTab === 'multi_currency' && (
          <div className="space-y-4">
            <CashBalancingModule
              currentUser={currentUser}
              initialSubTab="form1"
              onNavigateHome={handleReturnToPrimary}
              onNavigateToPOS={() => handleNavigateTab('pos')}
              onNavigateToCreditReport={() => handleNavigateTab('credit_report')}
              onNavigateToDirectGrv={handleNavigateToDirectGrv}
            />
            <ExchangeRatesModal
              isOpen={true}
              onClose={handleGoBack}
              currentUser={currentUser}
            />
          </div>
        )}

        {/* HOME & EXECUTIVE DASHBOARD */}
        {activeTab === 'dashboard' && (
          <HomeDashboard
            currentUser={currentUser}
            onNavigateTab={(tab) => handleNavigateTab(tab)}
            onOpenSyncModal={() => setIsSyncModalOpen(true)}
            onOpenAdminModal={() => setIsAdminModalOpen(true)}
            onLogout={handleLogout}
          />
        )}

        {/* DIRECT FORM TABS (IF LINKED DIRECTLY) */}
        {activeTab === 'cash_count' && (
          <CashBalancingModule
            currentUser={currentUser}
            initialSubTab="form1"
            onNavigateHome={handleReturnToPrimary}
            onNavigateToPOS={() => handleNavigateTab('pos')}
            onNavigateToDirectGrv={handleNavigateToDirectGrv}
          />
        )}

        {activeTab === 'cash_log' && (
          <CashBalancingModule
            currentUser={currentUser}
            initialSubTab="form2"
            onNavigateHome={handleReturnToPrimary}
            onNavigateToPOS={() => handleNavigateTab('pos')}
            onNavigateToDirectGrv={handleNavigateToDirectGrv}
          />
        )}

        {/* SALES, PROFIT & TOP STOCKS REPORT (All Sales & Transactions) */}
        {(activeTab === 'sales_report' || activeTab === 'sales') && (
          <SalesReport
            currentUser={currentUser}
            onNavigateToPOS={() => handleNavigateTab('pos')}
            onNavigateToInventory={() => handleNavigateTab('inventory')}
            onClose={handleGoBack}
          />
        )}

        {/* INCOME STATEMENT / TRUE PROFIT REPORT (WITH PRORATED FIXED COSTS) */}
        {activeTab === 'income_statement' && (
          <IncomeStatement
            currentUser={currentUser}
            onNavigateToFixedCosts={() => handleNavigateTab('fixed_costs')}
            onNavigateToWhereIsMyMoney={() => handleNavigateTab('cash_balancing')}
          />
        )}

        {/* MONTHLY FIXED COSTS (RENT, SALARIES, TELONE/INTERNET) SETTINGS */}
        {activeTab === 'fixed_costs' && (
          <FixedCosts
            currentUser={currentUser}
            onBack={handleGoBack}
            onNavigateToIncomeStatement={() => handleNavigateTab('income_statement')}
          />
        )}

        {activeTab === 'reconciliation' && (
          <CashBalancingModule
            currentUser={currentUser}
            initialSubTab="form4"
            initialDate={eodRedirectDate}
            onNavigateHome={() => {
              setEodRedirectDate(null);
              handleReturnToPrimary();
            }}
            onNavigateToPOS={() => {
              setEodRedirectDate(null);
              handleNavigateTab('pos');
            }}
            onNavigateToDirectGrv={handleNavigateToDirectGrv}
          />
        )}

        {/* CUSTOMER DATABASE (MERGED) */}
        {activeTab === 'customers' && (
          <CustomerListScreen
            currentUser={currentUser}
            onSelectCustomerForSale={handleCreateSaleForCustomer}
            onNavigateToCreditReport={(customerName) => {
              setSalePreselectedCustomer(customerName);
              handleNavigateTab('credit_report');
            }}
            onNavigateToChangeReport={(customerName) => {
              setSalePreselectedCustomer(customerName);
              handleNavigateTab('change_report');
            }}
          />
        )}

        {/* CUSTOMER CHANGE REPORT */}
        {activeTab === 'change_report' && (
          <CustomerChangeReport
            currentUser={currentUser}
            onNavigateToForm3={(customerName) => {
              if (customerName) setSalePreselectedCustomer(customerName);
              handleNavigateTab('cash_balancing');
            }}
            onClose={handleGoBack}
          />
        )}

        {/* CUSTOMER CREDIT DEBT REPORT */}
        {activeTab === 'credit_report' && (
          <CustomerCreditReport
            currentUser={currentUser}
            onNavigateToForm3={(customerName) => {
              if (customerName) setSalePreselectedCustomer(customerName);
              handleNavigateTab('sales');
            }}
            onClose={handleGoBack}
          />
        )}

        {/* POS TERMINAL AUDIT LOG & SECURITY VIEW */}
        {activeTab === 'audit_log' && (
          <AuditLogView onBack={handleGoBack} />
        )}

        {/* SUPPLIER DATABASE (CRUD + INVOICE HISTORY) */}
        {activeTab === 'suppliers' && (
          <SupplierListScreen
            currentUser={currentUser}
            onNavigateToGRN={(_supplierName) => {
              handleNavigateTab('goods_received');
            }}
            onNavigateHome={handleReturnToPrimary}
          />
        )}

        {/* DAILY GOODS RECEIVED ADMIN REPORT */}
        {activeTab === 'grn_daily_report' && (
          <DailyGoodsReceivedReport
            onGoToGRN={() => handleNavigateTab('goods_received')}
          />
        )}

        {/* DIRECT SUPPLIES DELIVERY (GRV) - Standalone module accessible to Cashiers, Supervisors & Managers */}
        {activeTab === 'direct_grv' && (
          <div className="space-y-4 animate-fadeIn">
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => handleNavigateTab('pos')}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition shadow cursor-pointer"
              >
                Open POS Register
              </button>
            </div>
            <DirectGoodsReceivedView
              currentUser={currentUser}
              onGoToMaster={() => handleNavigateTab('inventory')}
              onGoToHome={handleReturnToPrimary}
              onOpenReorderHub={() => handleNavigateTab('procurement_reorder')}
              preselectedGrvId={targetDirectGrvId}
              onClearPreselectedGrv={() => setTargetDirectGrvId(null)}
              preselectedPoId={targetPoIdForDirectGrv}
              onClearPreselectedPo={() => setTargetPoIdForDirectGrv(null)}
            />
          </div>
        )}

        {/* INVENTORY MASTER CATALOG - Standalone module guarded by role */}
        {activeTab === 'inventory' && (
          <InventoryMasterView
            currentUser={currentUser}
            onTriggerGRN={() => handleNavigateTab('goods_received')}
            onOpenGRN={() => handleNavigateTab('goods_received')}
            onOpenReorderHub={() => handleNavigateTab('procurement_reorder')}
          />
        )}

        {/* PURCHASE ORDERS & REORDER INSIGHTS HUB */}
        {(activeTab === 'procurement_reorder' || activeTab === 'reorder_hub') && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <ProcurementReorderHub
              currentUser={currentUser}
              onNavigateToDirectGrv={() => handleNavigateTab('direct_grv')}
              onReceiveDirectGrvPo={(poId) => {
                setTargetPoIdForDirectGrv(poId);
                handleNavigateTab('direct_grv');
              }}
              onReceiveNormalGrvPo={(poId) => {
                setTargetPoIdForNormalGrv(poId);
                handleNavigateTab('goods_received');
              }}
              onGoToMaster={() => handleNavigateTab('inventory')}
            />
          </Suspense>
        )}

        {/* GOODS RECEIVED NOTES (GRN) - Standalone module guarded by role */}
        {activeTab === 'goods_received' && (
          <GoodsReceivedView
            currentUser={currentUser}
            preselectedPoId={targetPoIdForNormalGrv}
            onClearPreselectedPo={() => setTargetPoIdForNormalGrv(null)}
            onGoToMaster={() => handleNavigateTab('inventory')}
            onGoToHome={() => handleNavigateTab('home')}
          />
        )}

        {/* STOCK MOVEMENTS & TRANSFERS - Standalone module guarded by role */}
        {activeTab === 'stock_movement' && (
          <StockMovementView
            currentUser={currentUser}
            onTriggerGRN={() => handleNavigateTab('goods_received')}
          />
        )}

        {/* STOCKTAKE & PHYSICAL AUDIT - Standalone module guarded by role */}
        {activeTab === 'stocktake' && (
          <StocktakeHubScreen
            currentUser={currentUser}
            onGoToMaster={() => handleNavigateTab('inventory')}
            onGoToHome={() => handleNavigateTab('home')}
          />
        )}

        {/* FIFO BATCH TRACKING & EXPIRY */}
        {activeTab === 'fifo_reports' && (
          <BatchTrackingView
            currentUser={currentUser}
            onOpenGRN={() => handleNavigateTab('goods_received')}
            onOpenReorderHub={() => handleNavigateTab('procurement_reorder')}
          />
        )}

        {/* INVENTORY SETUP & RULES */}
        {activeTab === 'inventory_setup' && (
          <InventorySetupView
            currentUser={currentUser}
            onGoToMaster={() => handleNavigateTab('inventory')}
            onGoToHome={() => handleNavigateTab('home')}
          />
        )}

        {/* STAFF ACCESS & PERMISSIONS VIEW */}
        {(activeTab === 'staff_access' || activeTab === 'salespeople') && (
          <StaffAccessManagementScreen
            currentUser={currentUser}
            onNavigateHome={handleReturnToPrimary}
            onNavigateTab={(tab) => handleNavigateTab(tab)}
          />
        )}

        {/* BRANCH SETUP & PARTITIONS VIEW */}
        {activeTab === 'branch_setup' && (
          <BranchSetupScreen
            currentUser={currentUser}
            onNavigateHome={handleReturnToPrimary}
            onNavigateTab={(tab) => handleNavigateTab(tab)}
          />
        )}

        {/* SAAS MULTI-TENANT SUPER ADMIN VIEW */}
        {activeTab === 'super_admin' && !isSuperAdminModalOpen && (
          isSuperAdmin ? (
            <SuperAdminDashboard
              isOpen={true}
              currentUser={currentUser}
              onClose={handleGoBack}
              onOpenSheetSetup={() => setIsSyncModalOpen(true)}
              onOpenReportBuilder={() => handleNavigateTab('custom_reports')}
            />
          ) : (
            <div className="p-8 text-center bg-slate-900 border border-red-500/40 rounded-3xl space-y-4 max-w-lg mx-auto mt-12 shadow-2xl">
              <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mx-auto text-3xl">
                🛡️
              </div>
              <h2 className="text-xl font-black text-white">Access Restricted</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                The SaaS Multi-Tenant Management console is strictly restricted to Platform Super Administrators. Your current role (<span className="text-amber-400 font-mono font-bold">{currentUser.role}</span>) does not have access.
              </p>
              <button
                type="button"
                onClick={handleReturnToPrimary}
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm font-bold transition cursor-pointer"
              >
                Return to Primary Screen
              </button>
            </div>
          )
        )}

        {/* ADMIN DATA CENTER (IMPORT/EXPORT & REPORTS EXPORT) */}
        {activeTab === 'data_management' && (
          <DataManagementHub
            currentUser={currentUser}
            initialTab="inventory"
            onNavigateHome={handleReturnToPrimary}
            onNavigateTab={(tab) => handleNavigateTab(tab)}
          />
        )}

        {/* SHEETS SYNC VIEW (SUPER ADMIN EXCLUSIVE) */}
        {activeTab === 'sheets' && (
          isSuperAdmin ? (
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center space-y-4 max-w-xl mx-auto my-8">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto text-2xl">
                📊
              </div>
              <h2 className="text-xl font-bold text-white">Google Sheets Master Sync &amp; Setup</h2>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Real-time synchronization for Customers, Cash Logs, Sales, Products, and Reconciliations across all tenant sheets.
              </p>
              <div className="flex gap-3 justify-center">
                <button
                  type="button"
                  onClick={() => setIsSyncModalOpen(true)}
                  className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] text-white text-xs font-bold shadow-lg cursor-pointer transition active:scale-95"
                >
                  Open Live Sync Controls
                </button>
                <button
                  type="button"
                  onClick={() => setIsSuperAdminModalOpen(true)}
                  className="px-5 py-2.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer transition"
                >
                  Super Admin Sheet Hub
                </button>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center bg-slate-900 border border-red-500/40 rounded-3xl space-y-4 max-w-lg mx-auto mt-12 shadow-2xl">
              <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mx-auto text-3xl">
                🛡️
              </div>
              <h2 className="text-xl font-black text-white">Access Restricted</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Google Sheets setup and live synchronization are platform Super Admin functions. Store owners cannot modify or connect sheets directly.
              </p>
              <button
                type="button"
                onClick={handleReturnToPrimary}
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm font-bold transition cursor-pointer"
              >
                Return to Primary Screen
              </button>
            </div>
          )
        )}

        {/* UNIVERSAL NO-CODE REPORT BUILDER (SUPER ADMIN ONLY) */}
        {activeTab === 'report_builder' && (
          isSuperAdmin ? (
            <UniversalReportBuilder
              currentUser={currentUser}
              initialTemplateId={editingReportTemplateId}
              onClose={() => {
                setEditingReportTemplateId(null);
                handleNavigateTab('custom_reports');
              }}
              onSaved={(_saved) => {
                setEditingReportTemplateId(null);
                handleNavigateTab('custom_reports');
              }}
            />
          ) : (
            <div className="p-8 text-center bg-slate-900 border border-red-500/40 rounded-3xl space-y-4 max-w-lg mx-auto mt-12 shadow-2xl">
              <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mx-auto text-3xl">
                🛡️
              </div>
              <h2 className="text-xl font-black text-white">Access Restricted</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                The Universal Report Builder is a Super Admin function. Store owners and staff cannot build or modify custom multi-table report definitions.
              </p>
              <button
                type="button"
                onClick={() => handleNavigateTab('reports')}
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm font-bold transition cursor-pointer"
              >
                Return to Standard Reports
              </button>
            </div>
          )
        )}

        {/* SAVED CUSTOM REPORTS DIRECTORY (SUPER ADMIN ONLY) */}
        {activeTab === 'custom_reports' && (
          isSuperAdmin ? (
            <CustomReportsListView
              currentUser={currentUser}
              onCreateNewReport={() => {
                setEditingReportTemplateId(null);
                handleNavigateTab('report_builder');
              }}
              onEditReport={(templateId) => {
                setEditingReportTemplateId(templateId);
                handleNavigateTab('report_builder');
              }}
              onBack={handleGoBack}
            />
          ) : (
            <div className="p-8 text-center bg-slate-900 border border-red-500/40 rounded-3xl space-y-4 max-w-lg mx-auto mt-12 shadow-2xl">
              <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mx-auto text-3xl">
                🛡️
              </div>
              <h2 className="text-xl font-black text-white">Access Restricted</h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Custom No-Code Report management is a Super Admin function. Store owners cannot modify or configure report templates.
              </p>
              <button
                type="button"
                onClick={() => handleNavigateTab('reports')}
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm font-bold transition cursor-pointer"
              >
                Return to Standard Reports
              </button>
            </div>
          )
        )}

        {/* SCALABLE P2P WIFI MESH SYNC HUB */}
        {(activeTab === 'p2p_mesh' || activeTab === 'connectivity') && (
          <P2PMeshSyncHub onBack={handleGoBack} />
        )}
          </Suspense>
          </ModuleErrorBoundary>
          </>
        )}
      </main>

      {/* 3. Android Material 3 Bottom Navigation with Role-Ranked Tabs */}
      <BottomNavigation
        activeTab={activeTab}
        currentUser={currentUser}
        pendingSyncCount={pendingCount}
        cartCount={cartCount}
        onOpenMenu={() => setIsHamburgerOpen(true)}
        onTabChange={(tab) => {
          if (tab !== 'pos' && tab !== 'items' && tab !== 'counter' && tab !== 'sales') {
            setSalePreselectedCustomer(null);
          }
          handleNavigateTab(tab);
        }}
      />

      {/* Core Functional Grouping Hamburger Menu Drawer */}
      <FunctionalHamburgerMenu
        isOpen={isHamburgerOpen}
        onClose={() => setIsHamburgerOpen(false)}
        currentUser={currentUser}
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab !== 'pos' && tab !== 'items' && tab !== 'counter' && tab !== 'sales') {
            setSalePreselectedCustomer(null);
          }
          handleNavigateTab(tab);
        }}
        onLogout={handleLogout}
        onOpenPrinterModal={() => setIsPrinterModalOpen(true)}
        onOpenSuperAdmin={isSuperAdmin ? handleOpenSuperAdmin : undefined}
      />

      {/* SaaS Multi-Tenant Management Dashboard (lazy-loaded on demand) */}
      {isSuperAdmin && isSuperAdminModalOpen && (
        <ModuleErrorBoundary moduleName="Super Admin Console">
          <Suspense fallback={<ModalLoadingFallback />}>
            <SuperAdminDashboard
              isOpen={isSuperAdminModalOpen}
              currentUser={currentUser}
              onClose={() => setIsSuperAdminModalOpen(false)}
              onOpenSheetSetup={() => setIsSyncModalOpen(true)}
              onOpenReportBuilder={() => {
                setIsSuperAdminModalOpen(false);
                handleNavigateTab('custom_reports');
              }}
            />
          </Suspense>
        </ModuleErrorBoundary>
      )}

      {/* Lazy-loaded Admin and Auxiliary Modals */}
      <ModuleErrorBoundary moduleName="Modal Panel">
        <Suspense fallback={<ModalLoadingFallback />}>
        {/* 4. Google Sheets Sync Modal */}
        {isSyncModalOpen && (
          <GoogleSheetsSyncModal
            isOpen={isSyncModalOpen}
            onClose={() => setIsSyncModalOpen(false)}
            onSyncCompleted={() => setDbVersion((v) => v + 1)}
          />
        )}

        {/* 5. Admin Salesperson Management Modal */}
        {isAdminModalOpen && (
          <SalespersonManagementModal
            isOpen={isAdminModalOpen}
            onClose={() => setIsAdminModalOpen(false)}
            currentUser={currentUser}
          />
        )}

        {/* 6. 52 Granular Permissions Matrix Modal (RBAC) */}
        {isPermissionsModalOpen && (
          <PermissionsMatrixModal
            isOpen={isPermissionsModalOpen}
            onClose={() => setIsPermissionsModalOpen(false)}
          />
        )}

        {/* 8. Stage 2 Persistent Sync Engine Diagnostics & Queue Modal */}
        {isDiagnosticsModalOpen && (
          <SyncDiagnosticsModal
            isOpen={isDiagnosticsModalOpen}
            onClose={() => setIsDiagnosticsModalOpen(false)}
            currentUser={currentUser}
          />
        )}

        {/* 9. Stage 3 Tenant Diagnostics & Health Modal */}
        {isTenantDiagnosticsModalOpen && (
          <TenantDiagnosticsModal
            isOpen={isTenantDiagnosticsModalOpen}
            onClose={() => setIsTenantDiagnosticsModalOpen(false)}
            onShowToast={(msg) => setTenantAlert({ type: 'info', message: msg })}
          />
        )}

        {/* 10. Thermal Receipt Printer Setup Modal */}
        {isPrinterModalOpen && (
          <BluetoothPrinterModal
            isOpen={isPrinterModalOpen}
            onClose={() => setIsPrinterModalOpen(false)}
          />
        )}
      </Suspense>
      </ModuleErrorBoundary>

      {/* 11. PWA Offline Status Banner & Mesh Sync Progress */}
      <OfflineIndicator isSimulatedOffline={isOfflineMode} />
      <SyncProgressIndicator />

      {/* 12. Non-Blocking 3-Hub Failover Banner when an Emergency Replacement Hub is Detected */}
      {unpairedActiveLeader && !isFailoverPairModalOpen && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-3 right-3 sm:left-auto sm:right-4 sm:max-w-md z-40 rounded-2xl bg-slate-900/95 border border-amber-500/50 shadow-2xl p-3.5 text-slate-100 backdrop-blur-md"
        >
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 shrink-0 mt-0.5">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-black tracking-wide text-amber-200">
                New Active Branch Hub Detected — Approve Pairing
              </p>
              <p className="text-[11px] text-slate-300 font-mono truncate mt-0.5">
                {unpairedActiveLeader.hubRole} • {unpairedActiveLeader.hubId} • {unpairedActiveLeader.lanIp}:{unpairedActiveLeader.wsPort}
              </p>
              <div className="flex items-center gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setIsFailoverPairModalOpen(true)}
                  className="text-[11px] font-black px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white transition cursor-pointer"
                >
                  Approve Pairing
                </button>
                <button
                  type="button"
                  onClick={() => meshSyncService.dismissUnpairedActiveLeader()}
                  className="text-[11px] font-bold px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => meshSyncService.dismissUnpairedActiveLeader()}
              className="text-slate-400 hover:text-white p-1 rounded-lg transition cursor-pointer"
              aria-label="Dismiss active hub notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 13. Non-Blocking Cold-Hub Hydration Progress Indicator */}
      {coldHydrationProgress?.active && coldHydrationProgress.isColdHub && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-3 z-30 max-w-xs rounded-xl bg-slate-900/90 border border-indigo-500/40 shadow-lg px-3 py-2 text-[11px] text-slate-200 backdrop-blur-md pointer-events-none"
        >
          <div className="flex items-center gap-2">
            <Wifi className="w-3.5 h-3.5 text-indigo-400 animate-pulse shrink-0" />
            <span className="font-bold truncate">
              {coldHydrationProgress.pausedForCheckout
                ? 'Backup Hub hydration paused during checkout'
                : `Hydrating Backup Hub: ${coldHydrationProgress.currentEntity || 'syncing'} (${coldHydrationProgress.pushedRecords}/${coldHydrationProgress.totalRecords})`}
            </span>
          </div>
        </div>
      )}

      {/* 14. Non-Blocking Admin/Manager Hub v4.2.0 Storage Pressure Banner */}
      <HubStoragePressureBanner
        currentUser={currentUser}
        isSuperAdmin={isSuperAdmin}
        onOpenArchiveManager={() => setIsHubArchiveModalOpen(true)}
        onTriggerCloudSync={() => setIsSyncModalOpen(true)}
      />

      {/* 15. Failover Pairing & Hub Storage Archive Modal triggered from Non-Blocking Banners */}
      {(isFailoverPairModalOpen || isHubArchiveModalOpen) && (
        <ModuleErrorBoundary moduleName="Local Hub Settings" compact>
          <Suspense fallback={<ModalLoadingFallback />}>
            <LocalHubSettingsModal
              isOpen={isFailoverPairModalOpen || isHubArchiveModalOpen}
              onClose={() => {
                setIsFailoverPairModalOpen(false);
                setIsHubArchiveModalOpen(false);
              }}
              initialTab={isHubArchiveModalOpen ? 'archives' : 'connect'}
            />
          </Suspense>
        </ModuleErrorBoundary>
      )}
    </div>
  );
}
