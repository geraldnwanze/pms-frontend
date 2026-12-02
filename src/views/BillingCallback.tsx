'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useNavigate } from '@/lib/router';
import { Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { useAppDispatch } from '@/store/hooks';
import { bootstrap } from '@/store/thunks';
import { api, ApiError } from '@/lib/api';
import { PageHeader, Card } from '@/components/ui';

type Phase = 'verifying' | 'approved' | 'failed';

/**
 * Where Paystack sends the account owner back to after paying for a plan or replacing the card. Confirms the payment with the
 * server (its webhook is the backstop), then reloads the app so the plan, the unit allowance and the modules follow.
 */
export function BillingCallback() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const params = useSearchParams();
  const reference = params.get('reference') ?? params.get('trxref') ?? '';
  const [phase, setPhase] = useState<Phase>('verifying');
  const [message, setMessage] = useState('Confirming your payment with Paystack…');
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    if (!reference) {
      setPhase('failed');
      setMessage('No payment reference was returned.');
      return;
    }

    (async () => {
      try {
        const res = await api.verifyBilling(reference);
        if (res.result.status === 'approved') {
          setPhase('approved');
          setMessage(res.result.message);
          void dispatch(bootstrap());
        } else {
          setPhase('failed');
          setMessage(res.result.status === 'pending' ? 'Paystack has not confirmed this payment yet. Check the Plan screen again in a minute.' : res.result.message || 'This payment was not completed.');
        }
      } catch (err) {
        setPhase('failed');
        setMessage(err instanceof ApiError ? err.message : 'We could not confirm this payment.');
      }
    })();
  }, [reference, dispatch]);

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Subscription" />
      <Card className="flex flex-col items-center gap-4 py-12 text-center">
        {phase === 'verifying' && <Loader2 className="h-10 w-10 animate-spin text-brand-500" />}
        {phase === 'approved' && <CheckCircle2 className="h-10 w-10 text-brand-600" />}
        {phase === 'failed' && <XCircle className="h-10 w-10 text-red-500" />}
        <div>
          <p className="text-lg font-bold text-ink-900">{phase === 'verifying' ? 'Verifying…' : phase === 'approved' ? 'All set' : 'Not completed'}</p>
          <p className="mt-1 max-w-sm text-sm text-ink-500">{message}</p>
        </div>
        {phase !== 'verifying' && <button className="btn-primary" onClick={() => navigate('/plan')}>Back to your plan</button>}
      </Card>
    </div>
  );
}
