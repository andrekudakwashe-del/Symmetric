import React, { useState, useEffect } from 'react';
import { CashTransfer, Salesperson } from '../../types';
import { getCashTransfers } from '../../db/roomDatabase';
import { acceptTillFloat } from '../../services/cashCustodyService';
import { Banknote, KeyRound, Check, X, ShieldAlert, Sparkles } from 'lucide-react';
import { AppModal } from '../ui/AppModal';

interface POSCashierFloatModalProps {
  currentUser: Salesperson;
  onFloatAccepted?: (amount: number) => void;
}

export const POSCashierFloatModal: React.FC<POSCashierFloatModalProps> = ({
  currentUser,
  onFloatAccepted,
}) => {
  const [pendingFloat, setPendingFloat] = useState<CashTransfer | null>(null);
  const [enteredPin, setEnteredPin] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isDismissed, setIsDismissed] = useState(false);

  const [dismissedId, setDismissedId] = useState<string | null>(null);

  useEffect(() => {
    const checkPendingFloats = () => {
      const all = getCashTransfers();
      const userNameLower = (currentUser?.name || '').toLowerCase().trim();
      const userIdLower = (currentUser?.id || '').toLowerCase().trim();
      // Find float issues awaiting this cashier's acceptance (or unassigned till floats)
      const float = all.find((t) => {
        if (t.type !== 'FLOAT_ISSUE' || t.status !== 'PENDING_ACCEPTANCE') return false;
        const recipLower = (t.recipient_name || '').toLowerCase().trim();
        const toAccLower = (t.to_account_id || '').toLowerCase().trim();
        if (!recipLower) return true;
        return recipLower === userNameLower || (Boolean(userIdLower) && toAccLower.includes(userIdLower));
      });
      if (float && float.transfer_id !== dismissedId) {
        setPendingFloat(float);
        setIsDismissed(false);
      } else if (!float) {
        setPendingFloat(null);
      }
    };

    checkPendingFloats();
    const interval = setInterval(checkPendingFloats, 3000);
    window.addEventListener('saimetric_cash_transfers_updated', checkPendingFloats);
    window.addEventListener('saimetric_cash_updated', checkPendingFloats);
    window.addEventListener('storage', checkPendingFloats);
    return () => {
      clearInterval(interval);
      window.removeEventListener('saimetric_cash_transfers_updated', checkPendingFloats);
      window.removeEventListener('saimetric_cash_updated', checkPendingFloats);
      window.removeEventListener('storage', checkPendingFloats);
    };
  }, [currentUser?.id, currentUser?.name, dismissedId]);

  if (!pendingFloat || isDismissed) {
    return null;
  }

  const handleAccept = (e: React.FormEvent) => {
    e.preventDefault();
    if (!enteredPin) {
      setErrorMessage('Please enter your 6-digit cashier PIN.');
      return;
    }

    const res = acceptTillFloat(pendingFloat.transfer_id, currentUser, enteredPin);
    if (res.success) {
      if (onFloatAccepted) onFloatAccepted(pendingFloat.amount);
      setPendingFloat(null);
      setEnteredPin('');
      setErrorMessage('');
    } else {
      setErrorMessage(res.message);
    }
  };

  const handleDismiss = () => {
    setDismissedId(pendingFloat.transfer_id);
    setIsDismissed(true);
  };

  return (
    <AppModal
      isOpen={Boolean(pendingFloat && !isDismissed)}
      onClose={handleDismiss}
      modalId="pos_cashier_float_modal"
      maxWidthClass="max-w-md"
      title="Cash Custody Verification"
      headerMeta={`Till Float Dispatched: $${(Number(pendingFloat.amount) || 0).toFixed(2)}`}
      headerIcon={
        <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-emerald-500 flex items-center justify-center text-white shadow-md">
          <Banknote className="w-5 h-5" />
        </div>
      }
      panelClassName="border-indigo-500/50"
      bodyClassName="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4 text-center"
    >
      <div>
        <h2 className="text-xl font-black text-white">
          Till Float Dispatched: ${(Number(pendingFloat.amount) || 0).toFixed(2)}
        </h2>
        <p className="text-xs text-slate-400 mt-1.5 max-w-sm mx-auto">
          Accounts Clerk <span className="text-white font-semibold">{pendingFloat.created_by_user_name}</span> has issued a cash float to your till. Enter your PIN to accept physical responsibility.
        </p>
      </div>

      {errorMessage && (
        <div className="p-2.5 bg-rose-950/80 border border-rose-500/50 rounded-xl text-xs text-rose-300 font-medium">
          {errorMessage}
        </div>
      )}

      <form onSubmit={handleAccept} className="space-y-4">
        <div>
          <input
            type="password"
            maxLength={6}
            autoFocus
            value={enteredPin}
            onChange={(e) => {
              setEnteredPin(e.target.value);
              setErrorMessage('');
            }}
            placeholder="Enter 6-digit PIN"
            className="w-full min-h-[52px] text-center tracking-widest text-xl font-mono font-bold bg-slate-950 border border-slate-800 rounded-2xl text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 shadow-inner"
          />
        </div>

        <div className="flex items-center space-x-2.5">
          <button
            type="button"
            onClick={handleDismiss}
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors"
          >
            Later (Keep in Drawer)
          </button>
          <button
            type="submit"
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white text-xs font-bold shadow-lg transition-all flex items-center justify-center space-x-1.5"
          >
            <Check className="w-4 h-4" />
            <span>Accept Cash</span>
          </button>
        </div>
      </form>
    </AppModal>
  );
};
