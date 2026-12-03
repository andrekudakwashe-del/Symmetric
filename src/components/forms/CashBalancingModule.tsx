import React, { useState, useEffect, Suspense, lazy } from 'react';
import { Salesperson, ActiveTab } from '../../types';
import {
  isSupervisorOrAbove,
  getActiveBusinessDate,
  getTodayDateString,
  getCurrentBranchId,
} from '../../db/roomDatabase';
import { useModalBackHandler } from '../../hooks/useModalBackHandler';

type CashBalancingSubTab =
  | 'form1'
  | 'form2'
  | 'form3'
  | 'form4'
  | 'where_is_my_money'
  | 'custody_vouchers'
  | 'hq_command';

const Form1CashCount = lazy(() =>
  import('./Form1CashCount').then((m) => ({ default: m.Form1CashCount }))
);
const Form2CashLog = lazy(() =>
  import('./Form2CashLog').then((m) => ({ default: m.Form2CashLog }))
);
const Form3SalesEntry = lazy(() =>
  import('./Form3SalesEntry').then((m) => ({ default: m.Form3SalesEntry }))
);
const Form4Reconciliation = lazy(() =>
  import('./Form4Reconciliation').then((m) => ({ default: m.Form4Reconciliation }))
);
const WhereIsMyMoneyView = lazy(() =>
  import('./WhereIsMyMoneyView').then((m) => ({ default: m.WhereIsMyMoneyView }))
);
const AccountsClerkVoucherView = lazy(() =>
  import('../cashCustody/AccountsClerkVoucherView').then((m) => ({
    default: m.AccountsClerkVoucherView,
  }))
);
const OwnerHqCommandCenter = lazy(() =>
  import('../cashCustody/OwnerHqCommandCenter').then((m) => ({
    default: m.OwnerHqCommandCenter,
  }))
);
import {
  Coins,
  ReceiptText,
  ArrowLeftRight,
  Scale,
  Banknote,
  LayoutDashboard,
  CreditCard,
  ShoppingCart,
  ShieldCheck,
  Landmark,
  Calendar,
} from 'lucide-react';

interface CashBalancingModuleProps {
  currentUser: Salesperson;
  initialSubTab?: 'form1' | 'form2' | 'form3' | 'form4' | 'where_is_my_money' | 'custody_vouchers' | 'hq_command';
  initialDate?: string | null;
  preselectedCustomer?: string | null;
  onNavigateHome: () => void;
  onNavigateToPOS: () => void;
  onNavigateToCreditReport?: () => void;
  onNavigateToDirectGrv?: (grvId?: string) => void;
}

