'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { Card, Badge, ConfirmDialog, PageHeader, Money } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { goTo } from '@/lib/external';
import { formatDate, uid } from '@/lib/format';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/selectors';
import { bootstrap, choosePlan } from '@/store/thunks';
import { pushToast } from '@/store/uiSlice';
import { unitsLabel, unitsUsedPercent, type BillingCharge, type PlanOption, type PlanState, type PlanSummary } from '@/config/plans';
import { MODULE_LABELS } from '@/config/moduleLabels';

const STATE_BADGE: Record<PlanState, { tone: 'blue' | 'green' | 'amber' | 'red'; label: string }> = {
  trialing: { tone: 'blue', label: 'Free trial' },
  subscribed: { tone: 'green', label: 'Active' },
  past_due: { tone: 'amber', label: 'Payment overdue' },
  lapsed: { tone: 'red', label: 'Overdue' },
  expired: { tone: 'red', label: 'Not subscribed' },
};

const KIND_LABEL: Record<BillingCharge['kind'], string> = { subscribe: 'First month', renewal: 'Monthly renewal', upgrade: 'Upgrade', card: 'Card check' };

type Pending = { type: 'upgrade' | 'downgrade'; plan: PlanOption } | { type: 'cancel' } | null;

/**
 * The organization's plan and subscription: what it includes, how much is used, how to pay for it, and, once paying, the card, the
 * next charge, upgrading, downgrading, cancelling and the billing history. Everything that moves money is the account
 * superadmin's; administrators can read it.
 */
