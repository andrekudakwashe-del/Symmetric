import React, { useState, useMemo, useEffect, Suspense, lazy } from 'react';
import {
  Salesperson,
  ExpenseEntry,
  Customer,
  AdminSalesEntry,
  ShiftReconciliation,
  SaleInvoice,
} from '../../types';
import { AppModal } from '../ui/AppModal';
import {
  getSalespeople,
  getCashLogs,
  getCashLogsForStaffAndDate,
  getCustomerChanges,
  getCustomerChangesForStaffAndDate,
  getCreditSales,
  getCreditSalesForStaffAndDate,
  getCashCounts,
  getAdminSales,
  getAdminSaleForStaffAndDate,
  saveAllAdminSalesEntries,
  saveAdminSalesEntry,
  calculateSalespersonCashBalancing,
  getSales,
  getSalesForStaffAndDate,
  getTotalSalesForStaffAndDate,
  getExpenses,
  addExpense,
  getTodayDateString,
  subscribeToDatabase,
  isSupervisorOrAbove,
  getCompanyBranchSettings,
  saveCompanyBranchSettings,
  logForm4AuditUnlock,
  getActiveCurrencies,
  getCashGovernanceConfig,
  getCashTransfers,
  getPendingSupervisorApprovals,
  approveDirectGrv,
  rejectDirectGrv,
  approveExpense,
  rejectExpense,
  getBusinessDayClosureByDate,
  isBusinessDayClosed,
  saveBusinessDayClosure,
  BusinessDayClosure,
  getElectronicSettlementForDate,
  saveElectronicSettlement,
  ElectronicSettlementRecord,
  verifySalespersonPin,
  verifyMobileMoneySale,
  flagFakeMobileMoneySale,
  getMobileMoneySaleKind,
  getDuplicateSameNameStaffGroups,
  deduplicateSameNameStaffProfiles,
  getCurrencyRate,
  getBranches,
  getCurrentBranchId,
  getCurrentCompanyId,
  getActiveBusinessDate,
  getNextZReportNumber,
  reopenBusinessDayClosure,
  addDaysToDateString,
  addAuditLog,
} from '../../db/roomDatabase';
import {
  handoverTillToSafe,
  getCashierRetainedFloat,
  saveCashierRetainedFloat,
  recordElectronicSettlementToCustody,
} from '../../services/cashCustodyService';
import { ManagerPinModal } from '../common/ManagerPinModal';
import { getAllMovements, getShiftId, matchesShift, CashMovement } from '../../db/cashLedger';
import { CustomerSearchModal } from '../common/CustomerSearchModal';
import { downloadCsvFile } from '../../services/googleSheetsSync';
import { isSameDaySafe } from '../../utils/dateUtils';
import {
  Scale,
  DollarSign,
  Calendar,
  Save,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Download,
  Printer,
  Search,
  Eye,
  X,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Coins,
  Receipt,
  User,
  ShieldAlert,
  HelpCircle,
  PlusCircle,
  Sparkles,
  Home,
  ArrowLeft,
  Pencil,
  RotateCcw,
  Check,
  ShoppingBag,
  Calculator,
  Smartphone,
  History,
  Lock,
  KeyRound,
  Database,
  FileCheck,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Building2,
  CheckCheck,
  AlertOctagon,
  LockKeyhole,
  ArrowUpRight,
  ShieldCheck,
  Truck,
  Package,
  FileText,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { FormStepNavigation } from '../common/FormStepNavigation';
import { buildCashierShiftReportData } from '../../services/cashierShiftReportService';
import {
  calculateSupervisorExpectedCash,
  approveInternalConsumption,
  rejectInternalConsumption,
  getInternalConsumptions,
} from '../../services/walletService';

const DatabaseBackupModal = lazy(() =>
  import('../common/DatabaseBackupModal').then((m) => ({
    default: m.DatabaseBackupModal,
  }))
);
const DatabaseRestoreModal = lazy(() =>
  import('../common/DatabaseRestoreModal').then((m) => ({
    default: m.DatabaseRestoreModal,
  }))
);
const CashierShiftReportModal = lazy(() =>
  import('./CashierShiftReportModal').then((m) => ({
    default: m.CashierShiftReportModal,
  }))
);

interface Form4ReconciliationProps {
  currentUser: Salesperson;
  initialDate?: string | null;
  onNavigateToCashCount?: () => void;
  onNavigateToCustomerChange?: () => void;
  onNavigateToHome?: () => void;
}

const EXPENSE_CATEGORIES = [
  'Office & Store Supplies',
  'Fuel & Vehicle Transport',
  'Staff Meals & Refreshment',
  'Shop Utilities & Electricity',
  'Contractor / Technician Labor',
  'Packaging & Delivery',
  'Equipment Maintenance',
  'Bank & Merchant Charges',
  'Miscellaneous Petty Cash',
];

export const Form4Reconciliation: React.FC<Form4ReconciliationProps> = ({
  currentUser,
  initialDate = null,
  onNavigateToCashCount,
  onNavigateToCustomerChange,
  onNavigateToHome,
}) => {
  // Company Owners, Super Admins, Managers, and Admins can access Form 4
  const canAccessForm4 =
    isSupervisorOrAbove(currentUser.role) ||
    Boolean(currentUser.permissions?.canPerformShiftEnd);

  if (!canAccessForm4) {
    return (
      <div className="p-8 text-center bg-slate-900 border border-slate-800 rounded-3xl space-y-4 max-w-lg mx-auto my-8">
        <div className="w-14 h-14 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto text-2xl font-bold">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h3 className="text-xl font-bold text-white">Supervisor or Manager Access Required</h3>
        <p className="text-xs text-slate-400 leading-relaxed">
          Form 4 (End-of-Day Shift Balancing & Reconciliation) is restricted to Managers, Supervisors, and Administrator accounts.
          Cashiers cannot view or access balancing records.
        </p>
      </div>
    );
  }

  // Dedicated Form 4 Audit Password Security Gate
  const branchSettings = getCompanyBranchSettings();
  const configuredPassword = branchSettings.form4AuditPassword?.trim() || '';
  const [isForm4Unlocked, setIsForm4Unlocked] = useState<boolean>(() => !configuredPassword);
  const [form4PasswordInput, setForm4PasswordInput] = useState('');
  const [form4PasswordError, setForm4PasswordError] = useState<string | null>(null);
  const [showManagerPinModal, setShowManagerPinModal] = useState(false);
  const [showPasswordSetupModal, setShowPasswordSetupModal] = useState(false);
  const [newPasswordInput, setNewPasswordInput] = useState(configuredPassword);

  // Active view tab
  const [activeTab, setActiveTab] = useState<'balancing' | 'supervisor_handover' | 'expenses' | 'history'>('balancing');
  const initialBranchForDate =
    currentUser?.branchId && currentUser.branchId !== 'ALL'
      ? currentUser.branchId
      : getCurrentBranchId() || currentUser?.branch_id;
  const [date, setDate] = useState<string>(() => initialDate || getActiveBusinessDate(initialBranchForDate));
  const [searchQuery, setSearchQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'BALANCED' | 'DISCREPANCY' | 'ACTIVE'>('ALL');

  useEffect(() => {
    if (initialDate) {
      setDate(initialDate);
    }
  }, [initialDate]);

  // Handle password unlock
  const handlePasswordUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!configuredPassword) {
      setIsForm4Unlocked(true);
      return;
    }
    if (form4PasswordInput.trim() === configuredPassword) {
      logForm4AuditUnlock(currentUser, date, 'PASSWORD');
      setIsForm4Unlocked(true);
      setForm4PasswordError(null);
    } else {
      setForm4PasswordError('Incorrect Form 4 Audit Password. Please try again.');
    }
  };

  // Local state for optional manual override of sales amounts per salesperson { staffId: overrideAmountString }
  const [salesInputs, setSalesInputs] = useState<Record<string, string>>({});
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [isSavingAll, setIsSavingAll] = useState(false);
  const [saveSuccessBanner, setSaveSuccessBanner] = useState<string | null>(null);
  const [showEodBackupModal, setShowEodBackupModal] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);

  // Selected salesperson for detailed transaction audit drawer/modal
  const [auditStaffId, setAuditStaffId] = useState<string | null>(null);

  // Expense modal state
  const [expenseCategory, setExpenseCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseDesc, setExpenseDesc] = useState('');
  const [expenseVendor, setExpenseVendor] = useState('');
  const [expensePayMethod, setExpensePayMethod] = useState<'Cash' | 'Card' | 'Bank Transfer' | 'EcoCash/Mobile'>('Cash');
  const [expenseRef, setExpenseRef] = useState('');
  const [linkedCustomer, setLinkedCustomer] = useState<Customer | null>(null);
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);

  // DB Data
  const [salespeople, setSalespeople] = useState<Salesperson[]>(() => getSalespeople());
  const [expenses, setExpenses] = useState<ExpenseEntry[]>(() => getExpenses());
  const [salesList, setSalesList] = useState<SaleInvoice[]>(() => getSales());
  const [refreshKey, setRefreshKey] = useState(0);
  const [customRetainedFloats, setCustomRetainedFloats] = useState<Record<string, string>>({});

  const activeBranchId = useMemo(() => {
    return currentUser?.branchId && currentUser.branchId !== 'ALL'
      ? currentUser.branchId
      : getCurrentBranchId() || currentUser?.branch_id || 'BR-MAIN';
  }, [currentUser?.branchId, currentUser?.branch_id, refreshKey]);

  const activeBusinessDate = useMemo(() => {
    return getActiveBusinessDate(activeBranchId);
  }, [activeBranchId, refreshKey]);

  const isOwnerOrAdminRole = useMemo(() => {
    const roleUp = String(currentUser?.role || '').trim().toUpperCase();
    return (
      roleUp === 'OWNER' ||
      roleUp === 'ADMIN' ||
      roleUp === 'SUPER_ADMIN' ||
      currentUser?.email?.toLowerCase() === 'andrekudakwashe@gmail.com'
    );
  }, [currentUser?.role, currentUser?.email]);

  const isManagerOrOwnerRole = useMemo(() => {
    const roleUp = String(currentUser?.role || '').trim().toUpperCase();
    return isOwnerOrAdminRole || roleUp === 'MANAGER';
  }, [isOwnerOrAdminRole, currentUser?.role]);

  // Pre-Close Override & Owner Reopen states
  const [allowPreCloseOverride, setAllowPreCloseOverride] = useState(false);
  const [preCloseOverrideReason, setPreCloseOverrideReason] = useState('');
  const [showReopenModal, setShowReopenModal] = useState(false);
  const [reopenPin, setReopenPin] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState<string | null>(null);

  // Gatekeeper: Supervisor Pending Approvals
  const pendingApprovals = useMemo(() => {
    return getPendingSupervisorApprovals(date, activeBranchId);
  }, [date, activeBranchId, refreshKey]);

  // Closed Business Day Status
  const closedDay = useMemo(() => {
    return getBusinessDayClosureByDate(date, activeBranchId);
  }, [date, activeBranchId, refreshKey]);
  const isDayClosed = !!closedDay && closedDay.status === 'CLOSED';

  // Gatekeeper Drawer
  const [showApprovalsDrawer, setShowApprovalsDrawer] = useState(false);
  const [approvalActionNotice, setApprovalActionNotice] = useState<string | null>(null);

  // Mobile Money Verification State (Supervisor Authorizations Panel)
  const [mobRefInputs, setMobRefInputs] = useState<Record<string, string>>({});
  const [mobAmountInputs, setMobAmountInputs] = useState<Record<string, string>>({});
  const [mobInlineError, setMobInlineError] = useState<Record<string, string>>({});
  const [flaggingSaleId, setFlaggingSaleId] = useState<string | null>(null);
  const [flagReasonInput, setFlagReasonInput] = useState('');
  const [flagPinInput, setFlagPinInput] = useState('');

  // Audited (Verified / Flagged) Mobile Money sales for selected date
  const auditedMobileSales = useMemo(() => {
    return salesList.filter((s) => {
      if (!s || (s as any).isDeleted) return false;
      if (s.status === 'Voided' || s.status === 'Refunded') return false;
      if (!getMobileMoneySaleKind(s)) return false;
      if (!isSameDaySafe(s.date, s.timestamp, date)) return false;
      return s.mobileVerificationStatus === 'VERIFIED' || s.mobileVerificationStatus === 'FLAGGED';
    });
  }, [salesList, date, refreshKey]);

  // Electronic Settlements & Sweep State (Dual Currency: Base USD + Original Mobile Money)
  const [showElectronicModal, setShowElectronicModal] = useState(false);
  const [ecocashBatchInput, setEcocashBatchInput] = useState('');
  const [ecocashSettledAmount, setEcocashSettledAmount] = useState('');
  const [ecocashNativeInput, setEcocashNativeInput] = useState('');
  const [zigBatchInput, setZigBatchInput] = useState('');
  const [zigSettledAmount, setZigSettledAmount] = useState('');
  const [zigNativeInput, setZigNativeInput] = useState('');
  const [targetBankInput, setTargetBankInput] = useState('EcoCash & ZiG Dual Custody Accounts');
  const [isElectronicSettled, setIsElectronicSettled] = useState(false);

  // Live FX rates for EcoCash and ZiG (units per 1 USD)
  const ecocashFxRate = useMemo(() => {
    const r = getCurrencyRate('EcoCash');
    return r > 0 ? r : 1;
  }, [refreshKey, showElectronicModal]);

  const zigFxRate = useMemo(() => {
    const r = getCurrencyRate('ZiG');
    return r > 0 ? r : 1;
  }, [refreshKey, showElectronicModal]);

  // Compute day's actual native EcoCash & ZiG sales totals from POS invoices (fallback to USD * rate)
  const dayNativeElectronicTotals = useMemo(() => {
    let ecoNativeFromSales = 0;
    let zigNativeFromSales = 0;
    salesList.forEach((s) => {
      if (!s || (s as any).isDeleted || s.status === 'Voided' || s.status === 'Refunded') return;
      if (!isSameDaySafe(s.date, s.timestamp, date)) return;
      const kind = getMobileMoneySaleKind(s);
      if (kind === 'EcoCash') {
        const nativeAmt = Number((s as any).amountInCurrency ?? (s as any).tenderedAmount ?? 0);
        const usdAmt = Number(s.totalAmount || 0);
        ecoNativeFromSales += nativeAmt > 0 ? nativeAmt : Math.round(usdAmt * ecocashFxRate * 100) / 100;
      } else if (kind === 'ZiG') {
        const nativeAmt = Number((s as any).amountInCurrency ?? (s as any).tenderedAmount ?? 0);
        const usdAmt = Number(s.totalAmount || 0);
        zigNativeFromSales += nativeAmt > 0 ? nativeAmt : Math.round(usdAmt * zigFxRate * 100) / 100;
      }
    });
    return {
      ecocashNative: Math.round(ecoNativeFromSales * 100) / 100,
      zigNative: Math.round(zigNativeFromSales * 100) / 100,
    };
  }, [salesList, date, ecocashFxRate, zigFxRate]);

  // EOD Wizard State
  const [showEodWizardModal, setShowEodWizardModal] = useState(false);
  const [eodStep, setEodStep] = useState<1 | 2 | 3>(1);
  const [eodSupervisorPin, setEodSupervisorPin] = useState('');
  const [eodManagerPin, setEodManagerPin] = useState('');
  const [eodManagerName, setEodManagerName] = useState('Store Manager');
  const [eodNotes, setEodNotes] = useState('');
  const [isClosingEod, setIsClosingEod] = useState(false);
  const [eodErrorMessage, setEodErrorMessage] = useState<string | null>(null);
  const [completedEodRecord, setCompletedEodRecord] = useState<BusinessDayClosure | null>(null);
  const [eodVerificationMode, setEodVerificationMode] = useState<'SINGLE' | 'DUAL'>(
    () => branchSettings.eodVerificationMode || 'SINGLE'
  );

  // Auto-load electronic settlement record if already saved
  useEffect(() => {
    const existing = getElectronicSettlementForDate(date, activeBranchId);
    if (existing) {
      setEcocashBatchInput(existing.ecocashBatchRef || '');
      setEcocashSettledAmount(existing.ecocashAmountSettled ? String(existing.ecocashAmountSettled) : '');
      setEcocashNativeInput(
        existing.ecocashNativeAmount !== undefined
          ? String(existing.ecocashNativeAmount)
          : existing.ecocashAmountSettled
          ? String(Math.round(existing.ecocashAmountSettled * (existing.ecocashRate || ecocashFxRate) * 100) / 100)
          : ''
      );
      setZigBatchInput(existing.zigBatchRef || '');
      setZigSettledAmount(existing.zigAmountSettled ? String(existing.zigAmountSettled) : '');
      setZigNativeInput(
        existing.zigNativeAmount !== undefined
          ? String(existing.zigNativeAmount)
          : existing.zigAmountSettled
          ? String(Math.round(existing.zigAmountSettled * (existing.zigRate || zigFxRate) * 100) / 100)
          : ''
      );
      setTargetBankInput(existing.targetBankAccountName || 'EcoCash & ZiG Dual Custody Accounts');
      setIsElectronicSettled(existing.ecocashVerified && existing.zigVerified);
    } else {
      setEcocashBatchInput('');
      setEcocashSettledAmount('');
      setEcocashNativeInput('');
      setZigBatchInput('');
      setZigSettledAmount('');
      setZigNativeInput('');
      setTargetBankInput('EcoCash & ZiG Dual Custody Accounts');
      setIsElectronicSettled(false);
    }
  }, [date, activeBranchId, refreshKey]);

  // Subscribe to DB changes and window events
  useEffect(() => {
    const handleUpdate = () => {
      setSalespeople(getSalespeople());
      setExpenses(getExpenses());
      setSalesList(getSales());
      setRefreshKey((k) => k + 1);
    };

    const unsub = subscribeToDatabase(handleUpdate);
    window.addEventListener('saimetric_sales_updated', handleUpdate);
    window.addEventListener('saimetric_cash_updated', handleUpdate);
    window.addEventListener('saimetric_cash_counts_updated', handleUpdate);
    window.addEventListener('saimetric_cash_movements_updated', handleUpdate);
    window.addEventListener('saimetric_customer_changes_updated', handleUpdate);
    window.addEventListener('saimetric_credit_sales_updated', handleUpdate);
    window.addEventListener('saimetric_customer_ledger_updated', handleUpdate);
    window.addEventListener('saimetric_direct_grvs_updated', handleUpdate);
    window.addEventListener('saimetric_expenses_updated', handleUpdate);
    window.addEventListener('saimetric_internal_consumption_updated', handleUpdate);
    window.addEventListener('saimetric_eod_completed', handleUpdate);
    window.addEventListener('saimetric_business_day_updated', handleUpdate);
    window.addEventListener('saimetric_closures_updated', handleUpdate);
    window.addEventListener('mesh-catchup-completed', handleUpdate);

    return () => {
      unsub();
      window.removeEventListener('saimetric_sales_updated', handleUpdate);
      window.removeEventListener('saimetric_cash_updated', handleUpdate);
      window.removeEventListener('saimetric_cash_counts_updated', handleUpdate);
      window.removeEventListener('saimetric_cash_movements_updated', handleUpdate);
      window.removeEventListener('saimetric_customer_changes_updated', handleUpdate);
      window.removeEventListener('saimetric_credit_sales_updated', handleUpdate);
      window.removeEventListener('saimetric_customer_ledger_updated', handleUpdate);
      window.removeEventListener('saimetric_direct_grvs_updated', handleUpdate);
      window.removeEventListener('saimetric_expenses_updated', handleUpdate);
      window.removeEventListener('saimetric_internal_consumption_updated', handleUpdate);
      window.removeEventListener('saimetric_eod_completed', handleUpdate);
      window.removeEventListener('saimetric_business_day_updated', handleUpdate);
      window.removeEventListener('saimetric_closures_updated', handleUpdate);
      window.removeEventListener('mesh-catchup-completed', handleUpdate);
    };
  }, []);

  // Initialize or update sales overrides & retained floats whenever date changes
  useEffect(() => {
    const adminSales = getAdminSales().filter((s) => s.date === date);
    const initialMap: Record<string, string> = {};
    adminSales.forEach((s) => {
      if (s.notes?.includes('Manual Override')) {
        initialMap[s.staffId] = s.salesAmount.toString();
      }
    });
    setSalesInputs(initialMap);

    // Initialize custom retained floats from saved cashbox entries if present
    const initialFloatMap: Record<string, string> = {};
    salespeople.forEach((staff) => {
      const savedFloat = getCashierRetainedFloat(staff.id, date);
      if (savedFloat !== null && savedFloat > 0) {
        initialFloatMap[staff.id] = savedFloat.toString();
      }
    });
    setCustomRetainedFloats(initialFloatMap);

    setEditingStaffId(null);
    setSaveSuccessBanner(null);
  }, [date, salespeople]);

  // Calculate balancing metrics for all active salespeople on selected date
  const effectiveSalespeople = useMemo(() => {
    if (!currentUser?.id) return salespeople;
    const cleanCurId = String(currentUser.id).trim().toLowerCase();
    const exists = salespeople.some((s) => String(s.id || '').trim().toLowerCase() === cleanCurId);
    return exists ? salespeople : [currentUser, ...salespeople];
  }, [salespeople, currentUser]);

  const balancingData = useMemo(() => {
    return effectiveSalespeople.map((staff) => {
      const rawInput = salesInputs[staff.id];
      const parsedSales = rawInput !== undefined && rawInput.trim() !== '' ? parseFloat(rawInput) || 0 : undefined;
      return calculateSalespersonCashBalancing(staff.id, staff.name, date, parsedSales, activeBranchId);
    });
  }, [effectiveSalespeople, date, salesInputs, salesList, activeBranchId, refreshKey]);

  // Filtered salespeople rows
  const filteredRows = useMemo(() => {
    const q = (searchQuery || '').trim().toLowerCase();
    return balancingData.filter((row) => {
      const matchesSearch =
        !q ||
        (row.staffName && row.staffName.toLowerCase().includes(q)) ||
        (row.staffId && row.staffId.toLowerCase().includes(q));

      if (!matchesSearch) return false;

      if (filterStatus === 'BALANCED') return row.status === 'Balanced';
      if (filterStatus === 'DISCREPANCY') return row.status === 'Shortage' || row.status === 'Over';
      if (filterStatus === 'ACTIVE') return row.hasActivity;

      return true;
    });
  }, [balancingData, searchQuery, filterStatus]);

  // Summary aggregated totals across all salespeople
  const summaryTotals = useMemo(() => {
    let totalForm2Net = 0;
    let totalForm3Net = 0;
    let totalSumForm2And3Net = 0;
    let totalSales = 0;
    let totalShouldHave = 0;
    let totalExpectedCash = 0;
    let totalPhysicalCount = 0;
    let hasAnyCount = false;
    let totalVariance = 0;
    let totalCashIn = 0;
    let totalCashOut = 0;

    let totalFloat = 0;
    let totalCashSales = 0;
    let totalCreditPayments = 0;
    let totalChangeIn = 0;
    let totalExpenses = 0;
    let totalDirectProcurements = 0;
    let totalCashLift = 0;
    let totalChangeOut = 0;
    let totalEcocashCashOut = 0;
    let totalZigCashOut = 0;
    let totalPettyCash = 0;

    let totalEcocashSales = 0;
    let totalZigSales = 0;
    let totalCreditExtended = 0;
    let totalCreditCashOut = 0;
    let totalRefunds = 0;

    const canonKeyFor = (c: { currency?: string; code?: string; name?: string }) => {
      const combined = `${c.currency || ''} ${c.code || ''} ${c.name || ''}`.toLowerCase();
      if (combined.includes('eco')) return 'EcoCash';
      if (combined.includes('zig')) return 'ZiG';
      return c.currency || c.code || 'MultiCurr';
    };
    const rawActiveCurrencies = getActiveCurrencies();
    const activeCurrenciesDedup = new Map<string, (typeof rawActiveCurrencies)[number]>();
    rawActiveCurrencies.forEach((c) => {
      const k = canonKeyFor(c);
      if (!activeCurrenciesDedup.has(k)) {
        activeCurrenciesDedup.set(k, { ...c, currency: k });
      }
    });
    const activeCurrenciesList = Array.from(activeCurrenciesDedup.values());

    const currencyWithdrawalTotals: Record<string, number> = {};
    const currencySalesTotals: Record<string, number> = {};
    activeCurrenciesList.forEach((c) => {
      currencyWithdrawalTotals[c.currency] = 0;
      currencySalesTotals[c.currency] = 0;
    });
    let totalMultiCurrencyWithdrawalsAll = 0;
    let totalMultiCurrencySalesAll = 0;

    let countBalanced = 0;
    let countShortage = 0;
    let countOver = 0;
    let countActive = 0;

    // Cross-row invoice deduplication guard: prevents any single invoice ID (e.g. un-ID'd orphan)
    // from ever being counted twice in Form 4 Grand Totals.
    const seenSaleIds = new Set<string>();

    balancingData.forEach((r) => {
      let dupSalesAmount = 0;
      let dupCashAmount = 0;
      let dupEcoAmount = 0;
      let dupZigAmount = 0;
      const seenInRow = new Set<string>();

      (r.staffSales || []).forEach((sale) => {
        const sId = String(sale?.id || '').trim();
        if (!sId || seenInRow.has(sId)) return;
        seenInRow.add(sId);
        if (seenSaleIds.has(sId)) {
          const saleTotal = Number(sale.total) || 0;
          dupSalesAmount += saleTotal;
          const meth = (sale.paymentMethod || '').toLowerCase();
          const curr = (sale.currency || '').toLowerCase();
          if (meth.includes('eco') || curr.includes('eco')) {
            dupEcoAmount += saleTotal;
          } else if (meth.includes('zig') || curr.includes('zig')) {
            dupZigAmount += saleTotal;
          } else if (sale.paymentMethod === 'Cash' || (!sale.paymentMethod && (!sale.currency || sale.currency === 'USD'))) {
            dupCashAmount += Math.max(0, saleTotal - (Number(sale.customerCreditUsed) || 0));
          }
        } else {
          seenSaleIds.add(sId);
        }
      });

      const effectiveRowSales = Math.max(0, (r.sales || 0) - dupSalesAmount);
      const effectiveRowCashSales = Math.max(0, (r.cashSales || 0) - dupCashAmount);
      const effectiveRowCashIn = Math.max(0, (r.cashInTotal || 0) - dupCashAmount);
      const effectiveRowExpectedCash = (r.expectedCash || 0) - dupCashAmount;
      const effectiveRowShouldHave = (r.shouldHave || 0) - dupCashAmount;
      const effectiveRowVariance = (r.variance || 0) + dupCashAmount;
      const effectiveRowEcoSales = Math.max(0, (r.ecocashSales || 0) - dupEcoAmount);
      const effectiveRowZigSales = Math.max(0, (r.zigSales || 0) - dupZigAmount);

      totalForm2Net += r.form2Net;
      totalForm3Net += r.form3Net;
      totalSumForm2And3Net += r.sumForm2And3Net;
      totalSales += effectiveRowSales;
      totalShouldHave += effectiveRowShouldHave;
      totalExpectedCash += effectiveRowExpectedCash;
      if (r.actualCashCount !== null) {
        totalPhysicalCount += r.actualCashCount;
        hasAnyCount = true;
      }
      totalVariance += effectiveRowVariance;
      totalCashIn += effectiveRowCashIn;
      totalCashOut += r.cashOutTotal || 0;

      totalFloat += r.float || 0;
      totalCashSales += effectiveRowCashSales;
      totalCreditPayments += r.creditPayments || 0;
      totalChangeIn += (r.changeReceived ?? r.changeIn) || 0;
      totalExpenses += r.expenses || 0;
      totalDirectProcurements += r.directProcurements || 0;
      totalCashLift += r.cashLift || 0;
      totalChangeOut += (r.changePaid ?? r.customerChange) || 0;
      totalEcocashCashOut += r.ecocashWithdrawal || 0;
      totalZigCashOut += r.zigWithdrawal || 0;
      totalPettyCash += r.deductions || 0;
      totalRefunds += r.refunds || 0;

      totalEcocashSales += effectiveRowEcoSales;
      totalZigSales += effectiveRowZigSales;
      totalCreditExtended += r.creditExtended || 0;
      totalCreditCashOut += r.creditCashOut || 0;

      activeCurrenciesList.forEach((c) => {
        const wVal =
          (r.currencyWithdrawals && (r.currencyWithdrawals[c.currency] ?? r.currencyWithdrawals[c.code])) ??
          (c.currency === 'EcoCash' ? r.ecocashWithdrawal : c.currency === 'ZiG' ? r.zigWithdrawal : 0) ??
          0;
        const sVal =
          (r.currencySales && (r.currencySales[c.currency] ?? r.currencySales[c.code])) ??
          (c.currency === 'EcoCash' ? r.ecocashSales : c.currency === 'ZiG' ? r.zigSales : 0) ??
          0;
        currencyWithdrawalTotals[c.currency] = (currencyWithdrawalTotals[c.currency] || 0) + wVal;
        currencySalesTotals[c.currency] = (currencySalesTotals[c.currency] || 0) + sVal;
        totalMultiCurrencyWithdrawalsAll += wVal;
        totalMultiCurrencySalesAll += sVal;
      });

      if (r.hasActivity) countActive++;
      if (r.status === 'Balanced') countBalanced++;
      if (r.status === 'Shortage') countShortage++;
      if (r.status === 'Over') countOver++;
    });

    const netDrawerImpact = Math.round((totalCashIn - totalCashOut) * 100) / 100;
    const totalNonCash = Math.round((totalMultiCurrencySalesAll + totalCreditExtended) * 100) / 100;

    return {
      totalForm2Net,
      totalForm3Net,
      totalSumForm2And3Net,
      totalSales,
      totalShouldHave,
      totalExpectedCash: Math.round(totalExpectedCash * 100) / 100,
      totalPhysicalCount: hasAnyCount ? Math.round(totalPhysicalCount * 100) / 100 : null,
      totalVariance: Math.round(totalVariance * 100) / 100,
      totalCashIn: Math.round(totalCashIn * 100) / 100,
      totalCashOut: Math.round(totalCashOut * 100) / 100,
      netDrawerImpact,
      totalFloat: Math.round(totalFloat * 100) / 100,
      totalCashSales: Math.round(totalCashSales * 100) / 100,
      totalCreditPayments: Math.round(totalCreditPayments * 100) / 100,
      totalChangeIn: Math.round(totalChangeIn * 100) / 100,
      totalExpenses: Math.round(totalExpenses * 100) / 100,
      totalDirectProcurements: Math.round(totalDirectProcurements * 100) / 100,
      totalCashLift: Math.round(totalCashLift * 100) / 100,
      totalChangeOut: Math.round(totalChangeOut * 100) / 100,
      totalEcocashCashOut: Math.round(totalEcocashCashOut * 100) / 100,
      totalZigCashOut: Math.round(totalZigCashOut * 100) / 100,
      totalPettyCash: Math.round(totalPettyCash * 100) / 100,
      totalEcocashSales: Math.round(totalEcocashSales * 100) / 100,
      totalZigSales: Math.round(totalZigSales * 100) / 100,
      totalCreditExtended: Math.round(totalCreditExtended * 100) / 100,
      totalCreditCashOut: Math.round(totalCreditCashOut * 100) / 100,
      totalRefunds: Math.round(totalRefunds * 100) / 100,
      activeCurrencies: activeCurrenciesList,
      currencyWithdrawalTotals,
      currencySalesTotals,
      totalMultiCurrencyWithdrawalsAll: Math.round(totalMultiCurrencyWithdrawalsAll * 100) / 100,
      totalMultiCurrencySalesAll: Math.round(totalMultiCurrencySalesAll * 100) / 100,
      totalNonCash,
      countBalanced,
      countShortage,
      countOver,
      countActive,
      totalStaffCount: balancingData.length,
    };
  }, [balancingData]);

  // Compute total surplus available across all tills (taking into account any today's completed surrenders & dynamic retained floats)
  const totalAvailableSurplus = useMemo(() => {
    const govConfig = getCashGovernanceConfig();
    const allTransfers = getCashTransfers(currentUser?.branchId);
    return balancingData.reduce((sum, row) => {
      const cashierSurrenders = allTransfers.filter(
        (t) =>
          t.type === 'TILL_COLLECTION' &&
          t.status === 'COMPLETED' &&
          isSameDaySafe(undefined, t.created_at, date) &&
          (t.recipient_name?.toLowerCase() === row.staffName.toLowerCase() ||
            t.notes?.toLowerCase().includes(row.staffName.toLowerCase()) ||
            t.from_account_id?.includes(row.staffId))
      );
      const alreadySurrendered = cashierSurrenders.reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const customVal = customRetainedFloats[row.staffId];
      const retained = customVal !== undefined && customVal.trim() !== ''
        ? (parseFloat(customVal) >= 0 ? parseFloat(customVal) : 0)
        : (row.float > 0 ? row.float : (govConfig.defaultTillFloat || 20.0));
      const counted =
        row.actualCashCount !== null && row.actualCashCount !== undefined
          ? row.actualCashCount
          : (row.physicalCashCount || row.expectedCash || 0);
      const net = Math.max(0, Math.round((counted - alreadySurrendered - retained) * 100) / 100);
      return sum + net;
    }, 0);
  }, [balancingData, date, refreshKey, currentUser?.branchId, customRetainedFloats]);

  // EOD Pre-Close Readiness Gates
  const preCloseReadiness = useMemo(() => {
    const uncountedActiveCashiers = balancingData.filter((row) => {
      const hasActivity =
        (Number(row.sales) || 0) > 0 ||
        (Number(row.cashSales) || 0) > 0 ||
        (Number(row.cashIn) || 0) > 0 ||
        (Number(row.cashOut) || 0) > 0 ||
        (Number(row.float) || 0) > 0;
      return hasActivity && (row.actualCashCount === null || row.actualCashCount === undefined);
    });
    const unverifiedMobileCount = pendingApprovals.mobileMoney.length;
    const pendingCount = pendingApprovals.totalCount;
    const unsweptSurplus = totalAvailableSurplus > 0.01 ? totalAvailableSurplus : 0;
    const hasHardBlockers = pendingCount > 0;
    const hasSoftWarnings = uncountedActiveCashiers.length > 0 || unsweptSurplus > 0;
    const hasAnyGateFailure = hasHardBlockers || hasSoftWarnings;
    return {
      pendingCount,
      uncountedActiveCashiers,
      unverifiedMobileCount,
      unsweptSurplus,
      hasHardBlockers,
      hasSoftWarnings,
      hasAnyGateFailure,
    };
  }, [balancingData, pendingApprovals, totalAvailableSurplus]);

  const canProceedWithOverride =
    isManagerOrOwnerRole &&
    allowPreCloseOverride &&
    preCloseOverrideReason.trim().length >= 5;

  const canProceedEodStep1 =
    !preCloseReadiness.hasAnyGateFailure || canProceedWithOverride;

  const handleConfirmReopenDay = () => {
    setReopenError(null);
    const res = reopenBusinessDayClosure(
      date,
      currentUser,
      reopenPin,
      reopenReason,
      activeBranchId
    );
    if (!res.success) {
      setReopenError(res.message);
      return;
    }
    setShowReopenModal(false);
    setReopenPin('');
    setReopenReason('');
    setCompletedEodRecord(null);
    setSaveSuccessBanner(`Business day ${date} reopened by ${currentUser.name}. Audit log recorded.`);
    setRefreshKey((k) => k + 1);
  };

  // Handle individual sales amount change in table
  const handleSalesInputChange = (staffId: string, value: string) => {
    setSalesInputs((prev) => ({
      ...prev,
      [staffId]: value,
    }));
  };

  const handleStartEditing = (staffId: string, currentSales: number) => {
    setEditingStaffId(staffId);
    if (salesInputs[staffId] === undefined) {
      setSalesInputs((prev) => ({
        ...prev,
        [staffId]: currentSales.toString(),
      }));
    }
  };

  const handleSaveSingleOverride = (staffId: string) => {
    const staff = salespeople.find((s) => s.id === staffId);
    if (!staff) return;
    const val = salesInputs[staffId];
    const num = val !== undefined && val.trim() !== '' ? parseFloat(val) || 0 : 0;
    saveAdminSalesEntry(date, staff.id, staff.name, num, 'Manual Override');
    setEditingStaffId(null);
    setSaveSuccessBanner(`Updated sales figure override for ${staff.name} ($${num.toFixed(2)}).`);
  };

  const handleResetSingleOverride = (staffId: string) => {
    const staff = salespeople.find((s) => s.id === staffId);
    setSalesInputs((prev) => {
      const next = { ...prev };
      delete next[staffId];
      return next;
    });
    setEditingStaffId(null);
    if (staff) {
      saveAdminSalesEntry(date, staff.id, staff.name, 0, '');
      setSaveSuccessBanner(`Reverted ${staff.name} to recorded system sales.`);
    }
  };

  // Save all entered sales amounts for this date
  const handleSaveAllSales = () => {
    setIsSavingAll(true);
    try {
      const entriesToSave = salespeople.map((staff) => {
        const val = salesInputs[staff.id];
        const num = val !== undefined && val.trim() !== '' ? parseFloat(val) || 0 : 0;
        return {
          staffId: staff.id,
          staffName: staff.name,
          salesAmount: num,
          notes: 'Manual Override',
        };
      });

      saveAllAdminSalesEntries(date, entriesToSave);

      confetti({
        particleCount: 50,
        spread: 70,
        origin: { y: 0.6 },
        colors: ['#6A4DFF', '#FF8A00', '#10B981'],
      });

      setSaveSuccessBanner(`Sales balancing records for ${date} have been saved successfully!`);
    } catch (err) {
      console.error('Failed to save sales balancing figures:', err);
      alert('Error saving sales figures.');
    } finally {
      setIsSavingAll(false);
    }
  };

  // Turn over counted cashier till cash to Branch Safe or Accounts Clerk Account (EOD Custody Transfer)
  const handleExecuteHandover = (
    staffId: string,
    staffName: string,
    counted: number,
    retained = 20.0,
    destinationTarget: 'SAFE' | 'CLERK' = 'SAFE'
  ) => {
    try {
      const net = Math.max(0, Math.round((counted - retained) * 100) / 100);
      if (net <= 0 && retained <= 0) {
        alert(`Counted cash ($${counted.toFixed(2)}) and retained float ($${retained.toFixed(2)}) are both $0.00. Nothing to transfer or carry over.`);
        return;
      }
      const targetLabel = destinationTarget === 'CLERK' ? 'Accounts Clerk Float (Petty Cash Desk)' : 'Branch Safe Vault';
      const res = handoverTillToSafe({
        cashierId: staffId,
        cashierName: staffName,
        totalCountedCash: counted,
        retainedFloat: retained,
        businessDate: date,
        supervisor: currentUser,
        destinationTarget,
        notes: `Form 4 EOD reconciliation on ${date} (to ${targetLabel})`,
      });
      if (res.success) {
        setSaveSuccessBanner(res.message);
        setRefreshKey((k) => k + 1);
        confetti({
          particleCount: 50,
          spread: 70,
          origin: { y: 0.6 },
        });
      } else {
        alert(res.message);
      }
    } catch (err: any) {
      alert(err?.message || 'Failed to handover cash.');
    }
  };

  // Batch sweep all tills above retained float directly into Branch Safe or Accounts Clerk Account
  const handleSweepAllTills = (destinationTarget: 'SAFE' | 'CLERK' = 'SAFE') => {
    const govConfig = getCashGovernanceConfig();
    const targetLabel = destinationTarget === 'CLERK' ? 'Accounts Clerk Float (Petty Cash Desk)' : 'Branch Safe Vault';
    const allTransfers = getCashTransfers(currentUser?.branchId);
    let sweptCount = 0;
    let totalSwept = 0;

    balancingData.forEach((row) => {
      const cashierSurrenders = allTransfers.filter(
        (t) =>
          t.type === 'TILL_COLLECTION' &&
          t.status === 'COMPLETED' &&
          isSameDaySafe(undefined, t.created_at, date) &&
          (t.recipient_name?.toLowerCase() === row.staffName.toLowerCase() ||
            t.notes?.toLowerCase().includes(row.staffName.toLowerCase()) ||
            t.from_account_id?.includes(row.staffId))
      );
      const alreadySurrendered = cashierSurrenders.reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const customVal = customRetainedFloats[row.staffId];
      const retained = customVal !== undefined && customVal.trim() !== ''
        ? (parseFloat(customVal) >= 0 ? parseFloat(customVal) : 0)
        : (row.float > 0 ? row.float : (govConfig.defaultTillFloat || 20.0));
      const counted =
        row.actualCashCount !== null && row.actualCashCount !== undefined
          ? row.actualCashCount
          : (row.physicalCashCount || row.expectedCash || 0);
      const net = Math.max(0, Math.round((counted - alreadySurrendered - retained) * 100) / 100);
      if (net > 0 || (counted > 0 && retained > 0 && alreadySurrendered === 0)) {
        const res = handoverTillToSafe({
          cashierId: row.staffId,
          cashierName: row.staffName,
          totalCountedCash: net > 0 ? net + retained : counted,
          retainedFloat: Math.min(retained, counted),
          businessDate: date,
          supervisor: currentUser,
          destinationTarget,
          notes: `Batch EOD Sweep on ${date} to ${targetLabel}`,
        });
        if (res.success) {
          sweptCount++;
          totalSwept += net;
        }
      }
    });

    if (sweptCount > 0) {
      setRefreshKey((k) => k + 1);
      confetti({
        particleCount: 70,
        spread: 80,
        origin: { y: 0.6 },
      });
      setSaveSuccessBanner(`Successfully swept $${totalSwept.toFixed(2)} from ${sweptCount} closed tills into the ${targetLabel}! Balance updated.`);
    } else {
      alert(`No tills currently have surplus cash remaining above retained float to sweep into ${targetLabel}.`);
    }
  };

  // Backward compatible alias
  const handleSweepAllTillsToSafe = () => handleSweepAllTills('SAFE');

  // Gatekeeper: Approve Direct GRV
  const handleApprovePendingGrv = (grvId: string, grvNumber: string) => {
    try {
      const res = approveDirectGrv(grvId, currentUser.id, currentUser.name);
      if (res.success) {
        setApprovalActionNotice(`Direct GRV ${grvNumber} approved! Stock updated and cashier payout confirmed.`);
        setRefreshKey((k) => k + 1);
      } else {
        alert(res.message);
      }
    } catch (e: any) {
      alert(e?.message || 'Failed to approve Direct GRV');
    }
  };

  const handleRejectPendingGrv = (grvId: string, grvNumber: string) => {
    const reason = window.prompt(`Reason for rejecting Direct Delivery Voucher ${grvNumber}? This will return the payout cash back to the cashier's till:`);
    if (reason !== null && reason.trim()) {
      const res = rejectDirectGrv(grvId, currentUser.id, currentUser.name, reason.trim());
      if (res.success) {
        setApprovalActionNotice(`Direct GRV ${grvNumber} rejected and refunded into cashier's drawer.`);
        setRefreshKey((k) => k + 1);
      } else {
        alert(res.message);
      }
    }
  };

  // Gatekeeper: Approve / Reject Expense
  const handleApprovePendingExpense = (expId: string, desc: string) => {
    try {
      const success = approveExpense(expId, currentUser);
      if (success) {
        setApprovalActionNotice(`Expense "${desc}" approved successfully.`);
        setRefreshKey((k) => k + 1);
      } else {
        alert('Failed to approve expense.');
      }
    } catch (e: any) {
      alert(e?.message || 'Failed to approve expense');
    }
  };

  const handleRejectPendingExpense = (expId: string, desc: string) => {
    const reason = window.prompt(`Reason for rejecting expense "${desc}"?`);
    if (reason !== null && reason.trim()) {
      const success = rejectExpense(expId, currentUser, reason.trim());
      if (success) {
        setApprovalActionNotice(`Expense "${desc}" rejected: ${reason.trim()}`);
        setRefreshKey((k) => k + 1);
      } else {
        alert('Failed to reject expense.');
      }
    }
  };

  // Gatekeeper: Approve / Reject Shop Use / Staff Food
  const handleApprovePendingShopUse = (useId: string) => {
    try {
      const pin = window.prompt('Enter Supervisor PIN to authorize Shop Use / Staff Food:');
      if (!pin) return;
      const res = approveInternalConsumption(useId, currentUser, pin);
      if (res.success) {
        setApprovalActionNotice(res.message);
        setRefreshKey((k) => k + 1);
      } else {
        alert(res.message);
      }
    } catch (e: any) {
      alert(e?.message || 'Failed to approve shop use');
    }
  };

  const handleRejectPendingShopUse = (useId: string) => {
    const reason = window.prompt('Reason for rejecting shop use / internal consumption request:');
    if (reason !== null && reason.trim()) {
      const res = rejectInternalConsumption(useId, currentUser, reason.trim());
      if (res.success) {
        setApprovalActionNotice(`Shop use #${useId} rejected.`);
        setRefreshKey((k) => k + 1);
      } else {
        alert(res.message);
      }
    }
  };

  // Gatekeeper: Confirm Received Mobile Money (EcoCash / ZiG)
  const handleVerifyMobileMoneySale = (sale: SaleInvoice, defaultExpectedInCur: number) => {
    const refVal = (mobRefInputs[sale.id] ?? sale.proofOfPaymentRef ?? sale.paymentReference ?? '').trim();
    if (!refVal) {
      setMobInlineError((prev) => ({
        ...prev,
        [sale.id]: 'Please enter the EcoCash/ZiG Confirmation Reference # before confirming.',
      }));
      return;
    }

    const rawAmtStr = mobAmountInputs[sale.id];
    const parsedAmt =
      rawAmtStr !== undefined && rawAmtStr.trim() !== '' ? parseFloat(rawAmtStr) : defaultExpectedInCur;
    if (isNaN(parsedAmt) || parsedAmt < 0) {
      setMobInlineError((prev) => ({
        ...prev,
        [sale.id]: 'Enter a valid received amount.',
      }));
      return;
    }

    const res = verifyMobileMoneySale({
      saleId: sale.id,
      supervisor: currentUser,
      referenceCode: refVal,
      verifiedAmountInCurrency: parsedAmt,
      chargeShortfallToCashier: true,
    });

    if (res.success) {
      setMobInlineError((prev) => {
        const next = { ...prev };
        delete next[sale.id];
        return next;
      });
      setApprovalActionNotice(res.message);
      setSalesList(getSales());
      setRefreshKey((k) => k + 1);
    } else {
      setMobInlineError((prev) => ({ ...prev, [sale.id]: res.message }));
    }
  };

  // Gatekeeper: Flag Fake / Unreceived Mobile Money -> Keep Sale & Charge Cashier Shortage
  const handleConfirmFlagFakeMobileMoney = (sale: SaleInvoice) => {
    const reason = flagReasonInput.trim();
    if (!reason) {
      setMobInlineError((prev) => ({
        ...prev,
        [sale.id]: 'Please enter a reason (e.g. No EcoCash SMS / Fake slip).',
      }));
      return;
    }

    const pin = flagPinInput.trim();
    if (!pin) {
      setMobInlineError((prev) => ({
        ...prev,
        [sale.id]: 'Enter your Supervisor PIN to authorize charging cashier shortage.',
      }));
      return;
    }

    const allStaff = getSalespeople();
    const matchedSup = allStaff.find(
      (s) =>
        isSupervisorOrAbove(s.role) &&
        verifySalespersonPin(s, pin)
    );
    const pinValid =
      Boolean(matchedSup) ||
      verifySalespersonPin(currentUser, pin) ||
      (pin === '0000' && isSupervisorOrAbove(currentUser?.role));

    if (!pinValid) {
      setMobInlineError((prev) => ({
        ...prev,
        [sale.id]: 'Invalid Supervisor PIN.',
      }));
      return;
    }

    const res = flagFakeMobileMoneySale({
      saleId: sale.id,
      supervisor: matchedSup || currentUser,
      reason,
    });

    if (res.success) {
      setFlaggingSaleId(null);
      setFlagReasonInput('');
      setFlagPinInput('');
      setMobInlineError((prev) => {
        const next = { ...prev };
        delete next[sale.id];
        return next;
      });
      setApprovalActionNotice(res.message);
      setSalesList(getSales());
      setRefreshKey((k) => k + 1);
    } else {
      setMobInlineError((prev) => ({ ...prev, [sale.id]: res.message }));
    }
  };

  // Confirm Electronic Settlement (EcoCash & ZiG Swipe) -> feeds Dual Custody directly (USD + Native)
  const handleSaveElectronicSettlement = () => {
    try {
      const branchId = currentUser?.branchId || 'BR-MAIN';
      const branchObj = getBranches().find((b) => b.id === branchId || b.branchCode === branchId);
      const ecoUsd =
        ecocashSettledAmount.trim() !== ''
          ? Math.max(0, parseFloat(ecocashSettledAmount) || 0)
          : summaryTotals.totalEcocashSales;
      const defaultEcoNative =
        dayNativeElectronicTotals.ecocashNative > 0 && ecocashSettledAmount.trim() === ''
          ? dayNativeElectronicTotals.ecocashNative
          : Math.round(ecoUsd * ecocashFxRate * 100) / 100;
      const ecoNative =
        ecocashNativeInput.trim() !== ''
          ? Math.max(0, parseFloat(ecocashNativeInput) || 0)
          : defaultEcoNative;

      const zigUsd =
        zigSettledAmount.trim() !== ''
          ? Math.max(0, parseFloat(zigSettledAmount) || 0)
          : summaryTotals.totalZigSales;
      const defaultZigNative =
        dayNativeElectronicTotals.zigNative > 0 && zigSettledAmount.trim() === ''
          ? dayNativeElectronicTotals.zigNative
          : Math.round(zigUsd * zigFxRate * 100) / 100;
      const zigNative =
        zigNativeInput.trim() !== ''
          ? Math.max(0, parseFloat(zigNativeInput) || 0)
          : defaultZigNative;

      saveElectronicSettlement({
        id: `ESET-${date}-${branchId}`,
        date,
        branchId,
        ecocashBatchRef: ecocashBatchInput.trim(),
        ecocashAmountSettled: ecoUsd,
        ecocashSystemTotal: summaryTotals.totalEcocashSales,
        ecocashNativeAmount: ecoNative,
        ecocashRate: ecocashFxRate,
        ecocashVerified: true,
        zigBatchRef: zigBatchInput.trim(),
        zigAmountSettled: zigUsd,
        zigSystemTotal: summaryTotals.totalZigSales,
        zigNativeAmount: zigNative,
        zigRate: zigFxRate,
        zigVerified: true,
        targetBankAccountId: targetBankInput,
        targetBankAccountName: targetBankInput,
        sweptToBank: true,
        verifiedByStaffId: currentUser.id,
        verifiedByStaffName: currentUser.name,
        verifiedAt: new Date().toISOString(),
      });

      // Feed directly into Dual Custody EcoCash Merchant Account & ZiG Bank / Swipe Account (idempotent delta-safe)
      recordElectronicSettlementToCustody({
        date,
        branchId,
        branchName: branchObj?.name || branchId,
        ecocashUsd: ecoUsd,
        ecocashNative: ecoNative,
        ecocashRate: ecocashFxRate,
        ecocashBatchRef: ecocashBatchInput.trim() || undefined,
        zigUsd,
        zigNative,
        zigRate: zigFxRate,
        zigBatchRef: zigBatchInput.trim() || undefined,
        verifiedBy: currentUser,
      });

      setIsElectronicSettled(true);
      setShowElectronicModal(false);
      setSaveSuccessBanner(
        `Electronic settlement confirmed & synced to Dual Custody! EcoCash: $${ecoUsd.toFixed(2)} (${ecoNative.toLocaleString('en-US', { maximumFractionDigits: 2 })} EcoCash) · ZiG: $${zigUsd.toFixed(2)} (${zigNative.toLocaleString('en-US', { maximumFractionDigits: 2 })} ZiG).`
      );
      setRefreshKey((k) => k + 1);
    } catch (e: any) {
      alert(e?.message || 'Failed to save electronic settlement');
    }
  };

  // Finalize End of Day (Z-Report)
  const handleExecuteEodClosure = async () => {
    setIsClosingEod(true);
    setEodErrorMessage(null);

    try {
      // 1. PIN Verification (Single vs Dual Mode)
      const currentBranchSettings = getCompanyBranchSettings();
      const isDualMode = (currentBranchSettings.eodVerificationMode || eodVerificationMode) === 'DUAL';

      let managerName = currentUser.name;
      let managerId = currentUser.id;

      if (isDualMode) {
        const trimmedManagerPin = eodManagerPin.trim();
        if (!trimmedManagerPin) {
          setEodErrorMessage('Manager / Owner PIN is required for Dual-Custody EOD closure.');
          setIsClosingEod(false);
          return;
        }
        const allStaff = getSalespeople();
        const managerAuth = allStaff.find(
          (s) =>
            ['OWNER', 'ADMIN', 'SUPER_ADMIN', 'MANAGER', 'SUPERVISOR'].includes(String(s.role || '').toUpperCase()) &&
            verifySalespersonPin(s, trimmedManagerPin)
        );
        const currentUserAuthorized =
          ['OWNER', 'ADMIN', 'SUPER_ADMIN', 'MANAGER', 'SUPERVISOR'].includes(String(currentUser.role || '').toUpperCase()) &&
          verifySalespersonPin(currentUser, trimmedManagerPin);

        if (!managerAuth && !currentUserAuthorized) {
          setEodErrorMessage('Invalid Manager/Owner PIN. Dual-custody closure requires a verified Manager or Owner PIN.');
          setIsClosingEod(false);
          return;
        }

        managerName = managerAuth?.name || (currentUserAuthorized ? currentUser.name : eodManagerName || 'Store Manager');
        managerId = managerAuth?.id || currentUser.id;
      } else {
        // Single verification (Default): Require verified PIN of the authorizing supervisor/manager/owner
        const trimmedStaffPin = eodSupervisorPin.trim();
        if (!trimmedStaffPin) {
          setEodErrorMessage('Please enter your Staff Authorization PIN to finalize End of Day.');
          setIsClosingEod(false);
          return;
        }
        const pinMatches = verifySalespersonPin(currentUser, trimmedStaffPin);
        if (!pinMatches) {
          setEodErrorMessage('Invalid Staff PIN. Please enter your actual staff authorization PIN.');
          setIsClosingEod(false);
          return;
        }
        managerName = currentUser.name;
        managerId = currentUser.id;
      }

      // 2. Compile Store Master Z-Report using canonical Branch & Company IDs
      const branchId = activeBranchId || getCurrentBranchId() || currentUser?.branchId || currentUser?.branch_id || 'BR-MAIN';
      const companyId = getCurrentCompanyId() || currentUser?.companyId || currentUser?.company_id || 'COMP-001';
      const activeBranchObj = getBranches().find((b) => b.branchId === branchId);
      const branchName = activeBranchObj?.name || currentUser?.branchName || 'Main Store';
      const closureId = `EOD-${date.replace(/-/g, '')}-${branchId}`;
      const zReportNumber = getNextZReportNumber(branchId);
      const nextBusinessDate = addDaysToDateString(date, 1);

      const approvedShopUseTotal = getInternalConsumptions()
        .filter((ic) => {
          if (ic.status !== 'APPROVED') return false;
          if (!isSameDaySafe(ic.date, ic.requestedAt, date)) return false;
          const icBranch = (ic as any).branchId || (ic as any).branch_id;
          if (icBranch && branchId && branchId !== 'ALL' && icBranch !== branchId) return false;
          return true;
        })
        .reduce((sum, ic) => sum + (Number(ic.totalCost) || 0), 0);

      const zReport = {
        grossSales: summaryTotals.totalSales,
        cashSales: summaryTotals.totalCashSales,
        ecocashSales: summaryTotals.totalEcocashSales,
        zigSales: summaryTotals.totalZigSales,
        creditExtended: summaryTotals.totalCreditExtended,
        cashInTotal: summaryTotals.totalCashIn,
        cashOutTotal: summaryTotals.totalCashOut,
        expectedCash: summaryTotals.totalExpectedCash,
        actualCashCounted: summaryTotals.totalPhysicalCount ?? 0,
        variance: summaryTotals.totalVariance,
        totalDirectProcurements: summaryTotals.totalDirectProcurements,
        totalExpenses: summaryTotals.totalExpenses,
        totalShopUse: Math.round(approvedShopUseTotal * 100) / 100,
        totalSurplusSweptToSafe: totalAvailableSurplus > 0 ? totalAvailableSurplus : 0,
        totalElectronicTransferredToBank: (parseFloat(ecocashSettledAmount) || 0) + (parseFloat(zigSettledAmount) || 0),
        totalCashLifts: summaryTotals.totalCashLift,
      };

      const backupFileName = `EOD_BACKUP_${branchId}_${date}_${Date.now().toString().slice(-4)}.json`;

      // 3. Automatically generate database backup payload and download to device
      try {
        const { databaseBackupService } = await import('../../services/databaseBackupService');
        const payload = await databaseBackupService.generateDatabasePayload('EOD_HANDOVER');
        const contentStr = JSON.stringify(payload, null, 2);
        databaseBackupService.downloadBackupFileToDevice(backupFileName, contentStr);
      } catch (backupErr) {
        console.warn('[EOD] Automatic backup file generation notice:', backupErr);
      }

      // 4. Save Electronic Settlement Record & feed Dual Custody idempotently
      const finalEcoUsd =
        ecocashSettledAmount.trim() !== ''
          ? Math.max(0, parseFloat(ecocashSettledAmount) || 0)
          : summaryTotals.totalEcocashSales;
      const finalEcoNative =
        ecocashNativeInput.trim() !== ''
          ? Math.max(0, parseFloat(ecocashNativeInput) || 0)
          : dayNativeElectronicTotals.ecocashNative > 0 && ecocashSettledAmount.trim() === ''
          ? dayNativeElectronicTotals.ecocashNative
          : Math.round(finalEcoUsd * ecocashFxRate * 100) / 100;
      const finalZigUsd =
        zigSettledAmount.trim() !== ''
          ? Math.max(0, parseFloat(zigSettledAmount) || 0)
          : summaryTotals.totalZigSales;
      const finalZigNative =
        zigNativeInput.trim() !== ''
          ? Math.max(0, parseFloat(zigNativeInput) || 0)
          : dayNativeElectronicTotals.zigNative > 0 && zigSettledAmount.trim() === ''
          ? dayNativeElectronicTotals.zigNative
          : Math.round(finalZigUsd * zigFxRate * 100) / 100;

      if (ecocashBatchInput || zigBatchInput || isElectronicSettled || finalEcoUsd > 0 || finalZigUsd > 0) {
        saveElectronicSettlement({
          id: `ESET-${date}-${branchId}`,
          date,
          branchId,
          ecocashBatchRef: ecocashBatchInput,
          ecocashAmountSettled: finalEcoUsd,
          ecocashSystemTotal: summaryTotals.totalEcocashSales,
          ecocashNativeAmount: finalEcoNative,
          ecocashRate: ecocashFxRate,
          ecocashVerified: true,
          zigBatchRef: zigBatchInput,
          zigAmountSettled: finalZigUsd,
          zigSystemTotal: summaryTotals.totalZigSales,
          zigNativeAmount: finalZigNative,
          zigRate: zigFxRate,
          zigVerified: true,
          targetBankAccountId: targetBankInput,
          targetBankAccountName: targetBankInput,
          sweptToBank: true,
          verifiedByStaffId: currentUser.id,
          verifiedByStaffName: currentUser.name,
          verifiedAt: new Date().toISOString(),
        });
        recordElectronicSettlementToCustody({
          date,
          branchId,
          branchName,
          ecocashUsd: finalEcoUsd,
          ecocashNative: finalEcoNative,
          ecocashRate: ecocashFxRate,
          ecocashBatchRef: ecocashBatchInput.trim() || undefined,
          zigUsd: finalZigUsd,
          zigNative: finalZigNative,
          zigRate: zigFxRate,
          zigBatchRef: zigBatchInput.trim() || undefined,
          verifiedBy: currentUser,
        });
      }

      // 5. Save Business Day Closure (with Option A auto-rollover to nextBusinessDate)
      const overrideReasonClean = allowPreCloseOverride ? preCloseOverrideReason.trim() : '';
      const closureRecord: BusinessDayClosure = {
        id: closureId,
        date,
        zReportNumber,
        nextBusinessDate,
        branchId,
        branch_id: branchId,
        branchName,
        companyId,
        company_id: companyId,
        closedAt: new Date().toISOString(),
        closedBySupervisorId: currentUser.id,
        closedBySupervisorName: currentUser.name,
        closedByManagerId: managerId,
        closedByManagerName: managerName,
        status: 'CLOSED',
        preCloseOverrideReason: overrideReasonClean || undefined,
        preCloseOverrideBy: overrideReasonClean ? currentUser.name : undefined,
        zReport,
        electronicSettlements: {
          ecocashBatchRef: ecocashBatchInput,
          ecocashAmountSettled: parseFloat(ecocashSettledAmount) || summaryTotals.totalEcocashSales,
          ecocashSystemTotal: summaryTotals.totalEcocashSales,
          zigBatchRef: zigBatchInput,
          zigAmountSettled: parseFloat(zigSettledAmount) || summaryTotals.totalZigSales,
          zigSystemTotal: summaryTotals.totalZigSales,
          sweptToBank: true,
          targetBankAccountId: targetBankInput,
          targetBankAccountName: targetBankInput,
          settledAt: new Date().toISOString(),
        },
        notes: eodNotes,
        backupFileName,
        synced: false,
      };

      const saveRes = saveBusinessDayClosure(closureRecord);
      if (overrideReasonClean) {
        addAuditLog({
          userId: currentUser.id,
          userName: currentUser.name,
          action: 'EOD_PRECLOSE_OVERRIDE',
          details: `${currentUser.name} closed ${date} (${zReportNumber}) with Pre-Close Gate override on branch ${branchId}. Pending approvals: ${preCloseReadiness.pendingCount}, Uncounted tills: ${preCloseReadiness.uncountedActiveCashiers.length}, Unswept surplus: $${preCloseReadiness.unsweptSurplus.toFixed(2)}. Reason: ${overrideReasonClean}`,
          timestamp: new Date().toISOString(),
        });
      }
      setCompletedEodRecord(saveRes.closure || closureRecord);
      setAllowPreCloseOverride(false);
      setPreCloseOverrideReason('');
      setRefreshKey((k) => k + 1);

      confetti({
        particleCount: 100,
        spread: 90,
        origin: { y: 0.5 },
        colors: ['#10B981', '#6A4DFF', '#FF8A00', '#F59E0B'],
      });

      setEodStep(3); // Success Screen
    } catch (err: any) {
      console.error('[EOD] Failed to execute End of Day closure:', err);
      setEodErrorMessage(err?.message || 'Failed to finalize End of Day.');
    } finally {
      setIsClosingEod(false);
    }
  };

  // Selected staff details for audit modal
  const selectedAuditData = useMemo(() => {
    if (!auditStaffId) return null;
    const staff = salespeople.find((s) => s.id === auditStaffId) || {
      id: auditStaffId,
      name: `Staff #${auditStaffId}`,
      role: 'Cashier',
      email: '',
      phone: '',
      active: true,
      createdAt: '',
    };

    const row =
      balancingData.find((b) => b.staffId === auditStaffId) ||
      calculateSalespersonCashBalancing(staff.id, staff.name, date, undefined, currentUser?.branchId);

    // Form 1-4 is strictly for POS register events: exclude vault custody transfers
    const form2Logs = getCashLogsForStaffAndDate(auditStaffId, date);
    const form3Changes = getCustomerChangesForStaffAndDate(auditStaffId, date, staff.name);
    const form3Credits = getCreditSalesForStaffAndDate(auditStaffId, date, staff.name);
    const form1Count = getCashCounts().find((c) => c.staffId === auditStaffId && c.date === date);
    const staffSales =
      (row as any)?.staffSales && (row as any).staffSales.length > 0
        ? (row as any).staffSales
        : getSalesForStaffAndDate(auditStaffId, date, staff.name);
    const adminSale = getAdminSaleForStaffAndDate(auditStaffId, date);
    const shiftId = getShiftId(auditStaffId, date, currentUser?.branchId);
    const staffMovements = getAllMovements().filter((m) => matchesShift(m, shiftId, currentUser?.branchId));
    const reportData = buildCashierShiftReportData({
      staff,
      date,
      branchId: currentUser?.branchId,
      row,
    });

    return {
      staff,
      row,
      form2Logs,
      form3Changes,
      form3Credits,
      form1Count,
      staffSales,
      adminSale,
      staffMovements,
      reportData,
    };
  }, [auditStaffId, salespeople, balancingData, date, salesList, currentUser?.branchId, refreshKey]);

  // Handle logging new company expense
  const handleAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = parseFloat(expenseAmount);
    if (isNaN(amountNum) || amountNum <= 0) {
      alert('Please enter a valid expense amount.');
      return;
    }
    if (!expenseDesc.trim()) {
      alert('Please enter a description for the expense.');
      return;
    }

    const now = new Date();
    addExpense({
      timestamp: now.toISOString(),
      date,
      category: expenseCategory,
      vendorOrCustomer: linkedCustomer ? linkedCustomer.name : expenseVendor.trim() || undefined,
      customerId: linkedCustomer?.customerId,
      amount: amountNum,
      paymentMethod: expensePayMethod,
      staffId: currentUser.id,
      staffName: currentUser.name,
      description: expenseDesc.trim(),
      receiptRef: expenseRef.trim() || undefined,
    });

    confetti({
      particleCount: 30,
      spread: 60,
      origin: { y: 0.7 },
      colors: ['#6A4DFF', '#FF8A00'],
    });

    setExpenseAmount('');
    setExpenseDesc('');
    setExpenseVendor('');
    setExpenseRef('');
    setLinkedCustomer(null);
    setActiveTab('expenses');
    alert('Expense recorded successfully!');
  };

  // Export CSV of current balancing sheet
  const handleExportCsv = () => {
    const headers = [
      'StaffID',
      'SalespersonName',
      'Date',
      'Form2_In',
      'Form2_Out',
      'Form2_Net',
      'Form3_In',
      'Form3_Out',
      'Form3_Net',
      'Sum_Form2_and_3_Net',
      'Total_Sales',
      'Should_Have',
      'Variance',
      'Status',
      'Form1_Counted_Cash',
    ];

    const rows = balancingData.map((r) => [
      `"${r.staffId}"`,
      `"${r.staffName}"`,
      `"${r.date}"`,
      (Number(r.form2In) || 0).toFixed(2),
      (Number(r.form2Out) || 0).toFixed(2),
      (Number(r.form2Net) || 0).toFixed(2),
      (Number(r.form3In) || 0).toFixed(2),
      (Number(r.form3Out) || 0).toFixed(2),
      (Number(r.form3Net) || 0).toFixed(2),
      (Number(r.sumForm2And3Net) || 0).toFixed(2),
      (Number(r.sales) || 0).toFixed(2),
      (Number(r.shouldHave) || 0).toFixed(2),
      (Number(r.variance) || 0).toFixed(2),
      `"${r.status}"`,
      r.form1Counted != null && Number.isFinite(Number(r.form1Counted))
        ? Number(r.form1Counted).toFixed(2)
        : 'N/A',
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Saimetric_Form4_Balancing_${date}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-4 pb-24 select-none">
      {/* 0. Stepper Navigation */}
      <FormStepNavigation
        currentStep={4}
        onPrevious={onNavigateToCustomerChange}
        previousLabel="Form 3: Customer Change & Credit"
        onHome={onNavigateToHome}
        isAdmin={true}
      />

      {!isForm4Unlocked ? (
        <div className="max-w-md mx-auto my-12 p-6 sm:p-8 bg-slate-900 border border-purple-500/30 rounded-3xl shadow-2xl text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center text-white mx-auto shadow-lg shadow-purple-500/20">
            <KeyRound className="w-8 h-8" />
          </div>
          <div>
            <div className="inline-block px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 text-[10px] font-bold border border-purple-500/30 uppercase tracking-wider mb-2">
              Form 4 • Shift Reconciliation Gate
            </div>
            <h2 className="text-xl font-black text-white">End-of-Day Shift Audit Security</h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Shift balancing and register variance calculations require manager authorization to unlock.
            </p>
          </div>

          <form onSubmit={handlePasswordUnlock} className="space-y-3 text-left">
            {configuredPassword ? (
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  Enter Form 4 Audit Password
                </label>
                <input
                  type="password"
                  value={form4PasswordInput}
                  onChange={(e) => {
                    setForm4PasswordInput(e.target.value);
                    setForm4PasswordError(null);
                  }}
                  placeholder="Enter dedicated shift password..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  autoFocus
                />
                {form4PasswordError && (
                  <p className="text-xs text-rose-400 font-bold mt-1">{form4PasswordError}</p>
                )}
                <button
                  type="submit"
                  className="w-full mt-3 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-sm shadow-md transition active:scale-95"
                >
                  Unlock Shift Audit
                </button>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400 text-center">
                No separate Form 4 password is currently configured. Unlock using your Supervisor/Manager PIN.
              </div>
            )}

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setShowManagerPinModal(true)}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-purple-300 font-bold text-xs border border-purple-500/30 flex items-center justify-center space-x-1.5 transition active:scale-95"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Unlock with Supervisor / Manager PIN</span>
              </button>
            </div>
          </form>

          {showManagerPinModal && (
            <ManagerPinModal
              isOpen={showManagerPinModal}
              onClose={() => setShowManagerPinModal(false)}
              title="Supervisor Authorization: Unlock Form 4 Audit"
              subtitle="Accessing Form 4 End-of-Day Shift Balancing logs an immutable entry in the audit trail."
              actionType="VOID"
              actionDescription="Unlock End-of-Day Shift Balancing and register variance sheet"
              reasonRequired={false}
              onAuthorize={(manager) => {
                logForm4AuditUnlock(manager, date, 'PIN');
                setIsForm4Unlocked(true);
                setShowManagerPinModal(false);
              }}
            />
          )}
        </div>
      ) : (
        <>
      {/* Top Header Card */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-lg backdrop-blur-md">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-[#6A4DFF] to-[#FF8A00] flex items-center justify-center text-white shadow-md">
              <Scale className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-xl font-black text-white tracking-tight">End-of-Day Shift Balancing (Z-Report)</h2>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-bold border border-purple-500/30">
                  Form 4 • Shift Audit
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Reconciliation Sheet • Till Cash Counts vs Inflows/Outflows & Variance Audit
              </p>
            </div>
          </div>

          {/* Navigation View Tabs */}
          <div className="flex items-center space-x-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800 self-start sm:self-auto">
            <button
              id="tab-btn-balancing"
              type="button"
              onClick={() => setActiveTab('balancing')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 ${
                activeTab === 'balancing'
                  ? 'bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Cash Balancing</span>
            </button>

            <button
              id="tab-btn-supervisor-handover"
              type="button"
              onClick={() => setActiveTab('supervisor_handover')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 ${
                activeTab === 'supervisor_handover'
                  ? 'bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>Supervisor Handover</span>
            </button>

            <button
              id="tab-btn-expenses"
              type="button"
              onClick={() => setActiveTab('expenses')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 ${
                activeTab === 'expenses'
                  ? 'bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Expenses</span>
            </button>

            <button
              id="tab-btn-history"
              type="button"
              onClick={() => setActiveTab('history')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 ${
                activeTab === 'history'
                  ? 'bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Audit Archive</span>
            </button>
          </div>
        </div>

        {/* Date Selector & Global Action Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-300">
            <div className="flex items-center space-x-2 bg-slate-900 border border-slate-700/80 rounded-xl px-2.5 py-1">
              <Calendar className="w-4 h-4 text-[#FF8A00]" />
              <span className="text-slate-400 font-medium">Balancing Date:</span>
              <input
                id="input-form4-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="bg-transparent text-white font-mono-num font-bold outline-none cursor-pointer"
              />
            </div>

            <button
              type="button"
              onClick={() => setDate(getTodayDateString())}
              className={`px-2.5 py-1 rounded-xl font-bold transition ${
                date === getTodayDateString()
                  ? 'bg-[#6A4DFF] text-white'
                  : 'bg-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              Today
            </button>

            <div className="hidden sm:flex items-center space-x-1 text-slate-400 pl-2 border-l border-slate-800">
              <User className="w-3.5 h-3.5 text-[#6A4DFF]" />
              <span>Admin:</span>
              <strong className="text-white">{currentUser.name}</strong>
            </div>
          </div>

          {/* Quick Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-electronic-settlement-form4"
              type="button"
              onClick={() => setShowElectronicModal(true)}
              className={`px-3 py-1.5 rounded-xl border font-bold flex items-center space-x-1.5 transition shadow-sm cursor-pointer ${
                isElectronicSettled
                  ? 'bg-emerald-950/80 hover:bg-emerald-900 border-emerald-500/40 text-emerald-200'
                  : 'bg-indigo-950/80 hover:bg-indigo-900 border-indigo-500/40 text-indigo-200'
              }`}
              title="Verify EcoCash & ZiG Electronic Settlement Reference & Bank Sweep"
            >
              <CreditCard className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">Electronic Settlement</span>
              {isElectronicSettled && (
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.2 rounded font-black">
                  Settled
                </span>
              )}
            </button>

            <button
              id="btn-run-eod-closure"
              type="button"
              onClick={() => {
                if (pendingApprovals.totalCount > 0) {
                  setShowApprovalsDrawer(true);
                  setApprovalActionNotice(
                    `Cannot run End of Day: ${pendingApprovals.totalCount} cashier activity requires supervisor approval/rejection first.`
                  );
                } else {
                  setEodStep(closedDay ? 3 : 1);
                  setShowEodWizardModal(true);
                }
              }}
              className={`px-3.5 py-1.5 rounded-xl font-black text-xs flex items-center space-x-1.5 shadow-md transition active:scale-95 cursor-pointer ${
                isDayClosed
                  ? 'bg-emerald-600/90 hover:bg-emerald-500 border border-emerald-400/40 text-white'
                  : pendingApprovals.totalCount > 0
                  ? 'bg-amber-600/90 hover:bg-amber-500 border border-amber-400/40 text-white animate-pulse'
                  : 'bg-gradient-to-r from-purple-600 via-indigo-600 to-emerald-600 hover:opacity-95 text-white'
              }`}
              title={
                isDayClosed
                  ? 'Business Day Closed (Z-Report Finalized). Click to view closure summary.'
                  : pendingApprovals.totalCount > 0
                  ? `${pendingApprovals.totalCount} pending authorizations must be approved/rejected before EOD can be run.`
                  : 'Run End of Day (Z-Report) & Lock Business Day'
              }
            >
              {isDayClosed ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-white" />
                  <span>EOD Z-Report (Closed)</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-white" />
                  <span>Run End of Day (Z-Report)</span>
                  {pendingApprovals.totalCount > 0 && (
                    <span className="px-1.5 py-0.2 bg-rose-500 text-white font-mono text-[10px] rounded-full font-black animate-bounce">
                      {pendingApprovals.totalCount}
                    </span>
                  )}
                </>
              )}
            </button>

            <button
              id="btn-eod-backup-form4"
              type="button"
              onClick={() => setShowEodBackupModal(true)}
              className="px-3 py-1.5 rounded-xl bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-500/40 text-indigo-200 font-bold flex items-center space-x-1.5 transition shadow-sm cursor-pointer"
              title="End of Day (EOD) Delta Backup • Fast AES-256 Encrypted Handover for Store Owner"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">EOD Handover</span>
            </button>

            <button
              id="btn-upload-master-backup-form4"
              type="button"
              onClick={() => setShowRestoreModal(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-950/80 hover:bg-amber-900 border border-amber-500/40 text-amber-200 font-bold flex items-center space-x-1.5 transition shadow-sm cursor-pointer"
              title="Upload Owner Master Update • Safely merges catalog & rates without affecting today's branch sales"
            >
              <Database className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">Upload Owner Update</span>
            </button>

            <button
              id="btn-export-csv-form4"
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold flex items-center space-x-1.5 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#FF8A00]" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>

            <div className="inline-flex rounded-xl p-0.5 bg-slate-900 border border-slate-700 shadow-sm">
              <button
                id="btn-sweep-all-safe"
                type="button"
                disabled={totalAvailableSurplus <= 0}
                onClick={() => handleSweepAllTills('SAFE')}
                className={`px-3 py-1.5 rounded-lg text-white font-bold text-xs flex items-center space-x-1.5 shadow-sm transition active:scale-95 ${
                  totalAvailableSurplus > 0
                    ? 'bg-emerald-600/90 hover:bg-emerald-500 cursor-pointer'
                    : 'bg-slate-800 text-slate-500 cursor-not-allowed opacity-60'
                }`}
                title="Transfer all surplus cash from closed tills directly into the Branch Safe Vault (retaining opening floats)"
              >
                <Coins className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sweep to Safe</span>
                <span className="sm:hidden">To Safe</span>
                {totalAvailableSurplus > 0 && (
                  <span className="font-mono text-[10px] bg-emerald-800/90 px-1.5 py-0.2 rounded text-emerald-200 font-black">
                    ${totalAvailableSurplus.toFixed(0)}
                  </span>
                )}
              </button>
              <button
                id="btn-sweep-all-clerk"
                type="button"
                disabled={totalAvailableSurplus <= 0}
                onClick={() => handleSweepAllTills('CLERK')}
                className={`px-3 py-1.5 rounded-lg text-white font-bold text-xs flex items-center space-x-1.5 shadow-sm transition active:scale-95 ml-1 ${
                  totalAvailableSurplus > 0
                    ? 'bg-indigo-600/90 hover:bg-indigo-500 cursor-pointer'
                    : 'bg-slate-800 text-slate-500 cursor-not-allowed opacity-60'
                }`}
                title="Transfer all surplus cash from closed tills directly into Accounts Clerk Float at the petty cash desk"
              >
                <User className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sweep to Clerk</span>
                <span className="sm:hidden">To Clerk</span>
                {totalAvailableSurplus > 0 && (
                  <span className="font-mono text-[10px] bg-indigo-800/90 px-1.5 py-0.2 rounded text-indigo-200 font-black">
                    ${totalAvailableSurplus.toFixed(0)}
                  </span>
                )}
              </button>
            </div>

            <button
              id="btn-save-all-sales"
              type="button"
              onClick={handleSaveAllSales}
              disabled={isSavingAll}
              className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] hover:opacity-95 text-white font-black flex items-center space-x-1.5 shadow-md transition active:scale-95 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingAll ? 'Saving...' : 'Save All Sales'}</span>
            </button>
          </div>
        </div>
      </div>

      {approvalActionNotice && (
        <div className="p-3.5 rounded-2xl bg-indigo-950/80 border border-indigo-500/40 text-indigo-200 text-xs flex items-center justify-between animate-fadeIn shadow-md">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-indigo-400 shrink-0" />
            <span className="font-semibold">{approvalActionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setApprovalActionNotice(null)}
            className="text-indigo-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {saveSuccessBanner && (
        <div className="p-3.5 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs flex items-center justify-between animate-fadeIn">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{saveSuccessBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveSuccessBanner(null)}
            className="text-emerald-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Day-Closed Locked Banner */}
      {isDayClosed && (
        <div className="p-4 rounded-3xl bg-gradient-to-r from-emerald-950/90 via-slate-900 to-indigo-950/90 border border-emerald-500/50 shadow-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center flex-wrap gap-2">
                <span className="text-emerald-300 font-black text-sm">Business Day Closed &amp; Locked (Z-Report Finalized)</span>
                {closedDay?.zReportNumber && (
                  <span className="text-[10px] bg-indigo-500/30 text-indigo-200 font-mono px-2 py-0.5 rounded-full font-bold">
                    {closedDay.zReportNumber}
                  </span>
                )}
                <span className="text-[10px] bg-emerald-500/30 text-emerald-200 font-mono px-2 py-0.5 rounded-full font-bold">
                  {closedDay?.id}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Authorized by <strong className="text-white">{closedDay?.closedBySupervisorName}</strong> (Supervisor) &amp;{' '}
                <strong className="text-white">{closedDay?.closedByManagerName}</strong> (Manager) at{' '}
                {closedDay?.closedAt ? new Date(closedDay.closedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'EOD'}.
                Active Trading Day rolled to <strong className="text-emerald-300 font-mono">{activeBusinessDate}</strong>.
              </p>
            </div>
          </div>
          <div className="flex items-center flex-wrap gap-2 shrink-0">
            {date !== activeBusinessDate && (
              <button
                type="button"
                onClick={() => setDate(activeBusinessDate)}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md transition flex items-center space-x-1.5"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>Open {activeBusinessDate}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setEodStep(3);
                setShowEodWizardModal(true);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md transition flex items-center space-x-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>View Z-Report Slip</span>
            </button>
            {isOwnerOrAdminRole && (
              <button
                type="button"
                onClick={() => {
                  setReopenError(null);
                  setReopenPin('');
                  setReopenReason('');
                  setShowReopenModal(true);
                }}
                className="px-3 py-1.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 text-rose-200 border border-rose-500/40 font-bold text-xs transition flex items-center space-x-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reopen Day</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Supervisor Authorizations Gatekeeper Section */}
      <div className={`p-4 rounded-3xl border transition-all ${
        pendingApprovals.totalCount > 0
          ? 'bg-gradient-to-r from-amber-950/40 via-slate-900 to-rose-950/40 border-amber-500/40 shadow-lg'
          : 'bg-slate-900/80 border-slate-800'
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 border ${
              pendingApprovals.totalCount > 0
                ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
            }`}>
              {pendingApprovals.totalCount > 0 ? (
                <AlertTriangle className="w-5 h-5 animate-pulse" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="font-bold text-sm text-white">
                  Supervisor Authorizations Panel
                </h3>
                {pendingApprovals.totalCount > 0 ? (
                  <span className="text-[10px] font-black bg-rose-500/30 text-rose-300 border border-rose-500/40 px-2 py-0.5 rounded-full uppercase tracking-wider">
                    {pendingApprovals.totalCount} Pending Review
                  </span>
                ) : (
                  <span className="text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full uppercase tracking-wider">
                    All Approved / Clear
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {pendingApprovals.totalCount > 0
                  ? 'All Direct GRVs, Cashier Expenses, Shop Use, and EcoCash/ZiG transactions must be verified or resolved before End of Day can be locked.'
                  : `All cashier activities & mobile money receipts for ${date} have been audited. Ready for EOD.`}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 self-end sm:self-center">
            <button
              id="btn-toggle-supervisor-approvals"
              type="button"
              onClick={() => setShowApprovalsDrawer(!showApprovalsDrawer)}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center space-x-1.5 transition ${
                showApprovalsDrawer
                  ? 'bg-slate-800 text-white border border-slate-700'
                  : pendingApprovals.totalCount > 0
                  ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-md'
                  : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/80'
              }`}
            >
              <span>{showApprovalsDrawer ? 'Collapse Authorizations' : `Review Authorizations (${pendingApprovals.totalCount})`}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showApprovalsDrawer ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {/* Collapsible Detailed Review Drawer */}
        {showApprovalsDrawer && (
          <div className="mt-4 pt-4 border-t border-slate-800/80 space-y-4 animate-fadeIn">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {/* Category 1: Direct GRVs */}
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center space-x-2">
                    <Truck className="w-4 h-4 text-blue-400" />
                    <span className="font-bold text-xs text-white">Direct GRVs (Supplier Cash)</span>
                  </div>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                    pendingApprovals.directGrvs.length > 0 ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-500'
                  }`}>
                    {pendingApprovals.directGrvs.length}
                  </span>
                </div>

                {pendingApprovals.directGrvs.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-3 text-center italic">
                    No pending direct GRVs for {date}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {pendingApprovals.directGrvs.map((grv) => {
                      const grvTotal = Number(grv.totalCost ?? grv.totalAmount ?? 0);
                      const grvItems = Array.isArray(grv.items) ? grv.items : [];
                      return (
                        <div
                          key={grv.id}
                          className="p-2.5 rounded-xl bg-slate-900 border border-amber-500/30 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-white text-[11px]">{grv.grvNumber || grv.id}</span>
                            <span className="font-mono-num font-black text-rose-400 text-xs">${grvTotal.toFixed(2)}</span>
                          </div>
                          <div className="text-[10px] text-slate-300 flex items-center justify-between gap-2">
                            <span className="truncate">
                              <strong>Supplier:</strong> {grv.supplierName || 'Supplier'}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                              grv.payFromTill
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-slate-800 text-slate-300'
                            }`}>
                              {grv.payFromTill ? 'Till Payout' : 'On Account'}
                            </span>
                          </div>
                          {grvItems.length > 0 && (
                            <div className="bg-slate-950/70 border border-slate-800/80 rounded-lg p-1.5 space-y-0.5 max-h-24 overflow-y-auto">
                              {grvItems.map((it: any, idx: number) => {
                                const qty = it.quantityCases
                                  ? `${it.quantityCases}c${it.quantitySingles ? ` + ${it.quantitySingles}u` : ''}`
                                  : `${it.quantitySingles || it.quantity || 1}x`;
                                const lineCost = Number(it.lineTotal ?? ((it.costPrice || 0) * (it.quantity || 1)));
                                return (
                                  <div key={idx} className="flex items-center justify-between gap-2 text-[10px]">
                                    <span className="text-slate-200 truncate">
                                      <strong className="text-blue-300">{qty}</strong> {it.productName || it.itemName || 'Product'}
                                    </span>
                                    <span className="font-mono-num text-slate-400 shrink-0">${lineCost.toFixed(2)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 flex items-center justify-between">
                            <span>Staff: <strong className="text-slate-200">{grv.receivedByStaffName || 'Cashier'}</strong></span>
                            <span>{grvItems.length} item(s)</span>
                          </div>
                          <div className="pt-1.5 flex items-center space-x-1.5">
                            <button
                              type="button"
                              onClick={() => handleApprovePendingGrv(grv.id, grv.grvNumber || grv.id)}
                              className="flex-1 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] transition shadow-sm"
                            >
                              ✓ Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRejectPendingGrv(grv.id, grv.grvNumber || grv.id)}
                              className="flex-1 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-bold text-[10px] transition"
                            >
                              ✗ Reject (Refund)
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Category 2: Cashier Expenses */}
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center space-x-2">
                    <Receipt className="w-4 h-4 text-purple-400" />
                    <span className="font-bold text-xs text-white">Expenses (Till Outflows)</span>
                  </div>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                    pendingApprovals.expenses.length > 0 ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-500'
                  }`}>
                    {pendingApprovals.expenses.length}
                  </span>
                </div>

                {pendingApprovals.expenses.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-3 text-center italic">
                    No pending expenses for {date}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {pendingApprovals.expenses.map((exp) => (
                      <div
                        key={exp.id}
                        className="p-2.5 rounded-xl bg-slate-900 border border-purple-500/30 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white text-[11px] truncate">{exp.category || 'Expense'}</span>
                          <span className="font-mono-num font-black text-rose-400 text-xs shrink-0">
                            ${(Number(exp.amount) || 0).toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-300 break-words">
                          {exp.description || 'No description provided'}
                        </div>
                        {exp.vendorOrCustomer && exp.vendorOrCustomer !== 'General Expense' && (
                          <div className="text-[10px] text-slate-400 truncate">
                            Payee: <span className="text-slate-300">{exp.vendorOrCustomer}</span>
                          </div>
                        )}
                        <div className="text-[10px] text-slate-400 flex items-center justify-between">
                          <span>Staff: <strong className="text-slate-200">{exp.staffName || 'Cashier'}</strong></span>
                          <span>{exp.paymentMethod || 'Cash'}</span>
                        </div>
                        <div className="pt-1.5 flex items-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => handleApprovePendingExpense(exp.id, exp.description || exp.category || 'Expense')}
                            className="flex-1 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] transition shadow-sm"
                          >
                            ✓ Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRejectPendingExpense(exp.id, exp.description || exp.category || 'Expense')}
                            className="flex-1 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-bold text-[10px] transition"
                          >
                            ✗ Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Category 3: Shop Use / Internal Consumption */}
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center space-x-2">
                    <Package className="w-4 h-4 text-emerald-400" />
                    <span className="font-bold text-xs text-white">Shop Use / Staff Consumed</span>
                  </div>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                    pendingApprovals.shopUse.length > 0 ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-500'
                  }`}>
                    {pendingApprovals.shopUse.length}
                  </span>
                </div>

                {pendingApprovals.shopUse.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-3 text-center italic">
                    No pending shop use for {date}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {pendingApprovals.shopUse.map((su) => {
                      const rawType = su.type || su.consumptionType || 'SHOP_USE';
                      const typeLabel =
                        rawType === 'STAFF_WELFARE'
                          ? 'Staff Welfare / Meals'
                          : rawType === 'OWNER_DRAWING_GROCERIES'
                          ? 'Owner Home Groceries'
                          : rawType === 'STORE_SUPPLIES'
                          ? 'Store Supplies'
                          : rawType;
                      const staffDisplay =
                        su.requestedByName || su.requestedByStaffName || su.staffName || 'Unknown Staff';
                      const suItems = Array.isArray(su.items) ? su.items : [];
                      const reqTime =
                        su.requestedAt && !isNaN(new Date(su.requestedAt).getTime())
                          ? new Date(su.requestedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : '';

                      return (
                        <div
                          key={su.id}
                          className="p-2.5 rounded-xl bg-slate-900 border border-emerald-500/30 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-white text-[11px] truncate">{typeLabel}</span>
                            <span className="font-mono-num font-black text-amber-400 text-xs shrink-0">
                              ${(Number(su.totalCost) || 0).toFixed(2)}
                            </span>
                          </div>

                          <div className="text-[10px] text-slate-300 flex items-center justify-between gap-2">
                            <span>
                              Staff: <strong className="text-emerald-300">{staffDisplay}</strong>
                            </span>
                            <span className="text-slate-500 font-mono">
                              {su.id}{reqTime ? ` • ${reqTime}` : ''}
                            </span>
                          </div>

                          {suItems.length > 0 ? (
                            <div className="bg-slate-950/70 border border-slate-800/80 rounded-lg p-1.5 space-y-0.5 max-h-28 overflow-y-auto">
                              {suItems.map((item: any, idx: number) => {
                                const qty = Number(item.quantity) || 1;
                                const lineCost = Number(
                                  item.totalCost ?? (Number(item.costPrice) || 0) * qty
                                );
                                return (
                                  <div key={idx} className="flex items-center justify-between gap-2 text-[10px]">
                                    <span className="text-slate-200 truncate">
                                      <strong className="text-emerald-300">{qty}x</strong>{' '}
                                      {item.productName || item.name || 'Unnamed Product'}
                                      {item.sku ? (
                                        <span className="text-slate-500 ml-1 font-mono">({item.sku})</span>
                                      ) : null}
                                    </span>
                                    <span className="font-mono-num text-amber-300 shrink-0">
                                      ${lineCost.toFixed(2)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400 italic">No products listed</div>
                          )}

                          {su.notes && (
                            <div className="text-[10px] text-slate-400 italic break-words">
                              Note: {su.notes}
                            </div>
                          )}

                          <div className="pt-1.5 flex items-center space-x-1.5">
                            <button
                              type="button"
                              onClick={() => handleApprovePendingShopUse(su.id)}
                              className="flex-1 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] transition shadow-sm"
                            >
                              ✓ Authorize
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRejectPendingShopUse(su.id)}
                              className="flex-1 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-bold text-[10px] transition"
                            >
                              ✗ Reject
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Category 4: Mobile Money (EcoCash & ZiG) Verification */}
              <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center space-x-2">
                    <Smartphone className="w-4 h-4 text-cyan-400" />
                    <span className="font-bold text-xs text-white">Mobile Money (EcoCash / ZiG)</span>
                  </div>
                  <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                    pendingApprovals.mobileMoney.length > 0 ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-500'
                  }`}>
                    {pendingApprovals.mobileMoney.length}
                  </span>
                </div>

                {pendingApprovals.mobileMoney.length === 0 ? (
                  <p className="text-[11px] text-slate-500 py-3 text-center italic">
                    {auditedMobileSales.length > 0
                      ? `All ${auditedMobileSales.length} mobile money receipt(s) verified/audited for ${date}`
                      : `No pending EcoCash/ZiG transactions for ${date}`}
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                    {pendingApprovals.mobileMoney.map((sale) => {
                      const curKind = getMobileMoneySaleKind(sale) || 'EcoCash';
                      const rate = Number(sale.exchangeRate) || (curKind === 'ZiG' ? 26.5 : 1.05);
                      const goodsUsd = Number(sale.total) || 0;
                      const cashOutUsd = Number(sale.cashWithdrawalAmount) || 0;
                      const grossUsd = Math.round((goodsUsd + cashOutUsd) * 100) / 100;
                      const expectedInCur =
                        Number(sale.totalChargedInCurrency) ||
                        Math.round(((goodsUsd + cashOutUsd) * rate) * 100) / 100;
                      const refVal =
                        mobRefInputs[sale.id] ?? sale.proofOfPaymentRef ?? sale.paymentReference ?? '';
                      const amtValStr = mobAmountInputs[sale.id] ?? expectedInCur.toFixed(2);
                      const parsedAmtVal = parseFloat(amtValStr);
                      const shortfallCur =
                        !isNaN(parsedAmtVal) && parsedAmtVal + 0.01 < expectedInCur
                          ? Math.max(0, Math.round((expectedInCur - parsedAmtVal) * 100) / 100)
                          : 0;
                      const shortfallUsd =
                        shortfallCur > 0 ? Math.round((shortfallCur / rate) * 100) / 100 : 0;
                      const isFlagging = flaggingSaleId === sale.id;
                      const errText = mobInlineError[sale.id];
                      const txTime =
                        sale.timestamp && !isNaN(new Date(sale.timestamp).getTime())
                          ? new Date(sale.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : '';

                      return (
                        <div
                          key={sale.id}
                          className={`p-2.5 rounded-xl bg-slate-900 border text-xs space-y-2 ${
                            curKind === 'ZiG' ? 'border-amber-500/35' : 'border-cyan-500/35'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center space-x-1.5 min-w-0">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wide shrink-0 ${
                                  curKind === 'ZiG'
                                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                    : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                                }`}
                              >
                                {curKind}
                              </span>
                              <span className="font-mono font-bold text-white text-[11px] truncate">
                                #{sale.id}
                              </span>
                            </div>
                            <span className="font-mono-num font-black text-emerald-300 text-xs shrink-0">
                              {expectedInCur.toFixed(2)} {curKind}
                            </span>
                          </div>

                          {/* Unified Goods + Cash-Out Breakdown */}
                          <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-1.5 space-y-0.5 text-[10px]">
                            <div className="flex items-center justify-between text-slate-300">
                              <span>Goods Value (Base):</span>
                              <span className="font-mono-num font-bold text-white">${goodsUsd.toFixed(2)} USD</span>
                            </div>
                            {cashOutUsd > 0 && (
                              <div className="flex items-center justify-between text-amber-300">
                                <span>+ Cash Handed Out:</span>
                                <span className="font-mono-num font-bold">${cashOutUsd.toFixed(2)} USD</span>
                              </div>
                            )}
                            <div className="flex items-center justify-between text-slate-400 border-t border-slate-800/80 pt-0.5 mt-0.5">
                              <span>Expected Unified Receipt:</span>
                              <span className="font-mono-num text-cyan-300 font-bold">
                                {expectedInCur.toFixed(2)} {curKind} (${grossUsd.toFixed(2)})
                              </span>
                            </div>
                          </div>

                          <div className="text-[10px] text-slate-400 flex items-center justify-between gap-2">
                            <span className="truncate">
                              Staff: <strong className="text-slate-200">{sale.staffName || 'Cashier'}</strong>
                            </span>
                            <span className="font-mono shrink-0">
                              Rate {rate.toFixed(2)}{txTime ? ` • ${txTime}` : ''}
                            </span>
                          </div>

                          {sale.proofOfPaymentRef && (
                            <div className="text-[10px] text-cyan-300 bg-cyan-950/30 border border-cyan-500/20 rounded px-1.5 py-0.5 truncate">
                              Cashier POP Ref: <strong className="font-mono">{sale.proofOfPaymentRef}</strong>
                            </div>
                          )}

                          {/* Reference # + Actual Received Inputs */}
                          <div className="grid grid-cols-2 gap-1.5">
                            <div>
                              <label className="block text-[9px] text-slate-400 mb-0.5">
                                Confirm Ref / Txn ID *
                              </label>
                              <input
                                type="text"
                                value={refVal}
                                onChange={(e) =>
                                  setMobRefInputs((prev) => ({ ...prev, [sale.id]: e.target.value }))
                                }
                                placeholder="SMS Ref / Auth #"
                                className="w-full px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-white text-[10px] font-mono focus:ring-1 focus:ring-cyan-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[9px] text-slate-400 mb-0.5">
                                Received ({curKind})
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={amtValStr}
                                onChange={(e) =>
                                  setMobAmountInputs((prev) => ({ ...prev, [sale.id]: e.target.value }))
                                }
                                className="w-full px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-white text-[10px] font-mono-num font-bold focus:ring-1 focus:ring-cyan-500 outline-none"
                              />
                            </div>
                          </div>

                          {shortfallCur > 0 && (
                            <div className="text-[10px] bg-amber-950/50 border border-amber-500/40 text-amber-200 rounded-lg px-2 py-1">
                              Short-paid by <strong>{shortfallCur.toFixed(2)} {curKind}</strong> (${shortfallUsd.toFixed(2)} USD) — shortfall will charge to {sale.staffName}'s till.
                            </div>
                          )}

                          {errText && (
                            <div className="text-[10px] bg-rose-950/60 border border-rose-500/40 text-rose-200 rounded-lg px-2 py-1">
                              {errText}
                            </div>
                          )}

                          {isFlagging ? (
                            <div className="p-2 rounded-lg bg-rose-950/40 border border-rose-500/40 space-y-1.5">
                              <div className="text-[10px] font-bold text-rose-200">
                                Keep Sale &amp; Charge ${grossUsd.toFixed(2)} USD Cashier Shortage
                              </div>
                              <input
                                type="text"
                                value={flagReasonInput}
                                onChange={(e) => setFlagReasonInput(e.target.value)}
                                placeholder="Reason (e.g. No SMS / Fake confirmation)"
                                className="w-full px-2 py-1 rounded bg-slate-950 border border-rose-500/40 text-white text-[10px] outline-none"
                              />
                              <input
                                type="password"
                                value={flagPinInput}
                                onChange={(e) => setFlagPinInput(e.target.value)}
                                placeholder="Supervisor PIN *"
                                className="w-full px-2 py-1 rounded bg-slate-950 border border-rose-500/40 text-white text-[10px] font-mono outline-none"
                              />
                              <div className="flex items-center space-x-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleConfirmFlagFakeMobileMoney(sale)}
                                  className="flex-1 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px]"
                                >
                                  Confirm Charge Shortage
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFlaggingSaleId(null);
                                    setFlagReasonInput('');
                                    setFlagPinInput('');
                                  }}
                                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-[10px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="pt-1 flex items-center space-x-1.5">
                              <button
                                type="button"
                                onClick={() => handleVerifyMobileMoneySale(sale, expectedInCur)}
                                className="flex-1 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] transition shadow-sm"
                              >
                                ✓ Confirm Received
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setFlaggingSaleId(sale.id);
                                  setFlagReasonInput('');
                                  setFlagPinInput('');
                                }}
                                className="flex-1 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-bold text-[10px] transition"
                              >
                                ✗ Flag Fake
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {auditedMobileSales.length > 0 && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-1">
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                      Audited Today ({auditedMobileSales.length})
                    </div>
                    <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                      {auditedMobileSales.map((s) => {
                        const isFlagged = s.mobileVerificationStatus === 'FLAGGED';
                        const cur = getMobileMoneySaleKind(s) || 'EcoCash';
                        return (
                          <div
                            key={s.id}
                            className={`flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-[10px] border ${
                              isFlagged
                                ? 'bg-rose-950/30 border-rose-500/30 text-rose-200'
                                : 'bg-emerald-950/20 border-emerald-500/20 text-emerald-200'
                            }`}
                          >
                            <span className="truncate font-mono">
                              #{s.id} ({cur})
                            </span>
                            <span className="shrink-0 font-bold">
                              {isFlagged
                                ? `FLAGGED (-$${(Number(s.mobileShortfallUsd) || 0).toFixed(2)})`
                                : `✓ ${s.mobileVerifiedRef || 'Verified'}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: SALESPERSON CASH BALANCING SHEET (MAIN FORM 4) */}
      {/* ========================================================================= */}
      {activeTab === 'balancing' && (
        <div className="space-y-4">
          {/* Diagnostic Alert: Duplicate Same-Name Staff Profiles */}
          {(() => {
            const dupGroups = getDuplicateSameNameStaffGroups(currentUser?.companyId);
            if (dupGroups.length === 0) return null;
            return (
              <div className="p-3.5 rounded-2xl bg-amber-950/50 border border-amber-500/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex items-start space-x-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold text-amber-200">
                      Duplicate Staff Profiles Detected ({dupGroups.length})
                    </div>
                    <p className="text-[11px] text-amber-300/85">
                      Same-name profiles found ({dupGroups.map((g) => `${g.displayName} ×${g.profiles.length}`).join(', ')}). Merging keeps all sales & Form 1 counts under each cashier&apos;s primary ID and tombstones duplicates.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const res = deduplicateSameNameStaffProfiles({
                      companyId: currentUser?.companyId,
                      broadcastTombstones: true,
                    });
                    setSalespeople(getSalespeople());
                    setSalesList(getSales());
                    setRefreshKey((k) => k + 1);
                    setSaveSuccessBanner(
                      `Merged ${res.mergedCount} duplicate staff profile(s) safely (${res.summary.map((s) => `${s.keptName} #${s.keptId}`).join(', ')}).`
                    );
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs shrink-0 transition"
                >
                  Merge Duplicate Profiles
                </button>
              </div>
            );
          })()}
          {/* Summary Card Layout */}
          <div className="space-y-3">
            {/* Top Row: Expected Cash | Physical Count | Variance */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Top Row Card 1: Expected Cash */}
              <div className="bg-slate-900/90 border border-indigo-500/30 rounded-2xl p-4 shadow-md space-y-1">
                <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
                  <span>Expected Cash</span>
                  <TrendingUp className="w-4 h-4 text-indigo-400" />
                </div>
                <div className="text-2xl font-black font-mono-num text-white">
                  ${summaryTotals.totalExpectedCash.toFixed(2)}
                </div>
                <div className="text-[11px] text-indigo-300 font-medium">
                  Target physical cash drawer balance (Ledger)
                </div>
              </div>

              {/* Top Row Card 2: Physical Count */}
              <div className="bg-slate-900/90 border border-emerald-500/30 rounded-2xl p-4 shadow-md space-y-1">
                <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
                  <span>Physical Count</span>
                  <Coins className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-black font-mono-num text-emerald-400">
                  {summaryTotals.totalPhysicalCount != null && Number.isFinite(Number(summaryTotals.totalPhysicalCount))
                    ? `$${Number(summaryTotals.totalPhysicalCount).toFixed(2)}`
                    : '$0.00'}
                </div>
                <div className="text-[11px] text-slate-400">
                  {summaryTotals.totalPhysicalCount !== null
                    ? 'Form 1 verified cash counts recorded'
                    : 'Pending Form 1 physical cash counts'}
                </div>
              </div>

              {/* Top Row Card 3: Variance with Colored Badge */}
              <div
                className={`border rounded-2xl p-4 shadow-md space-y-1.5 ${
                  Math.abs(summaryTotals.totalVariance) < 0.01
                    ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-300'
                    : summaryTotals.totalVariance < 0
                    ? 'bg-rose-950/30 border-rose-500/40 text-rose-300'
                    : 'bg-purple-950/30 border-purple-500/40 text-purple-300'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Variance</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                      Math.abs(summaryTotals.totalVariance) < 0.01
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : summaryTotals.totalVariance < 0
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                        : 'bg-orange-500/20 text-orange-300 border border-orange-500/40'
                    }`}
                  >
                    {Math.abs(summaryTotals.totalVariance) < 0.01
                      ? 'Balanced'
                      : summaryTotals.totalVariance < 0
                      ? 'Shortage'
                      : 'Over'}
                  </span>
                </div>
                <div className="text-2xl font-black font-mono-num">
                  {summaryTotals.totalVariance >= 0
                    ? `+$${summaryTotals.totalVariance.toFixed(2)}`
                    : `-$${Math.abs(summaryTotals.totalVariance).toFixed(2)}`}
                </div>
                <div className="text-[11px] font-bold flex items-center justify-between text-slate-300">
                  <span>Physical Count − Expected Cash</span>
                  <span className="text-[10px] opacity-80">
                    {summaryTotals.countBalanced} Balanced • {summaryTotals.countShortage} Short • {summaryTotals.countOver} Over
                  </span>
                </div>
              </div>
            </div>

            {/* Second Row: Cash In Total | Cash Out Total | Net Drawer Impact */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Card 1: Cash In Total */}
              <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 shadow-md space-y-1">
                <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
                  <span>Cash In Total</span>
                  <TrendingUp className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-xl font-black font-mono-num text-emerald-400">
                  +${summaryTotals.totalCashIn.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-400">
                  Float, Cash Sales, Change In, Credit Repayments
                </div>
              </div>

              {/* Card 2: Cash Out Total */}
              <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 shadow-md space-y-1">
                <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
                  <span>Cash Out Total</span>
                  <DollarSign className="w-4 h-4 text-rose-400" />
                </div>
                <div className="text-xl font-black font-mono-num text-rose-400">
                  -${summaryTotals.totalCashOut.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-400">
                  Expenses, Procurements, Lifts, Change Out, Cash-Outs
                </div>
              </div>

              {/* Card 3: Net Drawer Impact */}
              <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-3.5 shadow-md space-y-1">
                <div className="flex items-center justify-between text-slate-400 text-xs font-semibold">
                  <span>Net Drawer Impact</span>
                  <Scale className="w-4 h-4 text-indigo-400" />
                </div>
                <div className="text-xl font-black font-mono-num text-white">
                  {summaryTotals.netDrawerImpact >= 0 ? '+' : ''}${summaryTotals.netDrawerImpact.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-400">
                  Cash In Total − Cash Out Total
                </div>
              </div>
            </div>

            {/* Third Row: Non-Cash Activity (Distinct visual styling) */}
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950/40 border border-indigo-500/25 shadow-md text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center space-x-2">
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 font-bold text-[10px] uppercase tracking-wider border border-indigo-500/30">
                    Non-Cash Activity
                  </span>
                  <span className="text-slate-300 font-semibold text-xs">
                    Tracked for general ledger & sales reporting • Excluded from Physical Cash Drawer
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 text-[10px] mr-1.5">Total Non-Cash:</span>
                  <span className="font-mono-num font-black text-indigo-300 text-sm">
                    ${summaryTotals.totalNonCash.toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-300">
                {summaryTotals.activeCurrencies.map((c) => {
                  const sAmt = summaryTotals.currencySalesTotals[c.currency] || 0;
                  return (
                    <div key={c.currency} className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                      <div>
                        <span className="text-slate-400 text-[11px] block">{c.name} Sales</span>
                        <span className="text-[10px] text-slate-500">{c.code} Digital / Swipe</span>
                      </div>
                      <span className="font-mono-num font-bold text-sm text-purple-300">
                        ${sAmt.toFixed(2)}
                      </span>
                    </div>
                  );
                })}
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 flex items-center justify-between">
                  <div>
                    <span className="text-slate-400 text-[11px] block">Credit Extended</span>
                    <span className="text-[10px] text-slate-500">Customer Receivables</span>
                  </div>
                  <span className="font-mono-num font-bold text-sm text-blue-300">
                    ${summaryTotals.totalCreditExtended.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Key Formula Explanation Banner with Live Substituted Numbers */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-purple-950/40 via-slate-900 to-indigo-950/40 border border-purple-500/30 text-xs shadow-md">
            <div className="flex items-center space-x-2 text-purple-300 font-bold uppercase tracking-wider text-[11px] mb-2">
              <Calculator className="w-4 h-4 text-[#FF8A00]" />
              <span>Form 4 Live Balancing Formula</span>
            </div>
            <div className="font-mono-num text-xs sm:text-sm text-slate-200 leading-relaxed bg-slate-950/80 p-3.5 rounded-xl border border-slate-800">
              <span className="text-emerald-400 font-bold">Float (${summaryTotals.totalFloat.toFixed(2)})</span>
              {' + '}
              <span className="text-emerald-400 font-bold">Cash Sales (${summaryTotals.totalCashSales.toFixed(2)})</span>
              {' + '}
              <span className="text-emerald-400 font-bold">Credit Payments (${summaryTotals.totalCreditPayments.toFixed(2)})</span>
              {' + '}
              <span className="text-emerald-400 font-bold">Change In (${summaryTotals.totalChangeIn.toFixed(2)})</span>
              <br className="my-1.5" />
              {' − '}
              <span className="text-rose-400 font-bold">Expenses (${summaryTotals.totalExpenses.toFixed(2)})</span>
              {' − '}
              <span className="text-rose-400 font-bold">Direct Procurements (${summaryTotals.totalDirectProcurements.toFixed(2)})</span>
              {' − '}
              <span className="text-rose-400 font-bold">Cash Lift (${summaryTotals.totalCashLift.toFixed(2)})</span>
              {' − '}
              <span className="text-rose-400 font-bold">Change Out (${summaryTotals.totalChangeOut.toFixed(2)})</span>
              {summaryTotals.totalCreditCashOut > 0 && (
                <>
                  {' − '}
                  <span className="text-rose-400 font-bold">Cash Credit Out (${summaryTotals.totalCreditCashOut.toFixed(2)})</span>
                </>
              )}
              <br className="my-1.5" />
              {summaryTotals.activeCurrencies.map((c) => {
                const wAmt = summaryTotals.currencyWithdrawalTotals[c.currency] || 0;
                return (
                  <React.Fragment key={c.currency}>
                    {' − '}
                    <span className="text-rose-400 font-bold">
                      {c.name} Cash-Out (${wAmt.toFixed(2)})
                    </span>
                  </React.Fragment>
                );
              })}
              {' − '}
              <span className="text-rose-400 font-bold">Petty Cash (${summaryTotals.totalPettyCash.toFixed(2)})</span>
              {summaryTotals.totalRefunds > 0 && (
                <>
                  {' − '}
                  <span className="text-rose-400 font-bold">Cash Refunds (${summaryTotals.totalRefunds.toFixed(2)})</span>
                </>
              )}
              <br className="my-1.5" />
              {' = '}
              <span className="text-indigo-300 font-black text-sm sm:text-base underline decoration-indigo-400">
                Expected Cash (${summaryTotals.totalExpectedCash.toFixed(2)})
              </span>
            </div>
          </div>

          {/* Search & Filter Toolbar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
            {/* Search Input */}
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                placeholder="Search salesperson..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 outline-none focus:border-[#6A4DFF]"
              />
            </div>

            {/* Filter Pills */}
            <div className="flex items-center space-x-1.5 self-start sm:self-auto overflow-x-auto w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setFilterStatus('ALL')}
                className={`px-2.5 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                  filterStatus === 'ALL'
                    ? 'bg-slate-800 text-white border border-slate-700'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All ({balancingData.length})
              </button>

              <button
                type="button"
                onClick={() => setFilterStatus('ACTIVE')}
                className={`px-2.5 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                  filterStatus === 'ACTIVE'
                    ? 'bg-purple-900/60 text-purple-200 border border-purple-700'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                With Activity ({summaryTotals.countActive})
              </button>

              <button
                type="button"
                onClick={() => setFilterStatus('BALANCED')}
                className={`px-2.5 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                  filterStatus === 'BALANCED'
                    ? 'bg-emerald-900/60 text-emerald-200 border border-emerald-700'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Balanced ({summaryTotals.countBalanced})
              </button>

              <button
                type="button"
                onClick={() => setFilterStatus('DISCREPANCY')}
                className={`px-2.5 py-1 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                  filterStatus === 'DISCREPANCY'
                    ? 'bg-rose-900/60 text-rose-200 border border-rose-700'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Discrepancies ({summaryTotals.countShortage + summaryTotals.countOver})
              </button>
            </div>
          </div>

          {/* Main Table Card */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-3xl shadow-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table id="form4-balancing-table" className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-950/80 border-b border-slate-800 text-slate-400 font-bold uppercase tracking-wider text-[11px]">
                    <th className="py-3 px-3.5">Staff</th>
                    <th className="py-3 px-3.5 text-right text-indigo-300 font-black">
                      Expected Cash
                    </th>
                    <th className="py-3 px-3.5 text-right text-emerald-300 font-black">
                      Physical Count
                    </th>
                    <th className="py-3 px-3.5 text-center font-black">
                      Variance
                    </th>
                    <th className="py-3 px-3.5 text-center font-black">
                      Status
                    </th>
                    <th className="py-3 px-3 text-center">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-800/80 font-medium text-slate-200">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-500">
                        No salesperson matches the selected filter for {date}.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row, rowIdx) => {
                      const isBalanced = row.status === 'Balanced';
                      const isShortage = row.status === 'Shortage';
                      const isOver = row.status === 'Over';

                      return (
                        <tr
                          key={`${row.staffId}-${rowIdx}`}
                          id={`row-staff-${row.staffId}`}
                          className={`hover:bg-slate-800/40 transition ${
                            row.hasActivity ? 'bg-slate-900/40' : 'opacity-80'
                          }`}
                        >
                          {/* 1. Staff Name & ID */}
                          <td className="py-3 px-3.5">
                            <div className="flex items-center space-x-2">
                              <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-[#6A4DFF] to-purple-800 text-white font-bold flex items-center justify-center text-xs shrink-0">
                                {row.staffName.charAt(0)}
                              </div>
                              <div>
                                <div className="flex items-center space-x-1.5">
                                  <span className="font-bold text-white block leading-tight">
                                    {row.staffName}
                                  </span>
                                  {(() => {
                                    const sp = salespeople.find((s) => s.id === row.staffId);
                                    const roleStr = (sp?.role || '').toLowerCase();
                                    if (roleStr.includes('clerk') || roleStr.includes('account')) {
                                      return (
                                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-300 font-bold border border-indigo-500/30" title="Only POS Register till events shown. Corporate custody transfers (Safe <-> HQ) are managed in Cash Custody.">
                                          Till POS Only
                                        </span>
                                      );
                                    }
                                    return null;
                                  })()}
                                </div>
                                <span className="text-[10px] text-slate-400 font-mono-num">
                                  ID #{row.staffId}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* 2. Expected Cash Column */}
                          <td className="py-3 px-3.5 text-right">
                            <span className="font-mono-num font-black text-sm text-indigo-300 block">
                              ${(row.expectedCash ?? 0).toFixed(2)}
                            </span>
                            <span className="text-[9px] text-slate-400 font-mono-num block">
                              In: ${(row.cashInTotal ?? 0).toFixed(0)} / Out: ${(row.cashOutTotal ?? 0).toFixed(0)}
                            </span>
                            {(row.directProcurements ?? 0) > 0 && (
                              <span className="text-[9px] text-amber-400 font-mono-num font-bold block">
                                Direct Proc: -${(Number(row.directProcurements) || 0).toFixed(2)}
                              </span>
                            )}
                          </td>

                          {/* 3. Physical Count Column */}
                          <td className="py-3 px-3.5 text-right">
                            {row.actualCashCount != null && Number.isFinite(Number(row.actualCashCount)) ? (
                              <span className="font-mono-num font-black text-sm text-emerald-300 block">
                                ${Number(row.actualCashCount).toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-slate-500 text-[11px] italic block">
                                Not Counted
                              </span>
                            )}
                            <span className="text-[9px] text-slate-500 block">
                              Form 1 Snapshot
                            </span>
                          </td>

                          {/* 4. Variance Column */}
                          <td className="py-3 px-3.5 text-center font-mono-num font-bold">
                            <span
                              className={`text-xs ${
                                Math.abs(Number(row.variance) || 0) < 0.01
                                  ? 'text-emerald-400 font-bold'
                                  : (Number(row.variance) || 0) < 0
                                  ? 'text-rose-400 font-black'
                                  : 'text-orange-400 font-black'
                              }`}
                            >
                              {(Number(row.variance) || 0) >= 0
                                ? `+$${(Number(row.variance) || 0).toFixed(2)}`
                                : `-$${Math.abs(Number(row.variance) || 0).toFixed(2)}`}
                            </span>
                          </td>

                          {/* 5. Status Column */}
                          <td className="py-3 px-3.5 text-center">
                            <div className="inline-flex flex-col items-center">
                              {row.status === 'No Activity' ? (
                                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-bold">
                                  No Activity
                                </span>
                              ) : isBalanced ? (
                                <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-black flex items-center space-x-1">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                  <span>Balanced</span>
                                </span>
                              ) : isShortage ? (
                                <span className="px-2.5 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[11px] font-black flex items-center space-x-1">
                                  <AlertTriangle className="w-3 h-3 text-rose-400" />
                                  <span>Shortage (-${Math.abs(Number(row.variance) || 0).toFixed(2)})</span>
                                </span>
                              ) : (
                                <span className="px-2.5 py-1 rounded-full bg-orange-500/20 border border-orange-500/40 text-orange-300 text-[11px] font-black flex items-center space-x-1">
                                  <TrendingUp className="w-3 h-3 text-orange-400" />
                                  <span>Over (+${(Number(row.variance) || 0).toFixed(2)})</span>
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 6. Actions (Drill-down & Safe Handover) */}
                          <td className="py-3 px-3 text-center">
                            <div className="flex items-center justify-center space-x-1.5">
                              <button
                                id={`btn-audit-staff-${row.staffId}`}
                                type="button"
                                onClick={() => setAuditStaffId(row.staffId)}
                                className="px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-[11px] font-bold inline-flex items-center space-x-1.5 transition border border-slate-700"
                                title={`Open printable Shift Report & Raw Ledger Movements for ${row.staffName}`}
                              >
                                <FileText className="w-3.5 h-3.5 text-[#6A4DFF]" />
                                <span>Shift Report</span>
                              </button>

                              {(() => {
                                const govConfig = getCashGovernanceConfig();
                                const customVal = customRetainedFloats[row.staffId];
                                const effectiveRetainedFloat = customVal !== undefined && customVal.trim() !== ''
                                  ? (parseFloat(customVal) >= 0 ? parseFloat(customVal) : 0)
                                  : (row.float > 0 ? row.float : (govConfig.defaultTillFloat || 20.0));
                                const rawTillCash =
                                  row.actualCashCount !== null && row.actualCashCount !== undefined
                                    ? row.actualCashCount
                                    : (row.physicalCashCount || row.expectedCash || 0);

                                const allTransfers = getCashTransfers(currentUser?.branchId);
                                const cashierSurrendersToday = allTransfers.filter(
                                  (t) =>
                                    t.type === 'TILL_COLLECTION' &&
                                    t.status === 'COMPLETED' &&
                                    isSameDaySafe(undefined, t.created_at, date) &&
                                    (t.recipient_name?.toLowerCase() === row.staffName.toLowerCase() ||
                                      t.notes?.toLowerCase().includes(row.staffName.toLowerCase()) ||
                                      t.from_account_id?.includes(row.staffId))
                                );
                                const totalSurrenderedToday = cashierSurrendersToday.reduce(
                                  (sum, t) => sum + (Number(t.amount) || 0),
                                  0
                                );
                                const netSurplus = Math.max(0, Math.round((rawTillCash - totalSurrenderedToday - effectiveRetainedFloat) * 100) / 100);
                                const hasSurplus = netSurplus > 0;
                                const lastTarget = cashierSurrendersToday[cashierSurrendersToday.length - 1]?.to_account_id?.includes('CLERK') ? 'Clerk' : 'Safe';

                                return (
                                  <div className="flex items-center space-x-1.5 ml-1">
                                    {/* Editable Retained Float (e.g. $15, $20, $30) */}
                                    <div
                                      className="inline-flex items-center space-x-1 bg-slate-900/90 border border-slate-700/80 px-2 py-0.5 rounded-xl shadow-inner"
                                      title="Float retained in cashier cashbox for tomorrow's shift (default $20; editable to $15, $30, etc.)"
                                    >
                                      <span className="text-[10px] text-slate-400 font-semibold">Retain:</span>
                                      <div className="relative flex items-center">
                                        <span className="text-[10px] text-slate-500 font-mono mr-0.5">$</span>
                                        <input
                                          type="number"
                                          step="1"
                                          min="0"
                                          value={customRetainedFloats[row.staffId] ?? String(effectiveRetainedFloat)}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setCustomRetainedFloats((prev) => ({
                                              ...prev,
                                              [row.staffId]: val,
                                            }));
                                          }}
                                          className="w-11 text-center bg-slate-950 border border-slate-700 rounded px-1 py-0.2 text-white font-mono text-[11px] focus:border-emerald-500 focus:outline-none"
                                          placeholder="20"
                                        />
                                      </div>
                                    </div>

                                    {totalSurrenderedToday > 0 && (
                                      <span
                                        className="text-[10px] text-emerald-400 font-bold bg-emerald-950/70 border border-emerald-600/40 px-2 py-0.5 rounded-lg flex items-center space-x-1 whitespace-nowrap"
                                        title={`Already surrendered $${totalSurrenderedToday.toFixed(2)} to ${lastTarget} today`}
                                      >
                                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                        <span>Surrendered ${totalSurrenderedToday.toFixed(0)}</span>
                                      </span>
                                    )}
                                    <div className="inline-flex rounded-xl border border-slate-700 p-0.5 bg-slate-950 shadow-sm">
                                      <button
                                        type="button"
                                        disabled={!hasSurplus}
                                        onClick={() => handleExecuteHandover(row.staffId, row.staffName, rawTillCash, effectiveRetainedFloat, 'SAFE')}
                                        className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 transition shadow-sm ${
                                          hasSurplus
                                            ? 'bg-emerald-950/80 hover:bg-emerald-800 border border-emerald-600/40 text-emerald-200 cursor-pointer active:scale-95'
                                            : 'bg-slate-900 border border-slate-800 text-slate-500 cursor-not-allowed opacity-50'
                                        }`}
                                        title={
                                          hasSurplus
                                            ? `Surrender surplus cash ($${netSurplus.toFixed(2)}) directly To Branch Safe (dual-custody vault) retaining $${effectiveRetainedFloat.toFixed(2)} in cashbox`
                                            : totalSurrenderedToday > 0
                                            ? `All surplus cash ($${totalSurrenderedToday.toFixed(2)}) already surrendered`
                                            : `Till cash ($${rawTillCash.toFixed(2)}) does not exceed retained float ($${effectiveRetainedFloat.toFixed(2)})`
                                        }
                                      >
                                        <Coins className={`w-3 h-3 ${hasSurplus ? 'text-emerald-400' : 'text-slate-600'}`} />
                                        <span>To Safe</span>
                                        {hasSurplus && <span className="font-mono text-[9px] text-emerald-300 ml-0.5">${netSurplus.toFixed(0)}</span>}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!hasSurplus}
                                        onClick={() => handleExecuteHandover(row.staffId, row.staffName, rawTillCash, effectiveRetainedFloat, 'CLERK')}
                                        className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center space-x-1 transition shadow-sm ml-1 ${
                                          hasSurplus
                                            ? 'bg-indigo-950/80 hover:bg-indigo-800 border border-indigo-600/40 text-indigo-200 cursor-pointer active:scale-95'
                                            : 'bg-slate-900 border border-slate-800 text-slate-500 cursor-not-allowed opacity-50'
                                        }`}
                                        title={
                                          hasSurplus
                                            ? `Surrender surplus cash ($${netSurplus.toFixed(2)}) To Accounts Clerk (at petty cash/reconciliation desk) retaining $${effectiveRetainedFloat.toFixed(2)} in cashbox`
                                            : totalSurrenderedToday > 0
                                            ? `All surplus cash ($${totalSurrenderedToday.toFixed(2)}) already surrendered`
                                            : `Till cash ($${rawTillCash.toFixed(2)}) does not exceed retained float ($${effectiveRetainedFloat.toFixed(2)})`
                                        }
                                      >
                                        <User className={`w-3 h-3 ${hasSurplus ? 'text-indigo-400' : 'text-slate-600'}`} />
                                        <span>To Clerk</span>
                                        {hasSurplus && <span className="font-mono text-[9px] text-indigo-300 ml-0.5">${netSurplus.toFixed(0)}</span>}
                                      </button>
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>

                {/* Table Footer Totals */}
                {filteredRows.length > 0 && (
                  <tfoot className="bg-slate-950 border-t-2 border-slate-800 font-bold text-xs text-white">
                    <tr>
                      <td className="py-3 px-3.5 font-black uppercase text-slate-300">
                        Grand Total ({filteredRows.length} Staff)
                      </td>
                      <td className="py-3 px-3.5 text-right font-mono-num font-black text-sm text-indigo-300">
                        ${summaryTotals.totalExpectedCash.toFixed(2)}
                      </td>
                      <td className="py-3 px-3.5 text-right font-mono-num font-black text-sm text-emerald-300">
                        ${(summaryTotals.totalPhysicalCount ?? 0).toFixed(2)}
                      </td>
                      <td className="py-3 px-3.5 text-center font-mono-num font-black text-xs">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs ${
                            Math.abs(summaryTotals.totalVariance) < 0.01
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : summaryTotals.totalVariance < 0
                              ? 'bg-rose-500/20 text-rose-300'
                              : 'bg-orange-500/20 text-orange-300'
                          }`}
                        >
                          {summaryTotals.totalVariance >= 0
                            ? `+$${summaryTotals.totalVariance.toFixed(2)}`
                            : `-$${Math.abs(summaryTotals.totalVariance).toFixed(2)}`}
                        </span>
                      </td>
                      <td className="py-3 px-3.5 text-center text-[10px] text-slate-400">
                        {summaryTotals.countBalanced} Balanced
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>

            {/* Bottom Action Footer inside Card */}
            <div className="p-3.5 bg-slate-950/60 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center space-x-2 text-slate-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>
                  Total sales figures are calculated automatically from recorded POS sales for each salesperson on this date.
                </span>
              </div>

              <div className="flex items-center space-x-2">
                {Object.keys(salesInputs).length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      salespeople.forEach((staff) => {
                        saveAdminSalesEntry(date, staff.id, staff.name, 0, '');
                      });
                      setSalesInputs({});
                      setEditingStaffId(null);
                      setSaveSuccessBanner('Reset all salespeople to system recorded sales.');
                    }}
                    className="py-1.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold flex items-center space-x-1.5 transition text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset All Overrides</span>
                  </button>
                )}
                {Object.keys(salesInputs).length > 0 && (
                  <button
                    type="button"
                    onClick={handleSaveAllSales}
                    disabled={isSavingAll}
                    className="py-1.5 px-3.5 rounded-xl bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] hover:opacity-95 text-white font-bold flex items-center space-x-1.5 shadow-md transition"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSavingAll ? 'Saving...' : 'Save Overrides'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1b: SUPERVISOR EXPECTED CASH HANDOVER */}
      {/* ========================================================================= */}
      {activeTab === 'supervisor_handover' && (
        <div className="space-y-4 animate-fadeIn">
          <div className="bg-gradient-to-r from-amber-950/80 via-slate-900 to-slate-900 border border-amber-500/40 rounded-3xl p-5 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-white flex items-center gap-2">
                  <User className="w-5 h-5 text-amber-400" />
                  <span>Supervisor &amp; Owner Cash Custody Handover</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Formula: Expected Cash = Opening Float + Own Cash Sales + Till Lifts Collected - Expenses Paid From Cash - GRVs Paid From Cash - Owner Drawings
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {salespeople
                .filter(
                  (s) =>
                    s.role === 'Supervisor' ||
                    s.role === 'Admin' ||
                    s.role === 'OWNER' ||
                    s.role === 'SUPER_ADMIN' ||
                    isSupervisorOrAbove(s.role)
                )
                .map((sup, idx) => {
                  const summary = calculateSupervisorExpectedCash(sup.id, date);
                  return (
                    <div
                      key={`${sup.id}-${idx}`}
                      className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 shadow-md"
                    >
                      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                        <div>
                          <span className="font-black text-white text-sm block">{sup.name}</span>
                          <span className="text-[10px] text-amber-400 font-bold uppercase">{sup.role}</span>
                        </div>
                        <div className="text-right">
                          <span className="text-[10px] text-slate-400 block">Expected Handover</span>
                          <span className="text-base font-black text-amber-400 font-mono">
                            ${(Number(summary?.expectedHandoverCash) || 0).toFixed(2)}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5 text-xs">
                        <div className="flex justify-between">
                          <span className="text-slate-400">+ Own Cash Sales:</span>
                          <span className="font-mono text-emerald-400 font-bold">+${(Number(summary?.ownCashSales) || 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">+ Till Lifts Collected:</span>
                          <span className="font-mono text-blue-400 font-bold">+${(Number(summary?.tillLiftsCollected) || 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">- Expenses Paid from Cash:</span>
                          <span className="font-mono text-rose-400 font-bold">-${(Number(summary?.expensesPaidFromCash) || 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">- GRV Payments Paid from Cash:</span>
                          <span className="font-mono text-rose-400 font-bold">-${(Number(summary?.grvPaymentsPaidFromCash) || 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">- Owner Drawings / Safe:</span>
                          <span className="font-mono text-purple-400 font-bold">-${(Number(summary?.ownerDrawingsTaken) || 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-400">Shop Use (Non-Cash Meals):</span>
                          <span className="font-mono text-slate-500 font-bold">$0.00 (Non-Cash)</span>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                        <span className="text-[10px] text-slate-500">Date: {date}</span>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono text-[10px] font-bold">
                          Live Audit Ready
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: COMPANY EXPENSES LOG */}
      {/* ========================================================================= */}
      {activeTab === 'expenses' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddExpense}
            className="bg-slate-900/90 border border-slate-800 rounded-3xl p-5 shadow-xl space-y-4 animate-scaleUp"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center space-x-2">
                <PlusCircle className="w-4 h-4 text-[#FF8A00]" />
                <span>Record Operational Expense & Sync to Sheet "Expenses"</span>
              </h3>
              <span className="text-xs text-slate-400">
                Admin: <strong className="text-slate-200">{currentUser.name}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Amount */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1">
                  Amount ($) *
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500">
                    <DollarSign className="w-4 h-4" />
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full pl-9 pr-3.5 py-2.5 bg-slate-950 border border-slate-700 focus:border-[#6A4DFF] rounded-2xl text-base font-bold text-white font-mono-num outline-none"
                    required
                  />
                </div>
              </div>

              {/* Category */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1">
                  Expense Category
                </label>
                <select
                  value={expenseCategory}
                  onChange={(e) => setExpenseCategory(e.target.value)}
                  className="w-full py-2.5 px-3 bg-slate-950 border border-slate-700 focus:border-[#6A4DFF] rounded-2xl text-xs font-semibold text-white outline-none cursor-pointer"
                >
                  {EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Description */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1">
                Description *
              </label>
              <input
                type="text"
                value={expenseDesc}
                onChange={(e) => setExpenseDesc(e.target.value)}
                placeholder="e.g. 20 Litres diesel for delivery vehicle, shop cleaning detergents..."
                className="w-full py-2.5 px-3.5 bg-slate-950 border border-slate-700 focus:border-[#6A4DFF] rounded-2xl text-xs text-white placeholder-slate-500 outline-none"
                required
              />
            </div>

            {/* Vendor & Payment Method */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1">
                  Vendor / Payee Name (Or Select Customer)
                </label>
                {linkedCustomer ? (
                  <div className="flex items-center justify-between p-2 rounded-xl bg-purple-950/60 border border-purple-800 text-xs">
                    <span className="text-purple-200 font-bold">{linkedCustomer.name} ({linkedCustomer.customerId})</span>
                    <button
                      type="button"
                      onClick={() => setLinkedCustomer(null)}
                      className="text-[10px] text-rose-400 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                ) : (
                  <div className="flex space-x-1.5">
                    <input
                      type="text"
                      value={expenseVendor}
                      onChange={(e) => setExpenseVendor(e.target.value)}
                      placeholder="e.g. TotalEnergies Samora"
                      className="flex-1 py-2 px-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setIsCustomerModalOpen(true)}
                      className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold border border-slate-700 shrink-0"
                    >
                      Select Customer
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-300 mb-1">
                  Paid Via
                </label>
                <select
                  value={expensePayMethod}
                  onChange={(e) => setExpensePayMethod(e.target.value as any)}
                  className="w-full py-2 px-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white outline-none cursor-pointer"
                >
                  <option value="Cash">Cash (Deducts from Cash Drawer & CashLog)</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Card">Card / POS</option>
                  <option value="EcoCash/Mobile">EcoCash / Mobile Money</option>
                </select>
              </div>
            </div>

            <div className="pt-2 flex items-center space-x-3">
              <button
                type="button"
                onClick={() => setActiveTab('balancing')}
                className="flex-1 py-2.5 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs transition"
              >
                Cancel
              </button>
              <button
                id="btn-save-expense"
                type="submit"
                className="flex-1 py-2.5 px-4 rounded-2xl bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] hover:opacity-95 text-white font-bold text-xs shadow-lg transition"
              >
                Record to Sheet "Expenses"
              </button>
            </div>
          </form>

          {/* Expenses List */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-5 shadow-lg space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Expenses History ({expenses.length})
              </h3>
              <button
                type="button"
                onClick={() => downloadCsvFile('Expenses')}
                className="text-xs text-[#FF8A00] font-bold flex items-center space-x-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            </div>

            {expenses.length === 0 ? (
              <p className="text-center py-6 text-xs text-slate-500">No company expenses recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {expenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="p-3 rounded-2xl bg-slate-950/60 border border-slate-800 flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-bold text-white">{exp.description}</span>
                      <div className="text-slate-400 flex items-center space-x-2 mt-0.5 text-[11px]">
                        <span className="text-purple-300">{exp.category}</span>
                        <span>•</span>
                        <span>{exp.date}</span>
                        <span>•</span>
                        <span>by {exp.staffName}</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="font-bold font-mono-num text-rose-400 text-sm">
                        -${(Number(exp.amount) || 0).toFixed(2)}
                      </span>
                      <span className="block text-[10px] text-slate-500">{exp.paymentMethod}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: AUDIT ARCHIVE */}
      {/* ========================================================================= */}
      {activeTab === 'history' && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-5 shadow-lg space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Salesperson Cash Balancing Archive
              </h3>
              <p className="text-xs text-slate-400">
                Historical records of total sales, Form 2 & Form 3 nets, and variance outcomes
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="text-xs text-[#FF8A00] font-bold flex items-center space-x-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Balancing Sheet</span>
            </button>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 text-xs space-y-2">
            <span className="font-bold text-slate-200">Historical Date Reconciliations:</span>
            <p className="text-slate-400">
              Select any date from the top date picker (e.g. {date}) to immediately view or modify the full cash balancing sheet for all salespeople on that day.
            </p>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* CASHIER SHIFT REPORT & AUDIT DRILL-DOWN MODAL */}
      {/* ========================================================================= */}
      {selectedAuditData && (
        <Suspense fallback={null}>
          <CashierShiftReportModal
            report={selectedAuditData.reportData}
            auditData={selectedAuditData}
            date={date}
            onClose={() => setAuditStaffId(null)}
          />
        </Suspense>
      )}

      {/* Customer search modal */}
      <CustomerSearchModal
        isOpen={isCustomerModalOpen}
        onClose={() => setIsCustomerModalOpen(false)}
        onSelectCustomer={(c) => setLinkedCustomer(c)}
        currentUser={currentUser}
      />

      {/* End of Day (EOD) Encrypted Database Backup Modal */}
      {showEodBackupModal && (
        <Suspense fallback={null}>
          <DatabaseBackupModal
            isOpen={showEodBackupModal}
            onClose={() => setShowEodBackupModal(false)}
            defaultType="EOD_HANDOVER"
            staffName={currentUser.name}
          />
        </Suspense>
      )}

      {/* Database Restore Modal for Supervisor to Upload Owner Master Update */}
      {showRestoreModal && (
        <Suspense fallback={null}>
          <DatabaseRestoreModal
            isOpen={showRestoreModal}
            onClose={() => setShowRestoreModal(false)}
            defaultMode="master_only"
            onRestoreSuccess={() => {
              window.location.reload();
            }}
          />
        </Suspense>
      )}

      {/* Electronic Settlements Modal (EcoCash & ZiG Swipe Dual Verification) */}
      <AppModal
        isOpen={showElectronicModal}
        onClose={() => setShowElectronicModal(false)}
        title="Electronic Settlements & Bank Sweep"
        subtitle="Verify EcoCash & ZiG settlements before EOD dual-custody bank transfer"
        headerIcon={<CreditCard className="w-5 h-5 text-indigo-400" />}
        maxWidthClass="max-w-lg"
        modalId="form4_electronic_settlements_modal"
        panelClassName="border-indigo-500/40"
        bodyClassName="p-5 sm:p-6"
        footer={
          <div className="flex justify-end space-x-2 w-full">
            <button
              type="button"
              onClick={() => setShowElectronicModal(false)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveElectronicSettlement}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-emerald-600 hover:opacity-95 text-white text-xs font-bold shadow-md flex items-center space-x-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Confirm &amp; Credit Dual Custody</span>
            </button>
          </div>
        }
      >

            <div className="space-y-4 text-xs">
              {/* EcoCash Verification Box (Dual Currency: Base USD + Original EcoCash) */}
              <div className="p-3.5 rounded-2xl bg-slate-950 border border-blue-500/30 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center space-x-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
                    <span className="font-bold text-white text-xs">EcoCash Merchant Account</span>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <span className="text-slate-400">System: </span>
                    <strong className="text-blue-400">${summaryTotals.totalEcocashSales.toFixed(2)}</strong>
                    <span className="text-slate-500"> · </span>
                    <strong className="text-blue-300">
                      {(dayNativeElectronicTotals.ecocashNative || Math.round(summaryTotals.totalEcocashSales * ecocashFxRate * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} EcoCash
                    </strong>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Base USD ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={ecocashSettledAmount}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEcocashSettledAmount(val);
                        const num = parseFloat(val);
                        if (!isNaN(num)) {
                          setEcocashNativeInput(String(Math.round(num * ecocashFxRate * 100) / 100));
                        } else if (val === '') {
                          setEcocashNativeInput('');
                        }
                      }}
                      placeholder={summaryTotals.totalEcocashSales.toFixed(2)}
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono-num font-bold focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-blue-300 mb-1">
                      Original EcoCash {ecocashFxRate !== 1 ? `(1 USD = ${ecocashFxRate})` : ''}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={ecocashNativeInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEcocashNativeInput(val);
                        const num = parseFloat(val);
                        if (!isNaN(num) && ecocashFxRate > 0) {
                          setEcocashSettledAmount(String(Math.round((num / ecocashFxRate) * 100) / 100));
                        } else if (val === '') {
                          setEcocashSettledAmount('');
                        }
                      }}
                      placeholder={String(dayNativeElectronicTotals.ecocashNative || Math.round(summaryTotals.totalEcocashSales * ecocashFxRate * 100) / 100)}
                      className="w-full px-3 py-1.5 bg-slate-900 border border-blue-500/40 rounded-xl text-blue-200 font-mono-num font-bold focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Merchant Batch Ref</label>
                    <input
                      type="text"
                      value={ecocashBatchInput}
                      onChange={(e) => setEcocashBatchInput(e.target.value)}
                      placeholder="e.g. EC-BATCH-98124"
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* ZiG Swipe Verification Box (Dual Currency: Base USD + Original ZiG) */}
              <div className="p-3.5 rounded-2xl bg-slate-950 border border-amber-500/30 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center space-x-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                    <span className="font-bold text-white text-xs">ZiG Bank / POS Swipe Settlement</span>
                  </div>
                  <div className="text-right font-mono text-[11px]">
                    <span className="text-slate-400">System: </span>
                    <strong className="text-amber-400">${summaryTotals.totalZigSales.toFixed(2)}</strong>
                    <span className="text-slate-500"> · </span>
                    <strong className="text-amber-300">
                      {(dayNativeElectronicTotals.zigNative || Math.round(summaryTotals.totalZigSales * zigFxRate * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ZiG
                    </strong>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Base USD ($)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={zigSettledAmount}
                      onChange={(e) => {
                        const val = e.target.value;
                        setZigSettledAmount(val);
                        const num = parseFloat(val);
                        if (!isNaN(num)) {
                          setZigNativeInput(String(Math.round(num * zigFxRate * 100) / 100));
                        } else if (val === '') {
                          setZigNativeInput('');
                        }
                      }}
                      placeholder={summaryTotals.totalZigSales.toFixed(2)}
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono-num font-bold focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-amber-300 mb-1">
                      Original ZiG {zigFxRate !== 1 ? `(1 USD = ${zigFxRate})` : ''}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={zigNativeInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setZigNativeInput(val);
                        const num = parseFloat(val);
                        if (!isNaN(num) && zigFxRate > 0) {
                          setZigSettledAmount(String(Math.round((num / zigFxRate) * 100) / 100));
                        } else if (val === '') {
                          setZigSettledAmount('');
                        }
                      }}
                      placeholder={String(dayNativeElectronicTotals.zigNative || Math.round(summaryTotals.totalZigSales * zigFxRate * 100) / 100)}
                      className="w-full px-3 py-1.5 bg-slate-900 border border-amber-500/40 rounded-xl text-amber-200 font-mono-num font-bold focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">POS Batch / Audit Ref</label>
                    <input
                      type="text"
                      value={zigBatchInput}
                      onChange={(e) => setZigBatchInput(e.target.value)}
                      placeholder="e.g. ZIG-SWIPE-0041"
                      className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                </div>
              </div>

              {/* Dual-Custody Auto-Credit Notice */}
              <div className="p-3 rounded-2xl bg-emerald-950/30 border border-emerald-500/30 flex items-start space-x-2.5">
                <Building2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-bold text-emerald-300 text-xs">Direct Dual-Custody Settlement Feed</div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Confirming here immediately credits your <strong>EcoCash Merchant Account</strong> and <strong>ZiG Bank / Swipe Account</strong> in Dual Custody (Branch Safe &amp; HQ Safe) in both Base USD and native mobile money, and syncs across devices.
                  </p>
                </div>
              </div>
            </div>

      </AppModal>

      {/* End of Day (Z-Report) Wizard & Closure Modal */}
      <AppModal
        isOpen={showEodWizardModal}
        onClose={() => setShowEodWizardModal(false)}
        title="End-of-Day (Z-Report) Closure"
        subtitle={`Date: ${date} • Branch: ${currentUser?.branchName || 'Main Store'}`}
        headerIcon={<ShieldCheck className="w-5 h-5 text-emerald-400" />}
        maxWidthClass="max-w-2xl"
        modalId="form4_eod_wizard_modal"
        panelClassName="border-emerald-500/40"
        bodyClassName="p-0 flex flex-col"
      >

            {/* Stepper Tabs */}
            <div className="px-5 py-2.5 bg-slate-950/40 border-b border-slate-800 flex items-center justify-between text-xs">
              <div className="flex items-center space-x-4">
                <div className={`flex items-center space-x-1.5 font-bold ${eodStep === 1 ? 'text-emerald-400' : 'text-slate-500'}`}>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${eodStep === 1 ? 'bg-emerald-500 text-slate-950 font-black' : 'bg-slate-800 text-slate-400'}`}>1</span>
                  <span>Pre-Flight Controls</span>
                </div>
                <div className={`flex items-center space-x-1.5 font-bold ${eodStep === 2 ? 'text-emerald-400' : 'text-slate-500'}`}>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${eodStep === 2 ? 'bg-emerald-500 text-slate-950 font-black' : 'bg-slate-800 text-slate-400'}`}>2</span>
                  <span>Z-Report & Dual Custody</span>
                </div>
                <div className={`flex items-center space-x-1.5 font-bold ${eodStep === 3 ? 'text-emerald-400' : 'text-slate-500'}`}>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${eodStep === 3 ? 'bg-emerald-500 text-slate-950 font-black' : 'bg-slate-800 text-slate-400'}`}>3</span>
                  <span>Audit Certificate</span>
                </div>
              </div>
            </div>

            {/* Step Body */}
            <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
              {/* STEP 1: PRE-FLIGHT AUDIT CHECKLIST */}
              {eodStep === 1 && (
                <div className="space-y-3.5">
                  <p className="text-slate-300 leading-relaxed">
                    Accounting standards require all operational controls, supervisor approvals, and physical count reconciliations to pass before locking the business day ledger.
                  </p>

                  <div className="space-y-2">
                    {/* Control 1: Supervisor Approvals Gatekeeper */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                      pendingApprovals.totalCount === 0
                        ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                        : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                    }`}>
                      <div className="flex items-center space-x-3">
                        {pendingApprovals.totalCount === 0 ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
                        )}
                        <div>
                          <div className="font-bold text-white text-xs">Supervisor Authorization Gatekeeper</div>
                          <div className="text-[11px] text-slate-300">
                            Direct GRVs ({pendingApprovals.directGrvs.length}), Expenses ({pendingApprovals.expenses.length}), Shop Use ({pendingApprovals.shopUse.length}), Mobile Money ({pendingApprovals.mobileMoney.length})
                          </div>
                        </div>
                      </div>
                      <span className={`font-mono font-bold text-xs px-2 py-0.5 rounded-full ${
                        pendingApprovals.totalCount === 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/30 text-rose-300'
                      }`}>
                        {pendingApprovals.totalCount === 0 ? 'Passed (0 Pending)' : `BLOCKED (${pendingApprovals.totalCount} Pending)`}
                      </span>
                    </div>

                    {/* Control 2: Till Cash Physical Counts */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                      preCloseReadiness.uncountedActiveCashiers.length === 0
                        ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                        : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                    }`}>
                      <div className="flex items-center space-x-3">
                        <Coins className={`w-5 h-5 shrink-0 ${preCloseReadiness.uncountedActiveCashiers.length === 0 ? 'text-emerald-400' : 'text-amber-400'}`} />
                        <div>
                          <div className="font-bold text-white text-xs">Physical Till Drawer Counts (Form 1)</div>
                          <div className="text-[11px] text-slate-300">
                            Counted: ${summaryTotals.totalPhysicalCount != null && Number.isFinite(Number(summaryTotals.totalPhysicalCount)) ? Number(summaryTotals.totalPhysicalCount).toFixed(2) : '0.00'} | Variance: ${(Number(summaryTotals.totalVariance) || 0).toFixed(2)}
                            {preCloseReadiness.uncountedActiveCashiers.length > 0 && (
                              <span className="block text-amber-300 font-semibold mt-0.5">
                                Uncounted active tills: {preCloseReadiness.uncountedActiveCashiers.map((c) => c.staffName).join(', ')}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className={`font-mono font-bold text-xs px-2 py-0.5 rounded-full ${
                        preCloseReadiness.uncountedActiveCashiers.length === 0
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/30 text-amber-200'
                      }`}>
                        {preCloseReadiness.uncountedActiveCashiers.length === 0
                          ? 'All Tills Counted'
                          : `${preCloseReadiness.uncountedActiveCashiers.length} Uncounted`}
                      </span>
                    </div>

                    {/* Control 3: Electronic Settlements */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                      preCloseReadiness.unverifiedMobileCount === 0 && (isElectronicSettled || (summaryTotals.totalEcocashSales === 0 && summaryTotals.totalZigSales === 0))
                        ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                        : preCloseReadiness.unverifiedMobileCount > 0
                        ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                        : 'bg-indigo-950/30 border-indigo-500/40 text-indigo-200'
                    }`}>
                      <div className="flex items-center space-x-3">
                        <CreditCard className="w-5 h-5 text-indigo-400 shrink-0" />
                        <div>
                          <div className="font-bold text-white text-xs">Mobile Money &amp; Electronic Settlement</div>
                          <div className="text-[11px] text-slate-300 font-mono">
                            EcoCash: ${summaryTotals.totalEcocashSales.toFixed(2)} ({(dayNativeElectronicTotals.ecocashNative || Math.round(summaryTotals.totalEcocashSales * ecocashFxRate * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} EcoCash) · ZiG: ${summaryTotals.totalZigSales.toFixed(2)} ({(dayNativeElectronicTotals.zigNative || Math.round(summaryTotals.totalZigSales * zigFxRate * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ZiG)
                          </div>
                        </div>
                      </div>
                      <span className={`font-mono font-bold text-xs px-2 py-0.5 rounded-full ${
                        preCloseReadiness.unverifiedMobileCount > 0
                          ? 'bg-rose-500/30 text-rose-200'
                          : 'bg-indigo-500/20 text-indigo-300'
                      }`}>
                        {preCloseReadiness.unverifiedMobileCount > 0
                          ? `${preCloseReadiness.unverifiedMobileCount} Unverified POP`
                          : isElectronicSettled
                          ? 'Settled & Verified'
                          : 'Ready for Sweep'}
                      </span>
                    </div>

                    {/* Control 4: Safe Vault Sweeps */}
                    <div className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                      preCloseReadiness.unsweptSurplus <= 0
                        ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                        : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                    }`}>
                      <div className="flex items-center space-x-3">
                        <Lock className="w-5 h-5 text-amber-400 shrink-0" />
                        <div>
                          <div className="font-bold text-white text-xs">Safe Vault Cash Sweep</div>
                          <div className="text-[11px] text-slate-300">
                            Surplus above retained float swept into Branch Safe vault &amp; next-day floats booked
                          </div>
                        </div>
                      </div>
                      <span className={`font-mono font-bold text-xs px-2 py-0.5 rounded-full ${
                        preCloseReadiness.unsweptSurplus <= 0
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/30 text-amber-200'
                      }`}>
                        {preCloseReadiness.unsweptSurplus > 0 ? `$${preCloseReadiness.unsweptSurplus.toFixed(2)} unswept` : 'Swept / Zero Surplus'}
                      </span>
                    </div>
                  </div>

                  {preCloseReadiness.hasAnyGateFailure && (
                    <div className="p-3.5 rounded-2xl bg-rose-950/60 border border-rose-500/40 text-rose-200 space-y-2.5">
                      <div className="flex items-start space-x-2">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        <div className="text-[11px] leading-relaxed">
                          <strong>Pre-Close Readiness Gate Active:</strong>{' '}
                          Resolve pending approvals, uncounted active tills, or unswept surplus cash before locking {date}.
                        </div>
                      </div>
                      {isManagerOrOwnerRole && (
                        <div className="pt-2 border-t border-rose-500/30 space-y-2">
                          <label className="flex items-center space-x-2 cursor-pointer text-[11px] font-bold text-amber-200">
                            <input
                              type="checkbox"
                              checked={allowPreCloseOverride}
                              onChange={(e) => setAllowPreCloseOverride(e.target.checked)}
                              className="rounded border-rose-400 bg-slate-900"
                            />
                            <span>Owner / Manager Audited Override (log reason and proceed)</span>
                          </label>
                          {allowPreCloseOverride && (
                            <input
                              type="text"
                              value={preCloseOverrideReason}
                              onChange={(e) => setPreCloseOverrideReason(e.target.value)}
                              placeholder="Mandatory audit reason (min 5 chars, e.g. Cashier absent, safe sweep scheduled morning)..."
                              className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-amber-500/50 text-white text-xs"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 2: STORE MASTER Z-REPORT & DUAL CUSTODY */}
              {eodStep === 2 && (
                <div className="space-y-4">
                  {/* Master Z-Report Summary Table */}
                  <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                      <span className="font-bold text-white text-xs uppercase tracking-wider">Store Master Z-Report • Financial Ledger</span>
                      <span className="font-mono text-[10px] text-slate-400">BRANCH: {currentUser?.branchId || 'BR-MAIN'}</span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">Gross Sales</div>
                        <div className="text-sm font-black text-white font-mono-num">${summaryTotals.totalSales.toFixed(2)}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">Cash Sales (USD)</div>
                        <div className="text-sm font-black text-emerald-400 font-mono-num">${summaryTotals.totalCashSales.toFixed(2)}</div>
                      </div>
                      <div className="p-2 rounded-xl bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">EcoCash Sales</div>
                        <div className="text-sm font-black text-blue-400 font-mono-num">${summaryTotals.totalEcocashSales.toFixed(2)}</div>
                        <div className="text-[10px] font-mono text-blue-300/80">
                          {(dayNativeElectronicTotals.ecocashNative || Math.round(summaryTotals.totalEcocashSales * ecocashFxRate * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} EcoCash
                        </div>
                      </div>
                      <div className="p-2 rounded-xl bg-slate-900 border border-slate-800">
                        <div className="text-[10px] text-slate-400">ZiG Swipe Sales</div>
                        <div className="text-sm font-black text-amber-400 font-mono-num">${summaryTotals.totalZigSales.toFixed(2)}</div>
                        <div className="text-[10px] font-mono text-amber-300/80">
                          {(dayNativeElectronicTotals.zigNative || Math.round(summaryTotals.totalZigSales * zigFxRate * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })} ZiG
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1">
                      <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
                        <div className="text-slate-400 text-[10px]">Till Cash Deductions</div>
                        <div className="flex justify-between font-mono-num">
                          <span>Direct GRVs:</span>
                          <span className="text-rose-400 font-bold">${summaryTotals.totalDirectProcurements.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between font-mono-num">
                          <span>Expenses:</span>
                          <span className="text-rose-400 font-bold">${summaryTotals.totalExpenses.toFixed(2)}</span>
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 space-y-1">
                        <div className="text-slate-400 text-[10px]">Till Cash Position</div>
                        <div className="flex justify-between font-mono-num">
                          <span>Expected Cash:</span>
                          <span className="text-white font-bold">${summaryTotals.totalExpectedCash.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between font-mono-num">
                          <span>Physical Count:</span>
                          <span className="text-emerald-400 font-bold">${(summaryTotals.totalPhysicalCount ?? 0).toFixed(2)}</span>
                        </div>
                      </div>

                      <div className={`p-2.5 rounded-xl border space-y-1 ${
                        Math.abs(summaryTotals.totalVariance) < 0.01
                          ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                          : 'bg-rose-950/30 border-rose-500/40 text-rose-200'
                      }`}>
                        <div className="text-[10px] font-bold">Register Variance</div>
                        <div className="text-base font-black font-mono-num">
                          {summaryTotals.totalVariance >= 0 ? `+$${summaryTotals.totalVariance.toFixed(2)}` : `-$${Math.abs(summaryTotals.totalVariance).toFixed(2)}`}
                        </div>
                        <div className="text-[10px]">
                          {Math.abs(summaryTotals.totalVariance) < 0.01 ? 'Perfect Zero Variance' : 'Variance Audit Logged'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Authorization Section: Configurable Single vs Dual Mode */}
                  <div className="p-4 rounded-2xl bg-indigo-950/40 border border-indigo-500/30 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-indigo-500/20 pb-2">
                      <div className="flex items-center space-x-2 text-indigo-300 font-bold text-xs">
                        {eodVerificationMode === 'DUAL' ? (
                          <Lock className="w-4 h-4 text-indigo-400" />
                        ) : (
                          <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        )}
                        <span>
                          {eodVerificationMode === 'DUAL'
                            ? 'Dual-Custody Authorization (Supervisor + Manager)'
                            : 'Single Authorized Sign-off (Supervisor / Manager)'}
                        </span>
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                          eodVerificationMode === 'DUAL' ? 'bg-indigo-500/20 text-indigo-300' : 'bg-emerald-500/20 text-emerald-300'
                        }`}>
                          {eodVerificationMode === 'DUAL' ? 'Dual Mode' : 'Single (Default)'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const nextMode = eodVerificationMode === 'SINGLE' ? 'DUAL' : 'SINGLE';
                          setEodVerificationMode(nextMode);
                          saveCompanyBranchSettings({ eodVerificationMode: nextMode });
                        }}
                        className="text-[11px] font-bold text-indigo-200 hover:text-white px-2.5 py-1 rounded-xl bg-indigo-900/80 hover:bg-indigo-800 border border-indigo-600/50 transition cursor-pointer self-start sm:self-auto"
                      >
                        {eodVerificationMode === 'DUAL' ? 'Switch to Single Sign-off' : 'Switch to Dual-Custody'}
                      </button>
                    </div>

                    {eodVerificationMode === 'DUAL' ? (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">Supervisor Custodian</label>
                            <input
                              type="text"
                              disabled
                              value={`${currentUser.name} (${currentUser.role})`}
                              className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-bold opacity-80"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">Manager / Owner Name</label>
                            <input
                              type="text"
                              value={eodManagerName}
                              onChange={(e) => setEodManagerName(e.target.value)}
                              placeholder="e.g. Store Manager / Owner"
                              className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">Manager / Owner Dual-Custody PIN *</label>
                            <input
                              type="password"
                              value={eodManagerPin}
                              onChange={(e) => {
                                setEodManagerPin(e.target.value);
                                setEodErrorMessage(null);
                              }}
                              placeholder="Enter Manager/Owner PIN..."
                              className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono text-sm focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">EOD Closure Notes & Observations</label>
                            <input
                              type="text"
                              value={eodNotes}
                              onChange={(e) => setEodNotes(e.target.value)}
                              placeholder="e.g. Regular shift closure, all floats counted and locked."
                              className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white text-xs"
                            />
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">Authorized Staff Sign-off</label>
                            <input
                              type="text"
                              disabled
                              value={`${currentUser.name} (${currentUser.role})`}
                              className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-bold opacity-80"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] text-slate-400 mb-1">Authorized Staff PIN *</label>
                            <input
                              type="password"
                              value={eodSupervisorPin}
                              onChange={(e) => {
                                setEodSupervisorPin(e.target.value);
                                setEodErrorMessage(null);
                              }}
                              placeholder="Enter your staff PIN..."
                              className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white font-mono text-sm focus:ring-2 focus:ring-emerald-500"
                            />
                          </div>
                        </div>

                        <div className="pt-1">
                          <label className="block text-[11px] text-slate-400 mb-1">EOD Closure Notes & Observations</label>
                          <input
                            type="text"
                            value={eodNotes}
                            onChange={(e) => setEodNotes(e.target.value)}
                            placeholder="e.g. Shift closed smoothly, all registers reconciled."
                            className="w-full px-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-white text-xs"
                          />
                        </div>
                      </>
                    )}

                    {eodErrorMessage && (
                      <div className="p-2.5 rounded-xl bg-rose-950/80 border border-rose-500/40 text-rose-300 text-xs font-bold">
                        {eodErrorMessage}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* STEP 3: AUDIT CERTIFICATE & BACKUP SUMMARY */}
              {eodStep === 3 && (
                <div className="space-y-4 text-center py-2">
                  <div className="w-14 h-14 rounded-3xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/20">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>

                  <div>
                    <h4 className="text-lg font-black text-white">Business Day Closed & Locked</h4>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Master Z-Report finalized under {eodVerificationMode === 'DUAL' ? 'dual-custody' : 'authorized sign-off'}. Day-lock released for subsequent trading.
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 text-left space-y-2 text-xs">
                    <div className="flex justify-between py-1 border-b border-slate-800/80">
                      <span className="text-slate-400">Z-Report Number:</span>
                      <span className="font-mono font-black text-indigo-300">{completedEodRecord?.zReportNumber || closedDay?.zReportNumber || 'Z-0001'}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-800/80">
                      <span className="text-slate-400">Closure Reference:</span>
                      <span className="font-mono font-bold text-white">{completedEodRecord?.id || closedDay?.id || `EOD-${date}`}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-800/80">
                      <span className="text-slate-400">Active Trading Day Rolled To:</span>
                      <span className="font-mono font-black text-emerald-400">{completedEodRecord?.nextBusinessDate || closedDay?.nextBusinessDate || addDaysToDateString(date, 1)}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-800/80">
                      <span className="text-slate-400">Closed At:</span>
                      <span className="text-white">{new Date(completedEodRecord?.closedAt || closedDay?.closedAt || Date.now()).toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-800/80">
                      <span className="text-slate-400">Supervisor Sign-off:</span>
                      <span className="text-emerald-400 font-bold">{completedEodRecord?.closedBySupervisorName || closedDay?.closedBySupervisorName || currentUser.name}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-800/80">
                      <span className="text-slate-400">Manager Sign-off:</span>
                      <span className="text-indigo-400 font-bold">{completedEodRecord?.closedByManagerName || closedDay?.closedByManagerName || 'Manager'}</span>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-slate-400">Automatic Backup:</span>
                      <span className="font-mono text-[11px] text-amber-300">{completedEodRecord?.backupFileName || closedDay?.backupFileName || 'EOD_BACKUP_AUTO.json'}</span>
                    </div>
                  </div>

                  <div className="p-3 rounded-2xl bg-emerald-950/40 border border-emerald-500/30 text-emerald-200 text-xs text-left flex items-start space-x-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <strong>Auto-Rolled &amp; Synced:</strong> Business day {date} is sealed, all devices on the Local Hub have rolled to{' '}
                      <strong className="font-mono text-white">{completedEodRecord?.nextBusinessDate || closedDay?.nextBusinessDate || addDaysToDateString(date, 1)}</strong>, and an encrypted backup snapshot was downloaded.
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-2 flex-wrap">
              {eodStep === 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowEodWizardModal(false)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs hover:bg-slate-700"
                  >
                    Cancel
                  </button>
                  <div className="flex items-center space-x-2">
                    {pendingApprovals.totalCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowEodWizardModal(false);
                          setShowApprovalsDrawer(true);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center space-x-1.5 shadow-md"
                      >
                        <span>Review {pendingApprovals.totalCount} Approvals</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!canProceedEodStep1}
                      onClick={() => setEodStep(2)}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center space-x-1.5 shadow-md"
                    >
                      <span>{canProceedWithOverride && preCloseReadiness.hasAnyGateFailure ? 'Proceed with Audit Override →' : 'Proceed to Z-Report Summary →'}</span>
                    </button>
                  </div>
                </>
              )}

              {eodStep === 2 && (
                <>
                  <button
                    type="button"
                    onClick={() => setEodStep(1)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-bold text-xs hover:bg-slate-700"
                  >
                    ← Back to Controls
                  </button>
                  <button
                    type="button"
                    disabled={isClosingEod}
                    onClick={handleExecuteEodClosure}
                    className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 via-indigo-600 to-purple-600 hover:opacity-95 text-white font-black text-xs flex items-center space-x-2 shadow-lg disabled:opacity-50"
                  >
                    <Lock className="w-4 h-4" />
                    <span>{isClosingEod ? 'Locking Business Day...' : 'Authorize & Lock Business Day (Z-Report)'}</span>
                  </button>
                </>
              )}

              {eodStep === 3 && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      const { databaseBackupService } = await import('../../services/databaseBackupService');
                      const payload = await databaseBackupService.generateDatabasePayload('EOD_HANDOVER');
                      const contentStr = JSON.stringify(payload, null, 2);
                      databaseBackupService.downloadBackupFileToDevice(
                        completedEodRecord?.backupFileName || closedDay?.backupFileName || `EOD_BACKUP_${date}.json`,
                        contentStr
                      );
                    }}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center space-x-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-amber-400" />
                    <span>Re-download Backup File</span>
                  </button>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs flex items-center space-x-1.5"
                    >
                      <Printer className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Print Z-Report</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const rolledDate = completedEodRecord?.nextBusinessDate || closedDay?.nextBusinessDate || addDaysToDateString(date, 1);
                        setShowEodWizardModal(false);
                        setDate(rolledDate);
                      }}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md"
                    >
                      Open {completedEodRecord?.nextBusinessDate || closedDay?.nextBusinessDate || addDaysToDateString(date, 1)}
                    </button>
                  </div>
                </>
              )}
            </div>
      </AppModal>

      {/* Owner-Only Reopen Closed Business Day Modal */}
      <AppModal
        isOpen={showReopenModal}
        onClose={() => setShowReopenModal(false)}
        title={`Reopen Sealed Business Day (${date})`}
        headerIcon={<RotateCcw className="w-4 h-4 text-rose-400" />}
        maxWidthClass="max-w-md"
        modalId="form4_reopen_day_modal"
        panelClassName="border-rose-500/40"
        bodyClassName="p-5 sm:p-6 space-y-4"
        footer={
          <div className="flex justify-end space-x-2 w-full">
            <button
              type="button"
              onClick={() => setShowReopenModal(false)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmReopenDay}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-md"
            >
              Confirm &amp; Reopen Day
            </button>
          </div>
        }
      >
        <p className="text-xs text-slate-300 leading-relaxed">
          Reopening <strong className="text-white">{date}</strong> ({closedDay?.zReportNumber || closedDay?.id}) unlocks Forms 1–4 for corrections and reverts the active trading day until re-closed. Every reopen is permanently recorded in the Audit Log.
        </p>
        <div className="space-y-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Owner / Admin PIN *</label>
            <input
              type="password"
              value={reopenPin}
              onChange={(e) => {
                setReopenPin(e.target.value);
                setReopenError(null);
              }}
              placeholder="Enter your Owner PIN..."
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white font-mono text-xs focus:ring-2 focus:ring-rose-500"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Mandatory Audit Reason *</label>
            <input
              type="text"
              value={reopenReason}
              onChange={(e) => {
                setReopenReason(e.target.value);
                setReopenError(null);
              }}
              placeholder="e.g. Missed late EcoCash receipt correction..."
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white text-xs focus:ring-2 focus:ring-rose-500"
            />
          </div>
          {reopenError && (
            <div className="p-2.5 rounded-xl bg-rose-950/80 border border-rose-500/40 text-rose-300 text-xs font-bold">
              {reopenError}
            </div>
          )}
        </div>
      </AppModal>
        </>
      )}

      {/* Form 4 Dedicated Password Configuration Modal */}
      <AppModal
        isOpen={showPasswordSetupModal}
        onClose={() => setShowPasswordSetupModal(false)}
        title="Form 4 Audit Password"
        headerIcon={<KeyRound className="w-4 h-4 text-purple-400" />}
        maxWidthClass="max-w-sm"
        modalId="form4_audit_password_modal"
        panelClassName="border-purple-500/40"
        bodyClassName="p-5 sm:p-6 space-y-4"
        footer={
          <div className="flex justify-end space-x-2 w-full">
            <button
              type="button"
              onClick={() => setShowPasswordSetupModal(false)}
              className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-bold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                saveCompanyBranchSettings({ form4AuditPassword: newPasswordInput.trim() });
                setShowPasswordSetupModal(false);
                alert('Form 4 Audit Password updated successfully!');
              }}
              className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold"
            >
              Save Password
            </button>
          </div>
        }
      >
        <p className="text-xs text-slate-400">
          Set a dedicated password for End-of-Day Shift Balancing (Z-Report). Leave empty to allow any authorized manager to unlock via PIN.
        </p>
        <div>
          <input
            type="password"
            value={newPasswordInput}
            onChange={(e) => setNewPasswordInput(e.target.value)}
            placeholder="Enter new audit password..."
            className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white text-xs focus:ring-2 focus:ring-purple-500"
          />
        </div>
      </AppModal>
    </div>
  );
};
