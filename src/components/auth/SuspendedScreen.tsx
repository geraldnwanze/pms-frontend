'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2, Lock } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { goTo } from '@/lib/external';
import { formatDate } from '@/lib/format';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { bootstrap, signOut } from '@/store/thunks';
import { unitsLabel, type PlanSummary } from '@/config/plans';

/**
 * Shown instead of the app when the server refuses a suspended account. If the cause is an unpaid subscription, the account's
 * superadmin (the only person the server lets in) can pay from here: replacing the card also charges what is overdue. Everyone
 * else is told to ask their account owner.
 */
export function SuspendedScreen() {
  const dispatch = useAppDispatch();
  const blocked = useAppSelector((s) => s.auth.blocked);
  const params = useSearchParams();
  const reference = params.get('reference') ?? params.get('trxref') ?? '';
  const [plan, setPlan] = useState<PlanSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const checked = useRef(false);

  const payment = blocked?.kind === 'payment';

  useEffect(() => {
    if (!payment) return;
    api.billing().then((r) => setPlan(r.current)).catch(() => setPlan(null));
  }, [payment]);

  // Back from Paystack with a reference: confirm it, and if the account is restored, load the app.
  useEffect(() => {
    if (!payment || !reference || checked.current) return;
    checked.current = true;
    setChecking(true);
    api.verifyBilling(reference)
      .then(async (r) => {
        if (r.result.status === 'approved') await dispatch(bootstrap());
        else setError(r.result.message);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : 'We could not confirm that payment.'))
      .finally(() => setChecking(false));
  }, [payment, reference, dispatch]);

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      goTo((await api.updateCard()).authorizationUrl);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start the payment.');
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink-100 px-4">
      <div role="alert" data-testid="suspended" className="w-full max-w-md rounded-2xl border border-ink-200 bg-white p-8 text-center shadow-sm">
        <Lock className="mx-auto h-8 w-8 text-red-500" />
        <h1 className="mt-3 text-lg font-semibold text-ink-900">{payment ? 'Your account is suspended' : 'This account is suspended'}</h1>
        <p className="mt-2 text-sm text-ink-500">{blocked?.message}</p>

        {payment && plan?.subscription && (
          <p className="mt-3 rounded-lg bg-ink-50 p-3 text-sm text-ink-700" data-testid="suspended-detail">
            {plan.name} plan · ₦{plan.subscription.amount.toLocaleString('en-NG')} a month
            {plan.paidUntil ? ` · paid until ${formatDate(plan.paidUntil)}` : ''} · {unitsLabel(plan)}. Nothing has been deleted.
          </p>
        )}

        {error && <p role="status" className="mt-3 text-sm text-red-600">{error}</p>}
        {checking && <p className="mt-3 flex items-center justify-center gap-2 text-sm text-ink-500"><Loader2 className="h-4 w-4 animate-spin" /> Confirming your payment…</p>}

        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {payment && (
            <button className="btn-primary" onClick={pay} disabled={busy || checking}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Update card and pay
            </button>
          )}
          <button className="btn-secondary" onClick={() => void dispatch(signOut())}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