export function Plan() {
  const dispatch = useAppDispatch();
  const user = useAppSelector(selectCurrentUser);
  const bootstrapped = useAppSelector((s) => s.data.plan);
  const [current, setCurrent] = useState<PlanSummary | null>(bootstrapped);
  const [plans, setPlans] = useState<PlanOption[] | null>(null);
  const [charges, setCharges] = useState<BillingCharge[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  const isSuper = user?.role === 'superadmin';

  const load = useCallback(() => {
    api.billing().then((r) => { setCurrent(r.current); setPlans(r.plans); setCharges(r.charges ?? []); setFailed(false); }).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  // The store is reloaded after a change (and whenever the app catches up); follow it.
  useEffect(() => { if (bootstrapped) setCurrent(bootstrapped); }, [bootstrapped]);

  const toast = (kind: 'success' | 'error', message: string) => dispatch(pushToast({ id: uid('t'), kind, message }));
  const fail = (err: unknown, fallback: string) => toast('error', err instanceof ApiError ? Object.values(err.errors ?? {}).flat()[0] ?? err.message : fallback);

  /** Run a call that sends the customer to Paystack. */
  const checkout = async (key: string, start: () => Promise<{ authorizationUrl: string }>) => {
    if (busy) return;
    setBusy(key);
    try {
      goTo((await start()).authorizationUrl);
    } catch (err) {
      fail(err, 'Could not start the payment.');
      setBusy(null);
    }
  };

  const chooseForTrial = async (plan: PlanOption) => {
    if (busy) return;
    setBusy(`use-${plan.key}`);
    await dispatch(choosePlan(plan.key));
    setBusy(null);
    load();
  };

  const change = async (plan: PlanOption) => {
    setBusy(`change-${plan.key}`);
    try {
      const r = await api.choosePlan(plan.key);
      toast('success', r.change?.change === 'upgraded' ? `You are on ${plan.name}.` : r.change?.change === 'scheduled' ? `${plan.name} will start at your next renewal.` : 'Plan updated.');
      setCurrent(r.current);
      setCharges(r.charges ?? []);
      // The store follows (units allowance, modules): reload it through the shared thunk.
      await dispatch(bootstrap());
    } catch (err) {
      fail(err, 'Could not change the plan.');
    } finally {
      setBusy(null);
      setPending(null);
      load();
    }
  };

  const cancel = async (resume: boolean) => {
    setBusy(resume ? 'resume' : 'cancel');
    try {
      await (resume ? api.resumeSubscription() : api.cancelSubscription());
      toast('success', resume ? 'Your subscription will continue.' : 'Your subscription will end when the paid month does.');
    } catch (err) {
      fail(err, 'Could not update the subscription.');
    } finally {
      setBusy(null);
      setPending(null);
      load();
    }
  };

  const sub = current?.subscription ?? null;
  const percent = current ? unitsUsedPercent(current) : null;
  const badge = current ? STATE_BADGE[current.state] : null;
  const priceOf = (key: string | null | undefined) => plans?.find((p) => p.key === key)?.price ?? 0;
  const nameOf = (key: string | null | undefined) => plans?.find((p) => p.key === key)?.name ?? key ?? '';

  return (
    <>
      <PageHeader title="Plan" subtitle="What your account includes, what it costs, and how much of it you are using." />

      {failed && <p role="alert" className="mb-4 text-sm text-red-600">Couldn’t load your plan. Try again in a moment.</p>}

      {current && badge && (
        <Card className="mb-6">
          <div data-testid="current-plan" className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">Current plan</p>
              <p className="mt-1 flex items-center gap-2 text-xl font-bold text-ink-900">
                {current.name ?? 'No plan yet'} <Badge tone={badge.tone}>{badge.label}</Badge>
              </p>
              {current.state === 'trialing' && (
                <p className="mt-1 text-sm text-ink-500">
                  {current.trialDaysLeft} {current.trialDaysLeft === 1 ? 'day' : 'days'} left of your free trial.
                  {isSuper && current.canSubscribe ? ' Subscribe to keep your plan when it ends; nothing is charged until you do.' : ''}
                </p>
              )}
              {current.state === 'expired' && (
                <p className="mt-1 text-sm text-red-600">
                  {current.trialEnded ? 'Your free trial has ended' : 'You are not subscribed'}, so you cannot add units until you subscribe. Everything you have is still here.
                </p>
              )}
              {current.state === 'past_due' && (
                <p className="mt-1 text-sm text-amber-700">
                  Your last payment failed. You can keep working; update your card before {current.restrictsOn ? formatDate(current.restrictsOn) : 'the grace period ends'} to keep adding units.
                </p>
              )}
              {current.state === 'lapsed' && (
                <p className="mt-1 text-sm text-red-600">
                  Your payment is overdue, so you cannot add units. Update your card{current.suspendsOn ? `; the account is suspended on ${formatDate(current.suspendsOn)}` : ''}.
                </p>
              )}
              {current.state === 'subscribed' && !sub && <p className="mt-1 text-sm text-ink-500">To change your plan, contact support.</p>}
            </div>
            <div className="min-w-[14rem]">
              <p className="text-sm font-semibold text-ink-800">{unitsLabel(current)}</p>
              {percent !== null && (
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Units used">
                  <div className={`h-full rounded-full ${percent >= 90 ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${percent}%` }} />
                </div>
              )}
            </div>
          </div>
        </Card>
      )}

      {sub && (
        <Card className="mb-6">
          <div data-testid="subscription" className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 text-sm text-ink-600">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">Subscription</p>
              <p className="text-base font-semibold text-ink-900">{nameOf(sub.plan)} · <Money value={sub.amount} /> a month</p>
              <p>{sub.card ? <>Card: <b>{sub.card.label}</b>{sub.card.expMonth ? ` (expires ${sub.card.expMonth}/${sub.card.expYear})` : ''}</> : 'No card on file that can be charged automatically.'}</p>
              {sub.cancelAtPeriodEnd
                ? <p className="text-amber-700">Ends on {formatDate(sub.currentPeriodEnd ?? undefined)}; you will not be charged again.</p>
                : sub.nextChargeAt && <p>{sub.status === 'past_due' ? 'Next attempt' : 'Next charge'}: <b>{formatDate(sub.nextChargeAt)}</b></p>}
              {sub.pendingPlan && <p>Changes to <b>{nameOf(sub.pendingPlan)}</b> on {formatDate(sub.currentPeriodEnd ?? undefined)}.</p>}
              {sub.status === 'past_due' && <p className="text-red-600">The last charge failed. Update your card and we will take the payment straight away.</p>}
            </div>
            {isSuper && (
              <div className="flex flex-wrap gap-2">
                <button className="btn-secondary" disabled={busy !== null} onClick={() => checkout('card', api.updateCard)}>
                  {busy === 'card' ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Update card
                </button>
                {sub.cancelAtPeriodEnd
                  ? <button className="btn-secondary" disabled={busy !== null} onClick={() => cancel(true)}>Keep my subscription</button>
                  : <button className="btn-secondary text-red-600" disabled={busy !== null} onClick={() => setPending({ type: 'cancel' })}>Cancel subscription</button>}
              </div>
            )}
          </div>
        </Card>
      )}

      {!plans && !failed && <p className="text-sm text-ink-400">Loading…</p>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {plans?.map((plan) => {
          const here = (sub ? sub.plan : current?.plan) === plan.key;
          const tooSmall = plan.units !== null && current !== null && current.units.used > plan.units;
          const bigger = sub !== null && plan.price !== null && plan.price > priceOf(sub.plan);
          const scheduled = sub?.pendingPlan === plan.key;
          return (
            <div key={plan.key} data-testid="plan-card">
              <Card className={here ? 'ring-2 ring-brand-500' : undefined}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-lg font-bold text-ink-900">{plan.name}</p>
                  {here && <Badge tone="green" dot>Your plan</Badge>}
                  {scheduled && <Badge tone="blue">Next</Badge>}
                </div>
                <p className="mt-2 text-2xl font-extrabold text-ink-900">
                  {plan.price === null ? 'Let’s talk' : <><Money value={plan.price} /><span className="text-sm font-medium text-ink-400"> / month</span></>}
                </p>
                <p className="mt-1 text-sm text-ink-600">{plan.units === null ? 'Unlimited units' : `Up to ${plan.units} units`}</p>
                <ul className="mt-3 space-y-1.5 text-sm text-ink-600">
                  <li className="flex items-center gap-2"><Check className="h-4 w-4 text-brand-600" /> Properties, tenants, leases, invoices and payments</li>
                  {plan.modules.map((m) => (
                    <li key={m} className="flex items-center gap-2"><Check className="h-4 w-4 text-brand-600" /> {MODULE_LABELS[m] ?? m}</li>
                  ))}
                </ul>

                {isSuper && !here && (
                  <div className="mt-4 space-y-2">
                    {!plan.selectable && <button className="btn-secondary w-full justify-center" disabled aria-label={`Choose ${plan.name}`}>Contact us</button>}

                    {plan.selectable && tooSmall && <button className="btn-secondary w-full justify-center" disabled aria-label={`Choose ${plan.name}`}>Too small for {current?.units.used} units</button>}

                    {plan.selectable && !tooSmall && current?.canSubscribe && (
                      <button className="btn-primary w-full justify-center" disabled={busy !== null || !current.billingAvailable} aria-label={`Subscribe to ${plan.name}`}
                        onClick={() => checkout(`sub-${plan.key}`, () => api.subscribe(plan.key))}>
                        {busy === `sub-${plan.key}` ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                        {current.billingAvailable ? 'Subscribe' : 'Payments are not set up'}
                      </button>
                    )}

                    {plan.selectable && !tooSmall && current?.canChoose && (
                      <button className="btn-secondary w-full justify-center" disabled={busy !== null} aria-label={`Choose ${plan.name}`} onClick={() => chooseForTrial(plan)}>
                        {busy === `use-${plan.key}` ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Use during trial
                      </button>
                    )}

                    {plan.selectable && !tooSmall && current?.canChange && (
                      <button className={bigger ? 'btn-primary w-full justify-center' : 'btn-secondary w-full justify-center'} disabled={busy !== null || scheduled}
                        aria-label={bigger ? `Upgrade to ${plan.name}` : `Switch to ${plan.name} at renewal`}
                        onClick={() => setPending({ type: bigger ? 'upgrade' : 'downgrade', plan })}>
                        {scheduled ? 'Scheduled' : bigger ? 'Upgrade now' : 'Switch at renewal'}
                      </button>
                    )}
                  </div>
                )}
                {isSuper && here && sub?.pendingPlan && (
                  <button className="btn-secondary mt-4 w-full justify-center" disabled={busy !== null} onClick={() => change(plan)}>Stay on {plan.name}</button>
                )}
              </Card>
            </div>
          );
        })}
      </div>

      {charges.length > 0 && (
        <Card className="mt-6">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-400">Billing history</p>
          <table className="w-full text-sm" data-testid="billing-history">
            <thead>
              <tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400">
                <th className="pb-2 font-semibold">Date</th><th className="pb-2 font-semibold">For</th><th className="pb-2 text-right font-semibold">Amount</th><th className="pb-2 text-right font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-50">
              {charges.map((c) => (
                <tr key={c.id}>
                  <td className="py-2">{formatDate(c.paidAt ?? c.createdAt)}</td>
                  <td className="py-2">{KIND_LABEL[c.kind]} · {nameOf(c.plan)}{c.periodEnd ? ` · until ${formatDate(c.periodEnd)}` : ''}{c.status === 'failed' && c.message ? ` · ${c.message}` : ''}</td>
                  <td className="py-2 text-right"><Money value={c.amount} /></td>
                  <td className="py-2 text-right capitalize">{c.status === 'success' ? 'Paid' : c.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <ConfirmDialog
        open={pending !== null}
        onClose={() => setPending(null)}
        onConfirm={() => { if (pending?.type === 'cancel') void cancel(false); else if (pending) void change(pending.plan); }}
        title={pending?.type === 'cancel' ? 'Cancel your subscription?' : pending?.type === 'upgrade' ? `Upgrade to ${pending.plan.name}?` : pending ? `Switch to ${pending.plan.name} at renewal?` : ''}
        confirmLabel={pending?.type === 'cancel' ? 'Cancel subscription' : pending?.type === 'upgrade' ? `Pay ₦${(pending.plan.price ?? 0).toLocaleString('en-NG')} and upgrade` : 'Schedule the change'}
        danger={pending?.type === 'cancel'}
        message={
          pending?.type === 'cancel'
            ? <>You keep everything until {formatDate(sub?.currentPeriodEnd ?? undefined)}. After that you cannot add units, but nothing is deleted. You can subscribe again at any time.</>
            : pending?.type === 'upgrade'
              ? <>Your card ({sub?.card?.label ?? 'on file'}) is charged <b>₦{(pending.plan.price ?? 0).toLocaleString('en-NG')}</b> today and a new month starts today. Days left on your current plan are not credited.</>
              : pending
                ? <>You stay on {nameOf(sub?.plan)} until {formatDate(sub?.currentPeriodEnd ?? undefined)}, then move to {pending.plan.name} at ₦{(pending.plan.price ?? 0).toLocaleString('en-NG')} a month.</>
                : ''
        }
      />
    </>
  );
}
