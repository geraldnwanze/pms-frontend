'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectCurrentUser, selectData, selectModuleOn, selectRbac } from '@/store/selectors';
import { canManageMeters } from '@/lib/usage';
import { bootstrap } from '@/store/thunks';
import { pushToast } from '@/store/uiSlice';
import { Badge, Field, Input, Modal, Select } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatCurrency, formatDate, today, uid } from '@/lib/format';
import {
  MIN_ONLINE_TOPUP, STATE_LABEL, TOPUP_METHODS, TOPUP_PRESETS, adjustProblem, creditOf, daysLabel, entryTitle, leftLabel, onlineTopUpProblem, refundProblem, topUpProblem, unitsFor,
  type CreditEntry, type SettlementRow,
} from '@/config/credit';
import type { Meter } from '@/types';

const reason = (err: unknown) => (err instanceof ApiError ? Object.values(err.errors ?? {}).flat()[0] ?? err.message : 'That did not work. Try again.');

/** "Running low" or "Out of credit": nothing at all while the credit is fine or the meter is postpaid. */
export function CreditBadge({ meter }: { meter: Pick<Meter, 'prepaid' | 'creditState'> }) {
  if (!meter.prepaid || !meter.creditState || meter.creditState === 'ok') return null;

  return <Badge tone={meter.creditState === 'out' ? 'red' : 'amber'}>{STATE_LABEL[meter.creditState]}</Badge>;
}

