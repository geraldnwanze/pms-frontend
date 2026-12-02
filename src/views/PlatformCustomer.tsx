'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { Link, useParams } from '@/lib/router';
import { Badge, Card, Field, Input, Modal, PageHeader, Money, SectionCard, Select, Textarea } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatDate, formatDateTime, uid } from '@/lib/format';
import { useAppDispatch } from '@/store/hooks';
import { pushToast } from '@/store/uiSlice';
import { STATE_LABEL, STATE_TONE, suspensionLabel, type PlatformCustomer as Customer } from '@/config/platform';
import type { PlanOption } from '@/config/plans';

type Action = 'suspend' | 'restore' | 'trial' | 'paid' | 'plan' | null;

const KIND: Record<string, string> = { subscribe: 'First month', renewal: 'Monthly renewal', upgrade: 'Upgrade', card: 'Card check' };

/**
 * One customer as an operator sees it: who they are, how they pay, how big they are, and what has been done to them. Never their own
 * data (no tenants, properties or payments). The actions here are logged, and the customer's own audit trail records them as "Platform support".
 */
export function PlatformCustomer() {
  const { id = '' } = useParams();
  const dispatch = useAppDispatch();
  const [c, setC] = useState<Customer | null>(null);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [failed, setFailed] = useState(false);
  const [action, setAction] = useState<Action>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The form fields of whichever action is open.
  const [note, setNote] = useState('');
  const [days, setDays] = useState('');
  const [plan, setPlan] = useState('growth');
  const [mode, setMode] = useState<'plan' | 'paid' | 'trial'>('plan');

  const load = useCallback(() => {
    api.platformCustomer(id).then((r) => { setC(r); setFailed(false); }).catch(() => setFailed(true));
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => { api.plans().then((r) => setPlans(r.plans)).catch(() => setPlans([])); }, []);

  const toast = (kind: 'success' | 'error' | 'info', message: string) => dispatch(pushToast({ id: uid('t'), kind, message }));

  const open = (a: Action) => { setAction(a); setError(null); setNote(''); setDays(''); setMode('plan'); setPlan(c?.plan.plan ?? 'growth'); };
  const close = () => { setAction(null); setError(null); };

  const run = async (work: () => Promise<{ customer?: Customer; warning?: string | null } | Customer>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await work();
      const customer = 'customer' in r ? r.customer : (r as Customer);
      if (customer) setC(customer);
      const warning = 'warning' in r ? r.warning : null;
      toast('success', done);
      if (warning) toast('info', warning);
      close();
    } catch (err) {
      setError(err instanceof ApiError ? Object.values(err.errors ?? {}).flat()[0] ?? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  if (failed) return <p role="alert" className="text-sm text-red-600">Couldn’t load this customer. <Link to="/platform/customers" className="underline">Back to customers</Link></p>;
  if (!c) return <p className="text-sm text-ink-400">Loading…</p>;

  const suspended = c.status === 'suspended';
  const state = c.plan.state;
  const paying = state === 'subscribed' || state === 'past_due' || state === 'lapsed';
  const dayCount = Number(days);
  const daysValid = Number.isInteger(dayCount) && dayCount >= 1 && dayCount <= 365;
  const sub = c.plan.subscription;

  const confirm = {
    suspend: { title: `Suspend ${c.name}?`, label: 'Suspend customer', ok: note.trim().length >= 3, go: () => run(() => api.platformSuspend(c.id, note.trim()), 'Customer suspended.') },
    restore: { title: `Restore ${c.name}?`, label: 'Restore customer', ok: days === '' || daysValid, go: () => run(() => api.platformRestore(c.id, days === '' ? undefined : dayCount), 'Customer restored.') },
    trial: { title: 'Extend the trial', label: 'Extend trial', ok: daysValid, go: () => run(() => api.platformExtendTrial(c.id, dayCount), 'Trial extended.') },
    paid: { title: 'Extend the paid period', label: 'Extend paid period', ok: daysValid, go: () => run(() => api.platformExtendPaid(c.id, dayCount), 'Paid period extended.') },
    plan: { title: 'Set the plan', label: 'Set plan', ok: mode !== 'trial' || daysValid, go: () => run(() => api.platformSetPlan(c.id, plan, mode, mode === 'trial' ? dayCount : undefined), 'Plan set.') },
  } as const;
  const current = action ? confirm[action] : null;

  return (
    <div>
      <Link to="/platform/customers" className="mb-2 inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /> Customers</Link>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-2">{c.name}
          <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state]}</Badge>
          {suspended && <Badge tone="red">{suspensionLabel(c.suspendedReason)}</Badge>}</span>}
        subtitle={`${c.slug} · joined ${formatDate(c.createdAt ?? undefined)}`}
        actions={<div className="flex flex-wrap gap-2" data-testid="actions">
          {suspended
            ? <button className="btn-primary" onClick={() => open('restore')}>Restore</button>
            : <button className="btn-secondary text-red-600" onClick={() => open('suspend')}>Suspend</button>}
          {(state === 'trialing' || state === 'expired') && <button className="btn-secondary" onClick={() => open('trial')}>Extend trial</button>}
          {paying && c.plan.paidUntil && <button className="btn-secondary" onClick={() => open('paid')}>Extend paid period</button>}
          <button className="btn-secondary" onClick={() => open('plan')}>Set plan</button>
        </div>}
      />

      {suspended && (
        <Card className="mb-5 border-red-200 bg-red-50" >
          <div data-testid="suspension" className="text-sm text-red-800">
            <b>{suspensionLabel(c.suspendedReason)}</b>{c.suspendedAt ? ` since ${formatDateTime(c.suspendedAt)}` : ''}.
            {c.suspensionNote && <> Your note: “{c.suspensionNote}”.</>}
            {c.suspendedReason === 'non-payment' && ' It will be restored automatically when its owner pays.'}
          </div>
        </Card>
      )}

      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <SectionCard title="Business">
          <dl className="space-y-2 text-sm" data-testid="business">
            <div><dt className="text-xs uppercase tracking-wide text-ink-400">Plan</dt><dd>{c.plan.name ?? 'None'} · {STATE_LABEL[state]}</dd></div>
            {state === 'trialing' && <div><dt className="text-xs uppercase tracking-wide text-ink-400">Trial</dt><dd>{c.plan.trialDaysLeft} days left</dd></div>}
            {paying && <div><dt className="text-xs uppercase tracking-wide text-ink-400">Paid until</dt><dd>{c.plan.paidUntil ? formatDate(c.plan.paidUntil) : 'By arrangement (never expires)'}{c.plan.daysOverdue ? ` · ${c.plan.daysOverdue} days late` : ''}</dd></div>}
            <div><dt className="text-xs uppercase tracking-wide text-ink-400">Paystack</dt><dd>{c.paystack.connected ? `Connected (${c.paystack.mode} mode)` : 'Not connected'}</dd></div>
            <div><dt className="text-xs uppercase tracking-wide text-ink-400">Owner{c.owners.length === 1 ? '' : 's'}</dt>
              <dd>{c.owners.length === 0 ? '—' : c.owners.map((o) => <div key={o.email}>{o.name} · <a className="underline" href={`mailto:${o.email}`}>{o.email}</a>{o.lastLoginAt ? ` · last in ${formatDate(o.lastLoginAt)}` : ''}</div>)}</dd></div>
          </dl>
        </SectionCard>

        <SectionCard title="Size" subtitle="Counts only">
          <dl className="grid grid-cols-2 gap-3 text-sm" data-testid="counts">
            {(['properties', 'units', 'tenants', 'users'] as const).map((k) => (
              <div key={k}><dt className="text-xs uppercase tracking-wide text-ink-400">{k}</dt><dd className="text-xl font-bold text-ink-900">{c.counts[k]}</dd></div>
            ))}
          </dl>
          {c.plan.units.limit !== null && <p className="mt-3 text-xs text-ink-400">{c.plan.units.used} of {c.plan.units.limit} units on the plan.</p>}
        </SectionCard>

        <SectionCard title="Subscription">
          {sub ? (
            <dl className="space-y-2 text-sm" data-testid="subscription">
              <div><dt className="text-xs uppercase tracking-wide text-ink-400">Pays</dt><dd><Money value={sub.amount} /> a month · {sub.status === 'past_due' ? 'last charge failed' : 'active'}</dd></div>
              <div><dt className="text-xs uppercase tracking-wide text-ink-400">Card</dt><dd>{sub.card?.label ?? 'None that can be charged'}</dd></div>
              <div><dt className="text-xs uppercase tracking-wide text-ink-400">{sub.cancelAtPeriodEnd ? 'Ends' : 'Next charge'}</dt><dd>{formatDate((sub.cancelAtPeriodEnd ? sub.currentPeriodEnd : sub.nextChargeAt) ?? undefined)}</dd></div>
            </dl>
          ) : <p className="text-sm text-ink-500" data-testid="no-subscription">No card subscription{paying ? ' (paid by arrangement)' : ''}.</p>}
        </SectionCard>
      </div>

      {c.charges.length > 0 && (
        <Card className="mb-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-400">Billing history</p>
          <table className="w-full text-sm" data-testid="charges">
            <tbody className="divide-y divide-ink-50">
              {c.charges.map((ch) => (
                <tr key={ch.id}><td className="py-2">{formatDate(ch.paidAt ?? ch.createdAt)}</td><td className="py-2">{KIND[ch.kind]} · {ch.plan}</td><td className="py-2 text-right"><Money value={ch.amount} /></td><td className="py-2 text-right capitalize">{ch.status === 'success' ? 'Paid' : ch.status}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <SectionCard title="Done by operators" subtitle="Newest first">
          {c.actions.length === 0 ? <p className="text-sm text-ink-400" data-testid="no-actions">Nothing yet.</p> : (
            <ul className="divide-y divide-ink-100 text-sm" data-testid="actions-log">
              {c.actions.map((a) => <li key={a.id} className="py-2"><p>{a.summary}</p><p className="text-xs text-ink-400">{a.operatorName} · {formatDateTime(a.createdAt)}</p></li>)}
            </ul>
          )}
        </SectionCard>
        <SectionCard title="Recent in their account" subtitle="What the customer's own audit trail shows">
          {c.recentAudit.length === 0 ? <p className="text-sm text-ink-400">Nothing yet.</p> : (
            <ul className="divide-y divide-ink-100 text-sm" data-testid="audit">
              {c.recentAudit.map((a, i) => <li key={i} className="py-2"><p>{a.summary}</p><p className="text-xs text-ink-400">{formatDateTime(a.timestamp)}</p></li>)}
            </ul>
          )}
        </SectionCard>
      </div>

      <Modal
        open={action !== null}
        onClose={close}
        size="md"
        title={current?.title ?? ''}
        footer={<>
          <button className="btn-secondary" onClick={close}>Cancel</button>
          <button className={action === 'suspend' ? 'btn-danger' : 'btn-primary'} disabled={busy || !current?.ok} onClick={() => current?.go()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {current?.label}
          </button>
        </>}
      >
        {action === 'suspend' && (
          <div className="space-y-3">
            <p className="text-sm text-ink-600">Everyone in this customer is locked out at once, the owner included, and it stops being charged. This is for things like fraud or abuse; an unpaid account suspends itself.</p>
            <Field label="Why (only operators see this)" required><Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Chargeback dispute, ticket 4411" /></Field>
          </div>
        )}
        {action === 'restore' && (
          <div className="space-y-3">
            <p className="text-sm text-ink-600">Everyone is let back in and the owner is told.{c.suspendedReason === 'non-payment' ? ' It was suspended for not paying: unless you give it more time, the daily run will suspend it again until it pays.' : ''}</p>
            {paying && c.plan.paidUntil && <Field label="Give it more time to pay (days, optional)"><Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} placeholder="e.g. 7" /></Field>}
          </div>
        )}
        {(action === 'trial' || action === 'paid') && (
          <Field label={action === 'trial' ? 'Add days to the trial' : 'Add days to the paid period'} required hint={action === 'paid' ? 'The next charge moves with it, and any chasing stops.' : 'An ended trial starts again from today.'}>
            <Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} placeholder="1 to 365" />
          </Field>
        )}
        {action === 'plan' && (
          <div className="space-y-3">
            <Field label="Plan"><Select value={plan} onChange={(e) => setPlan(e.target.value)}>{plans.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</Select></Field>
            <Field label="How">
              <Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="plan">Change the plan only</option>
                <option value="paid">Subscribed by arrangement (no card, never expires)</option>
                <option value="trial">Put on a trial</option>
              </Select>
            </Field>
            {mode === 'trial' && <Field label="Trial length (days)" required><Input type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} /></Field>}
            {sub && <p className="text-sm text-amber-700">This customer pays by card, so the server will refuse: its plan follows its subscription.</p>}
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      </Modal>
    </div>
  );
}