export const CashBalancingModule: React.FC<CashBalancingModuleProps> = ({
  currentUser,
  initialSubTab = 'form1',
  initialDate = null,
  preselectedCustomer,
  onNavigateHome,
  onNavigateToPOS,
  onNavigateToCreditReport,
  onNavigateToDirectGrv,
}) => {
  const [subTab, setSubTab] = useState<CashBalancingSubTab>(initialSubTab);
  const [subTabHistory, setSubTabHistory] = useState<CashBalancingSubTab[]>([]);

  const navigateSubTab = (nextTab: CashBalancingSubTab) => {
    if (nextTab === subTab) return;
    setSubTabHistory((prev) => [...prev.slice(-14), subTab]);
    setSubTab(nextTab);
  };

  // Step backward through internal Cash Balancing sub-tabs before leaving the module
  useModalBackHandler(
    subTabHistory.length > 0,
    () => {
      setSubTabHistory((prev) => {
        if (prev.length === 0) return prev;
        const target = prev[prev.length - 1];
        setSubTab(target);
        return prev.slice(0, -1);
      });
    },
    'cash_balancing_subtab'
  );

  const activeBranchId = getCurrentBranchId() || currentUser?.branchId || currentUser?.branch_id;
  const [activeBusinessDate, setActiveBusinessDate] = useState<string>(() =>
    getActiveBusinessDate(activeBranchId)
  );

  useEffect(() => {
    const refreshTradingDay = () => {
      const br = getCurrentBranchId() || currentUser?.branchId || currentUser?.branch_id;
      setActiveBusinessDate(getActiveBusinessDate(br));
    };
    refreshTradingDay();
    window.addEventListener('saimetric_eod_completed', refreshTradingDay);
    window.addEventListener('saimetric_closures_updated', refreshTradingDay);
    window.addEventListener('saimetric_business_day_updated', refreshTradingDay);
    return () => {
      window.removeEventListener('saimetric_eod_completed', refreshTradingDay);
      window.removeEventListener('saimetric_closures_updated', refreshTradingDay);
      window.removeEventListener('saimetric_business_day_updated', refreshTradingDay);
    };
  }, [currentUser?.branchId, currentUser?.branch_id]);

  useEffect(() => {
    if (initialDate && initialSubTab === 'form4') {
      setSubTab('form4');
    }
  }, [initialDate, initialSubTab]);

  const isAdmin =
    currentUser.role === 'Admin' ||
    currentUser.role === 'OWNER' ||
    currentUser.role === 'SUPER_ADMIN' ||
    (currentUser.role as string) === 'super_admin';

  const canAccessSupervisorEOD =
    isAdmin ||
    isSupervisorOrAbove(currentUser.role) ||
    Boolean(currentUser.permissions?.canPerformShiftEnd);

  // Cashiers strictly barred from vault/safe balance views unless explicitly assigned
  const canAccessWhereIsMyMoney =
    isAdmin ||
    isSupervisorOrAbove(currentUser.role) ||
    Boolean(currentUser.permissions?.canAccessWhereIsMyMoney);

  const canAccessDualCashCustody =
    isAdmin ||
    isSupervisorOrAbove(currentUser.role) ||
    Boolean(currentUser.permissions?.canAccessDualCashCustody);

  // Ensure unauthorized staff are redirected away from sensitive vault tabs
  useEffect(() => {
    if (subTab === 'where_is_my_money' && !canAccessWhereIsMyMoney) {
      setSubTab('form1');
    } else if ((subTab === 'custody_vouchers' || subTab === 'hq_command') && !canAccessDualCashCustody) {
      setSubTab('form1');
    }
  }, [subTab, canAccessWhereIsMyMoney, canAccessDualCashCustody]);

  return (
    <div id="cash-balancing-module" className="space-y-4 pb-24">
      {/* Top Banner with Navigation */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-4 shadow-lg backdrop-blur-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 flex items-center justify-center text-white shadow-md">
              <Banknote className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center flex-wrap gap-2">
                <h1 className="text-lg font-bold text-white tracking-tight">
                  Cash Balancing & Reconciliation Module
                </h1>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-xl border text-[11px] font-mono font-bold ${
                    activeBusinessDate !== getTodayDateString()
                      ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                      : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  }`}
                >
                  <Calendar className="w-3 h-3" />
                  <span>
                    Trading Day: {activeBusinessDate}
                    {activeBusinessDate !== getTodayDateString() ? ' (Post-EOD)' : ''}
                  </span>
                </span>
              </div>
              <p className="text-xs text-slate-400">
                End-of-day drawer counts, cash logs, customer change/credit books, and balancing
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNavigateToPOS}
            className="flex items-center space-x-1.5 px-4 py-2 bg-gradient-to-r from-[#6A4DFF] to-[#FF8A00] text-white rounded-2xl text-xs font-bold shadow-md hover:brightness-110 active:scale-95"
          >
            <ShoppingCart className="w-4 h-4" />
            <span>Open POS Register</span>
          </button>
        </div>

        {/* Form Selector Tabs (Material 3 style) */}
        <div className={`grid grid-cols-2 sm:grid-cols-3 ${
          canAccessDualCashCustody && canAccessWhereIsMyMoney
            ? 'lg:grid-cols-6'
            : canAccessDualCashCustody || canAccessWhereIsMyMoney
            ? 'lg:grid-cols-5'
            : 'lg:grid-cols-4'
        } gap-2`}>
          <button
            type="button"
            id="subtab-form1"
            onClick={() => navigateSubTab('form1')}
            className={`flex items-center space-x-2 p-2.5 rounded-2xl border transition-all text-xs font-bold ${
              subTab === 'form1'
                ? 'bg-purple-950/80 border-purple-500 text-purple-200 ring-1 ring-purple-500/50 shadow-md'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Coins className={`w-4 h-4 ${subTab === 'form1' ? 'text-purple-400' : 'text-slate-400'}`} />
            <div className="text-left">
              <span className="block text-[10px] text-slate-400 font-medium">Form 1</span>
              <span>Cash Count</span>
            </div>
          </button>

          <button
            type="button"
            id="subtab-form2"
            onClick={() => navigateSubTab('form2')}
            className={`flex items-center space-x-2 p-2.5 rounded-2xl border transition-all text-xs font-bold ${
              subTab === 'form2'
                ? 'bg-blue-950/80 border-blue-500 text-blue-200 ring-1 ring-blue-500/50 shadow-md'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <ReceiptText className={`w-4 h-4 ${subTab === 'form2' ? 'text-blue-400' : 'text-slate-400'}`} />
            <div className="text-left">
              <span className="block text-[10px] text-emerald-400 font-medium">Form 2 • Cashier EOD</span>
              <span>Daily Cash Log</span>
            </div>
          </button>

          <button
            type="button"
            id="subtab-form3"
            onClick={() => navigateSubTab('form3')}
            className={`flex items-center space-x-2 p-2.5 rounded-2xl border transition-all text-xs font-bold ${
              subTab === 'form3'
                ? 'bg-orange-950/80 border-orange-500 text-orange-200 ring-1 ring-orange-500/50 shadow-md'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <ArrowLeftRight className={`w-4 h-4 ${subTab === 'form3' ? 'text-orange-400' : 'text-slate-400'}`} />
            <div className="text-left">
              <span className="block text-[10px] text-amber-400 font-medium">Form 3 • Auto-Filled</span>
              <span>Change & Credit</span>
            </div>
          </button>

          <button
            type="button"
            id="subtab-form4"
            onClick={() => {
              if (canAccessSupervisorEOD) navigateSubTab('form4');
            }}
            disabled={!canAccessSupervisorEOD}
            className={`flex items-center space-x-2 p-2.5 rounded-2xl border transition-all text-xs font-bold ${
              !canAccessSupervisorEOD
                ? 'opacity-40 cursor-not-allowed bg-slate-950 border-slate-800 text-slate-500'
                : subTab === 'form4'
                ? 'bg-emerald-950/80 border-emerald-500 text-emerald-200 ring-1 ring-emerald-500/50 shadow-md'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            <Scale className={`w-4 h-4 ${subTab === 'form4' ? 'text-emerald-400' : 'text-slate-400'}`} />
            <div className="text-left">
              <span className="block text-[10px] text-purple-400 font-medium">Form 4 • Supervisor</span>
              <span>Balancing & EOD</span>
            </div>
          </button>

          {canAccessDualCashCustody && (
            <button
              type="button"
              id="subtab-custody-vouchers"
              onClick={() => navigateSubTab('custody_vouchers')}
              className={`flex items-center space-x-2 p-2.5 rounded-2xl border transition-all text-xs font-bold ${
                subTab === 'custody_vouchers' || subTab === 'hq_command'
                  ? 'bg-indigo-950/80 border-indigo-500 text-indigo-200 ring-1 ring-indigo-500/50 shadow-md'
                  : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <ShieldCheck className={`w-4 h-4 ${subTab === 'custody_vouchers' || subTab === 'hq_command' ? 'text-indigo-400' : 'text-slate-400'}`} />
              <div className="text-left">
                <span className="block text-[10px] text-teal-400 font-medium">Dual-Control</span>
                <span>Custody & Vouchers</span>
              </div>
            </button>
          )}

          {canAccessWhereIsMyMoney && (
            <button
              type="button"
              id="subtab-where-is-my-money"
              onClick={() => navigateSubTab('where_is_my_money')}
              className={`flex items-center space-x-2 p-2.5 rounded-2xl border transition-all text-xs font-bold ${
                subTab === 'where_is_my_money'
                  ? 'bg-indigo-950/80 border-indigo-500 text-indigo-200 ring-1 ring-indigo-500/50 shadow-md'
                  : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Landmark className={`w-4 h-4 ${subTab === 'where_is_my_money' ? 'text-indigo-400' : 'text-slate-400'}`} />
              <div className="text-left">
                <span className="block text-[10px] text-amber-400 font-medium">Live Wallets</span>
                <span>Where is My Money?</span>
              </div>
            </button>
          )}
        </div>
      </div>

      {/* Render Active Form */}
      <div>
        <Suspense
          fallback={
            <div className="p-8 text-center bg-slate-900/70 border border-slate-800 rounded-3xl text-xs font-semibold text-slate-400 animate-pulse">
              Loading Cash Balancing module...
            </div>
          }
        >
          {subTab === 'form1' && (
            <Form1CashCount
              currentUser={currentUser}
              initialDate={initialDate}
              onNavigateToCashLog={() => navigateSubTab('form2')}
              onNavigateToHome={onNavigateHome}
              onNavigateToReconcile={canAccessSupervisorEOD ? () => navigateSubTab('form4') : undefined}
            />
          )}

          {subTab === 'form2' && (
            <Form2CashLog
              currentUser={currentUser}
              initialDate={initialDate}
              onNavigateToCashCount={() => navigateSubTab('form1')}
              onNavigateToCustomerChange={() => navigateSubTab('form3')}
              onNavigateToReconcile={canAccessSupervisorEOD ? () => navigateSubTab('form4') : undefined}
              onNavigateToHome={onNavigateHome}
              onNavigateToDirectGrv={onNavigateToDirectGrv}
            />
          )}

          {subTab === 'form3' && (
            <Form3SalesEntry
              currentUser={currentUser}
              initialDate={initialDate}
              preselectedCustomer={preselectedCustomer}
              onNavigateToCashLog={() => navigateSubTab('form2')}
              onNavigateToHome={onNavigateHome}
              onNavigateToReconcile={canAccessSupervisorEOD ? () => navigateSubTab('form4') : undefined}
            />
          )}

          {subTab === 'form4' && (
            canAccessSupervisorEOD ? (
              <Form4Reconciliation
                currentUser={currentUser}
                initialDate={initialDate}
                onNavigateToCashCount={() => navigateSubTab('form1')}
                onNavigateToCustomerChange={() => navigateSubTab('form3')}
                onNavigateToHome={onNavigateHome}
              />
            ) : (
              <div className="p-8 text-center bg-slate-900 border border-slate-800 rounded-3xl space-y-3">
                <div className="w-12 h-12 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto text-xl font-bold">
                  🔒
                </div>
                <h3 className="text-lg font-bold text-white">Supervisor or Manager Access Required</h3>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Form 4 is restricted to Supervisors, Managers, and Business Owners. Cashiers finish their end-of-day on Form 2.
                </p>
              </div>
            )
          )}

          {subTab === 'where_is_my_money' && (
            <WhereIsMyMoneyView
              currentUser={currentUser}
              onNavigateToCustody={() => navigateSubTab('custody_vouchers')}
            />
          )}

          {subTab === 'custody_vouchers' && (
            <AccountsClerkVoucherView
              currentUser={currentUser}
              onOpenOwnerCommand={() => navigateSubTab('hq_command')}
            />
          )}

          {subTab === 'hq_command' && (
            <OwnerHqCommandCenter
              currentUser={currentUser}
              onClose={() => navigateSubTab('custody_vouchers')}
              onNavigateClerk={() => navigateSubTab('custody_vouchers')}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
};