/** What is left on a prepaid meter: the naira, the units they buy, about how long that lasts, and when it was last read. */
export function CreditPanel({ meter: m, className }: { meter: Meter; className?: string }) {
  const balance = creditOf(m);
  const days = daysLabel(m);

  return (
    <div className={className} data-testid="credit-panel">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-400">Credit left</p>
        <CreditBadge meter={m} />
      </div>
      <p className="mt-1 text-3xl font-extrabold text-ink-900" data-testid="credit-left">{leftLabel(m)}</p>
      <p className="mt-0.5 text-sm text-ink-500" data-testid="credit-naira">{balance < 0 ? `You owe ${formatCurrency(-balance)}` : formatCurrency(balance)}{m.ratePerUnit > 0 && <> · ₦{m.ratePerUnit.toLocaleString('en-NG')} per {m.unitOfMeasure}</>}</p>
      {days && <p className="mt-1 text-sm text-ink-600" data-testid="credit-days">{days}</p>}
      <p className="mt-1 text-xs text-ink-400" data-testid="credit-asof">
        {m.creditAsOf ? `As of the reading on ${formatDate(m.creditAsOf)}. Use since then is not counted until the next reading.` : 'No reading has been taken yet.'}
      </p>
      {balance < 0 && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700" data-testid="credit-overdrawn">The meter has been used past its credit. The next top-up pays this off first.</p>}
    </div>
  );
}

/** The latest movements on a meter's credit: top-ups in, use and corrections out, with the balance after each. */
export function CreditHistory({ meter, refreshKey = 0, limit = 8 }: { meter: Pick<Meter, 'id' | 'unitOfMeasure'>; refreshKey?: number; limit?: number }) {
  const [rows, setRows] = useState<CreditEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    api.meterCredit(meter.id, limit).then((r) => { if (live) { setRows(r); setFailed(false); } }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [meter.id, limit, refreshKey]);

  if (failed) return <p role="alert" className="text-sm text-red-600">Couldn’t load the credit history.</p>;
  if (!rows) return <p className="text-sm text-ink-500">Loading…</p>;
  if (rows.length === 0) return <p className="text-sm text-ink-500" data-testid="credit-empty">Nothing has been added or used yet.</p>;

  return (
    <ul className="divide-y divide-ink-100" data-testid="credit-history">
      {rows.map((e) => (
        <li key={e.id} className="flex items-start justify-between gap-3 py-2 text-sm" data-testid="credit-row">
          <div className="min-w-0">
            <p className="font-medium text-ink-800">{entryTitle(e, meter.unitOfMeasure)}</p>
            <p className="truncate text-xs text-ink-400">{e.date ? formatDate(e.date) : ''}{e.reference ? ` · ${e.reference}` : ''}{e.note ? ` · ${e.note}` : ''}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className={e.amount < 0 ? 'font-semibold text-ink-700' : 'font-semibold text-emerald-700'}>{e.amount < 0 ? '−' : e.amount > 0 ? '+' : ''}{formatCurrency(Math.abs(e.amount))}</p>
            <p className="text-xs text-ink-400">Balance {e.balanceAfter < 0 ? '−' : ''}{formatCurrency(Math.abs(e.balanceAfter))}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Credit a meter with money that came in outside the app. */
export function AddCreditModal({ meter, onClose, onDone }: { meter: Meter; onClose: () => void; onDone?: () => void }) {
  const dispatch = useAppDispatch();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'transfer' | 'other'>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(today());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = useCallback(async () => {
    const n = Number(amount);
    const problem = topUpProblem(n);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.topUpMeter(meter.id, { amount: n, method, reference: reference.trim() || undefined, note: note.trim() || undefined, date });
      dispatch(pushToast({ id: uid('t'), kind: 'success', message: `${formatCurrency(n)} added. ${meter.meterNumber} now holds ${formatCurrency(updated.creditBalance ?? 0)}.` }));
      void dispatch(bootstrap());
      onDone?.();
      onClose();
    } catch (err) {
      setError(reason(err));
      setSaving(false);
    }
  }, [amount, method, reference, note, date, meter.id, meter.meterNumber, dispatch, onDone, onClose]);

  const n = Number(amount);

  return (
    <Modal open onClose={onClose} title={`Add credit · ${meter.meterNumber}`} subtitle={`Now holds ${formatCurrency(creditOf(meter))}`} size="sm"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={saving} onClick={save}>Add credit</button></>}>
      <div className="space-y-4">
        <Field label="Amount received (₦)"><Input aria-label="Amount received (₦)" type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        {Number.isFinite(n) && n >= 1 && <p data-testid="credit-after" className="-mt-2 text-xs text-ink-500">The meter will hold {formatCurrency(creditOf(meter) + Math.round(n))}{meter.ratePerUnit > 0 ? `, about ${((creditOf(meter) + Math.round(n)) / meter.ratePerUnit).toLocaleString('en-NG', { maximumFractionDigits: 1 })} ${meter.unitOfMeasure}` : ''}.</p>}
        <div className="grid grid-cols-2 gap-4">
          <Field label="How it was paid">
            <Select aria-label="How it was paid" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>{TOPUP_METHODS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
          </Field>
          <Field label="Date received"><Input aria-label="Date received" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="Reference (optional)"><Input aria-label="Reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transfer reference or receipt number" /></Field>
        <Field label="Note (optional)"><Input aria-label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

/** Correct a meter's credit, up or down, with a reason that stays on record. */
export function AdjustCreditModal({ meter, onClose, onDone }: { meter: Meter; onClose: () => void; onDone?: () => void }) {
  const dispatch = useAppDispatch();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const n = Number(amount);
    const problem = adjustProblem(n, note);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      await api.adjustMeterCredit(meter.id, n, note.trim());
      dispatch(pushToast({ id: uid('t'), kind: 'success', message: `Credit on ${meter.meterNumber} adjusted.` }));
      void dispatch(bootstrap());
      onDone?.();
      onClose();
    } catch (err) {
      setError(reason(err));
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Adjust credit · ${meter.meterNumber}`} subtitle="For a mistake a top-up or reading cannot put right" size="sm"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={saving} onClick={save}>Adjust credit</button></>}>
      <div className="space-y-4">
        <Field label="Amount (₦). Use a minus to take credit away"><Input aria-label="Amount (₦)" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Reason"><Input aria-label="Reason" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why is the credit being changed?" /></Field>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

/**
 * A tenant tops up their own prepaid meter: pick or type an amount, then pay at Paystack. The credit is added when Paystack confirms
 * the payment (here on the way back, and by the webhook if they never return), so nothing changes on this page until then.
 */
export function TopUpModal({ meter, onClose }: { meter: Meter; onClose: () => void }) {
  const [amount, setAmount] = useState('');
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = Number(amount);
  const buys = amount !== '' ? unitsFor(n, meter.ratePerUnit) : null;
  const after = creditOf(meter) + (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

  const pay = async () => {
    const problem = onlineTopUpProblem(n);
    if (problem) { setError(problem); return; }
    setPaying(true);
    setError(null);
    try {
      const { authorizationUrl } = await api.topUpMeterOnline(meter.id, n);
      window.location.href = authorizationUrl;            // Paystack's hosted checkout; it sends them back to confirm
    } catch (err) {
      setError(reason(err));
      setPaying(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Top up · ${meter.meterNumber}`} subtitle={`Now holds ${formatCurrency(creditOf(meter))}`} size="sm"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={paying || !amount} onClick={pay}>{paying ? 'Taking you to Paystack…' : amount && Number.isFinite(n) && n > 0 ? `Pay ${formatCurrency(n)} with Paystack` : 'Pay with Paystack'}</button></>}>
      <div className="space-y-4">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Choose an amount</p>
          <div className="flex flex-wrap gap-2" data-testid="topup-presets">
            {TOPUP_PRESETS.map((p) => (
              <button key={p} type="button" aria-pressed={n === p} onClick={() => { setAmount(String(p)); setError(null); }}
                className={n === p ? 'btn-primary' : 'btn-secondary'}>{formatCurrency(p)}</button>
            ))}
          </div>
        </div>
        <Field label="Or enter an amount (₦)"><Input aria-label="Amount (₦)" type="number" min={MIN_ONLINE_TOPUP} value={amount} onChange={(e) => { setAmount(e.target.value); setError(null); }} /></Field>
        {buys !== null && (
          <p className="-mt-2 text-sm text-ink-600" data-testid="topup-buys">
            That buys about {buys.toLocaleString('en-NG', { maximumFractionDigits: 2 })} {meter.unitOfMeasure}, taking the meter to {formatCurrency(after)}.
          </p>
        )}
        <p className="text-xs text-ink-400">You pay securely at Paystack. The credit is added as soon as they confirm it. If you close the page first, it is added anyway.</p>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

/** Give credit back to a tenant who is leaving: money handed over outside the app, taken off the meter, with how and when on record. */
export function RefundCreditModal({ meter, onClose, onDone }: { meter: Meter; onClose: () => void; onDone?: () => void }) {
  const dispatch = useAppDispatch();
  const balance = creditOf(meter);
  const [amount, setAmount] = useState(String(Math.max(0, balance)));
  const [method, setMethod] = useState<'cash' | 'transfer' | 'other'>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const n = Number(amount);
    const problem = refundProblem(n, balance);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      await api.refundMeterCredit(meter.id, { amount: n, method, reference: reference.trim() || undefined, note: note.trim() || undefined });
      dispatch(pushToast({ id: uid('t'), kind: 'success', message: `${formatCurrency(n)} given back from ${meter.meterNumber}.` }));
      void dispatch(bootstrap());
      onDone?.();
      onClose();
    } catch (err) {
      setError(reason(err));
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Give credit back · ${meter.meterNumber}`} subtitle={`${formatCurrency(Math.max(0, balance))} is on the meter`} size="sm"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={saving} onClick={save}>Give credit back</button></>}>
      <div className="space-y-4">
        <p className="text-xs text-ink-500">Record the money you have handed back to the tenant. It comes off the meter, so the next tenant does not start with it.</p>
        <Field label="Amount (₦)"><Input aria-label="Amount (₦)" type="number" min={1} max={Math.max(1, balance)} value={amount} onChange={(e) => { setAmount(e.target.value); setError(null); }} /></Field>
        <Field label="How it was paid back">
          <Select aria-label="How it was paid back" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>{TOPUP_METHODS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
        </Field>
        <Field label="Reference (optional)"><Input aria-label="Reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transfer reference or receipt number" /></Field>
        <Field label="Note (optional)"><Input aria-label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

/**
 * On a lease that has ended: what is left on the unit's prepaid meters, to settle up with the tenant who left. Credit left is theirs, so it can
 * be given back; use past the credit is billed to them when the tenancy ends. Shown only to the staff who manage meters, and only when there is
 * a prepaid meter at all.
 */
export function MeterSettlementCard({ leaseId, ended }: { leaseId: string; ended: boolean }) {
  const user = useAppSelector(selectCurrentUser);
  const rbac = useAppSelector(selectRbac);
  const data = useAppSelector(selectData);
  const utilitiesOn = useAppSelector(selectModuleOn('utilities'));
  const mayManage = canManageMeters(user?.role, rbac);
  const [rows, setRows] = useState<SettlementRow[] | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null);
  const [key, setKey] = useState(0);

  useEffect(() => {
    if (!ended || !utilitiesOn || !mayManage) return;
    let live = true;
    api.leaseMeterSettlement(leaseId).then((r) => { if (live) setRows(r); }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [leaseId, ended, utilitiesOn, mayManage, key]);

  if (!ended || !utilitiesOn || !mayManage || !rows || rows.length === 0) return null;
  const meter = refunding ? data.meters.find((m) => m.id === refunding) : undefined;

  return (
    <div className="card p-5" data-testid="meter-settlement">
      <p className="mb-1 text-sm font-semibold text-ink-800">Prepaid meter credit</p>
      <p className="mb-3 text-xs text-ink-500">What was left on the unit&apos;s prepaid meters when the tenant moved out.</p>
      <ul className="divide-y divide-ink-100">
        {rows.map((r) => (
          <li key={r.meterId} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid="settlement-row">
            <div className="min-w-0">
              <p className="font-medium text-ink-800">{r.meterNumber} <span className="font-normal capitalize text-ink-400">· {r.type}</span></p>
              <p className="text-xs text-ink-500">
                {r.state === 'surplus' && `${formatCurrency(r.balance)} left: it is the tenant’s, so give it back (or leave it for the next tenant).`}
                {r.state === 'shortfall' && `Used ${formatCurrency(-r.balance)} past its credit and not billed.`}
                {r.state === 'settled' && 'Nothing left, nothing owing.'}
              </p>
            </div>
            {r.state === 'surplus' && <button className="btn-secondary shrink-0" onClick={() => setRefunding(r.meterId)}>Give back</button>}
          </li>
        ))}
      </ul>
      {meter && <RefundCreditModal meter={meter} onClose={() => setRefunding(null)} onDone={() => setKey((k) => k + 1)} />}
    </div>
  );
}
