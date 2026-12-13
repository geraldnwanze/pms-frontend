'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Gauge, Zap, Droplet, Flame, Activity, Receipt, Wallet, AlertTriangle, BatteryLow } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectData, selectCurrentUser, selectRbac, scopedPropertyIds } from '@/store/selectors';
import { dataActions } from '@/store/dataSlice';
import { pushToast } from '@/store/uiSlice';
import {
  PageHeader, Card, StatCard, Money, Chip, DataTable, type Column, ExportMenu,
  Modal, Field, Input, Badge,
} from '@/components/ui';
import { unbilledUnits } from '@/lib/deposit';
import { canManageMeters } from '@/lib/usage';
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';
import { AddCreditModal, AdjustCreditModal, CreditBadge, CreditHistory, CreditPanel, RefundCreditModal } from '@/components/MeterCredit';
import { creditExportRows, creditOf, isPrepaid, leftLabel, readingCost } from '@/config/credit';
import { formatCurrency } from '@/lib/format';
import { BulkBillModal } from '@/components/BulkBillModal';
import { RecentBulkRuns } from '@/components/RecentBulkRuns';
import { formatDate, today, uid, classNames } from '@/lib/format';
import type { BillPreview, Meter, MeterType } from '@/types';

const METER_META: Record<MeterType, { label: string; icon: React.ReactNode; tone: string }> = {
  electricity: { label: 'Electricity', icon: <Zap className="h-4 w-4" />, tone: 'text-amber-600 bg-amber-50' },
  water: { label: 'Water', icon: <Droplet className="h-4 w-4" />, tone: 'text-blue-600 bg-blue-50' },
  gas: { label: 'Gas', icon: <Flame className="h-4 w-4" />, tone: 'text-red-600 bg-red-50' },
  other: { label: 'Other', icon: <Activity className="h-4 w-4" />, tone: 'text-ink-600 bg-ink-100' },
};
const TYPE_FILTERS: { key: MeterType | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'electricity', label: 'Electricity' },
  { key: 'water', label: 'Water' },
  { key: 'gas', label: 'Gas' },
  { key: 'other', label: 'Other' },
];

// What has been read since the tenant was last billed (a never-billed meter starts from its previous reading).
const consumption = (m: Meter) => unbilledUnits(m);
const billable = (m: Meter) => Math.round(consumption(m) * m.ratePerUnit);

export function Utilities() {
  const data = useAppSelector(selectData);
  const user = useAppSelector(selectCurrentUser);
  const scoped = useAppSelector(scopedPropertyIds);
  const [type, setType] = useState<MeterType | 'all'>('all');
  // A manager alert links here as ?credit=out (or low) to show just the meters that need attention.
  const wantedCredit = useSearchParams()?.get('credit');
  const [credit, setCredit] = useState<'all' | 'low' | 'out' | 'postpaid'>(wantedCredit === 'low' || wantedCredit === 'out' ? wantedCredit : 'all');
  const [bulk, setBulk] = useState(false);
  const [runsKey, setRunsKey] = useState(0);
  // An invoice's "See readings" link arrives as ?meter=<id> and opens that meter.
  const wanted = useSearchParams()?.get('meter') ?? null;
  const [readingFor, setReadingFor] = useState<string | null>(wanted && data.meters.some((m) => m.id === wanted) ? wanted : null);

  const all = useMemo(
    () => data.meters.filter((m) => scoped.has(m.propertyId)).slice().sort((a, b) => a.meterNumber.localeCompare(b.meterNumber)),
    [data.meters, scoped],
  );
  const byType = type === 'all' ? all : all.filter((m) => m.type === type);
  const rows = credit === 'all' ? byType
    : credit === 'postpaid' ? byType.filter((m) => !isPrepaid(m))
      : byType.filter((m) => isPrepaid(m) && m.creditState === credit);

  // The server decides who may bill meters and what is ready; the button follows the rules it sends, and the count is
  // its own dry run (a meter is ready when it could be billed to someone today), asked again whenever a run finishes.
  const rbac = useAppSelector(selectRbac);
  const canManage = canManageMeters(user?.role, rbac);
  const [readyCount, setReadyCount] = useState(0);
  const scopeKey = Array.from(scoped).sort().join(',');
  useEffect(() => {
    if (!canManage) { setReadyCount(0); return; }
    let live = true;
    api.billAllMeters({ propertyIds: scopeKey ? scopeKey.split(',') : [], dryRun: true })
      .then((r) => live && setReadyCount(r.meters))
      .catch(() => live && setReadyCount(0));
    return () => { live = false; };
  }, [canManage, scopeKey, runsKey]);

  const propName = (id: string) => data.properties.find((p) => p.id === id)?.name ?? '—';
  const unitCode = (id?: string) => id ? (data.units.find((u) => u.id === id)?.code ?? '—') : 'Common';
  const prepaidMeters = all.filter(isPrepaid);
  const creditHeld = prepaidMeters.reduce((s, m) => s + Math.max(0, creditOf(m)), 0);
  const lowCount = prepaidMeters.filter((m) => m.creditState === 'low').length;
  const outCount = prepaidMeters.filter((m) => m.creditState === 'out').length;
  const postpaidCount = all.length - prepaidMeters.length;

  const exportRows = creditExportRows(rows, propName, unitCode);

  const columns: Column<Meter>[] = [
    { key: 'meter', header: 'Meter', sortValue: (m) => m.meterNumber, render: (m) => <div className="flex items-center gap-2.5"><span className={classNames('flex h-8 w-8 items-center justify-center rounded-lg', METER_META[m.type].tone)}>{METER_META[m.type].icon}</span><div><p className="font-semibold text-ink-800">{m.meterNumber}</p><p className="text-xs text-ink-400">{METER_META[m.type].label}</p></div></div> },
    { key: 'loc', header: 'Location', sortValue: (m) => propName(m.propertyId), render: (m) => <div><p className="text-sm text-ink-700">{unitCode(m.unitId) === 'Common' ? 'Common area' : `Unit ${unitCode(m.unitId)}`}</p><p className="text-xs text-ink-400">{propName(m.propertyId)}</p></div> },
    { key: 'reading', header: 'Current reading', align: 'right', sortValue: (m) => m.currentReading, render: (m) => <div><p className="font-medium text-ink-800">{m.currentReading.toLocaleString()} <span className="text-xs text-ink-400">{m.unitOfMeasure}</span></p><p className="text-xs text-ink-400">{isPrepaid(m) ? 'charged to' : 'billed to'} {(m.billedReading ?? m.previousReading).toLocaleString()}</p></div> },
    { key: 'credit', header: 'Credit', align: 'right', sortValue: (m) => (isPrepaid(m) ? creditOf(m) : Number.NEGATIVE_INFINITY),
      render: (m) => isPrepaid(m)
        ? <div data-testid="credit-cell"><p className="font-semibold text-ink-800">{creditOf(m) < 0 ? '−' : ''}{formatCurrency(Math.abs(creditOf(m)))}</p><p className="text-xs text-ink-400">{leftLabel(m)}</p><span className="mt-0.5 inline-block"><CreditBadge meter={m} /></span></div>
        : <div data-testid="credit-cell"><Badge tone="gray">Postpaid</Badge><p className="mt-0.5 text-xs text-ink-400">{consumption(m).toLocaleString()} {m.unitOfMeasure} unbilled · <Money value={billable(m)} /></p></div> },
    { key: 'asof', header: 'Last read', align: 'right', sortValue: (m) => m.creditAsOf ?? '', render: (m) => <span className="text-sm text-ink-600">{isPrepaid(m) && m.creditAsOf ? formatDate(m.creditAsOf) : '—'}</span> },
  ];

  return (
    <div>
      <PageHeader title="Utilities & Meters" subtitle="Track consumption and bill tenants accurately"
        actions={<>
          {canManage && readyCount > 0 && <button className="btn-primary" onClick={() => setBulk(true)}><Receipt className="h-4 w-4" /> Bill all ready ({readyCount})</button>}
          <ExportMenu filename="meters" title="Utility meters" rows={exportRows} size="md" />
        </>} />

      <div className={classNames('mb-5 grid grid-cols-2 gap-3', postpaidCount > 0 ? 'lg:grid-cols-5' : 'lg:grid-cols-4')} data-testid="meter-stats">
        <StatCard label="Meters" value={all.length} icon={<Gauge className="h-5 w-5" />} tone="blue" />
        <StatCard label="Credit held" value={<Money value={creditHeld} />} icon={<Wallet className="h-5 w-5" />} tone="green" hint={`${prepaidMeters.length} prepaid`} />
        <StatCard label="Running low" value={lowCount} icon={<BatteryLow className="h-5 w-5" />} tone="amber" />
        <StatCard label="Out of credit" value={outCount} icon={<AlertTriangle className="h-5 w-5" />} tone="red" />
        {postpaidCount > 0 && <StatCard label="Still postpaid" value={postpaidCount} icon={<Receipt className="h-5 w-5" />} tone="purple" hint="billed by invoice" />}
      </div>

      {canManage && <RecentBulkRuns propertyIds={Array.from(scoped)} refreshKey={runsKey} />}

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {TYPE_FILTERS.map((f) => (
          <Chip key={f.key} active={type === f.key} onClick={() => setType(f.key)}>
            {f.label}{f.key !== 'all' && <span className={classNames('ml-1', type === f.key ? 'text-white/80' : 'text-ink-400')}>{all.filter((m) => m.type === f.key).length}</span>}
          </Chip>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5" data-testid="credit-filters">
        {([['all', 'All meters', all.length], ['low', 'Running low', lowCount], ['out', 'Out of credit', outCount], ...(postpaidCount > 0 ? [['postpaid', 'Still postpaid', postpaidCount]] as const : [])] as const).map(([key, label, n]) => (
          <Chip key={key} active={credit === key} onClick={() => setCredit(key)}>
            {label}{key !== 'all' && <span className={classNames('ml-1', credit === key ? 'text-white/80' : 'text-ink-400')}>{n}</span>}
          </Chip>
        ))}
      </div>

      <Card padded={false}>
        <DataTable columns={columns} rows={rows} keyOf={(m) => m.id}
          onRowClick={(m) => setReadingFor(m.id)}
          searchable searchAccessor={(m) => `${m.meterNumber} ${METER_META[m.type].label} ${propName(m.propertyId)}`} searchPlaceholder="Search meters…"
          initialSort={{ key: 'meter', dir: 'asc' }}
          toolbar={<span className="text-xs text-ink-400">{canManage ? 'Click a meter to log a reading or add credit' : 'Click a meter to see its credit and readings'}</span>} />
      </Card>

      {bulk && <BulkBillModal propertyIds={Array.from(scoped)} onClose={() => setBulk(false)} onBilled={() => setRunsKey((k) => k + 1)} />}
      {readingFor && <ReadingModal meterId={readingFor} onClose={() => setReadingFor(null)} />}
    </div>
  );
}

export function ReadingModal({ meterId, onClose }: { meterId: string; onClose: () => void }) {
  const dispatch = useAppDispatch();
  const user = useAppSelector(selectCurrentUser);
  const data = useAppSelector(selectData);
  const m = data.meters.find((x) => x.id === meterId);
  const rbac = useAppSelector(selectRbac);
  const [value, setValue] = useState(m?.currentReading ?? 0);
  const [date, setDate] = useState(today());
  const [creditDialog, setCreditDialog] = useState<'add' | 'adjust' | 'refund' | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [switching, setSwitching] = useState(false);

  const mayManage = canManageMeters(user?.role, rbac);
  const isPre = !!m && isPrepaid(m);
  // A reading typed above the current one is previewed as if it were logged: "Log & bill" does both, in that order.
  const typed = Number(value);
  const ahead = !!m && Number.isFinite(typed) && typed > m.currentReading;
  const below = !!m && typed < m.currentReading;

  // What billing would raise is worked out by the server (the one place that knows who is billed, from when, and what falls
  // due), asked again as a typed reading settles. Until its answer arrives nothing can be billed.
  const [preview, setPreview] = useState<BillPreview | null>(null);
  const [pending, setPending] = useState(true);
  const [previewFailed, setPreviewFailed] = useState(false);
  const previewMeterId = m?.id;
  const typedKey = ahead ? typed : null;
  useEffect(() => {
    if (!previewMeterId || !mayManage || isPre) return;
    let live = true;
    setPending(true);
    const t = setTimeout(() => {
      api.previewMeterBill(previewMeterId, typedKey ?? undefined)
        .then((r) => { if (live) { setPreview(r); setPreviewFailed(false); setPending(false); } })
        .catch(() => { if (live) { setPreview(null); setPreviewFailed(true); setPending(false); } });
    }, typedKey === null ? 0 : 300);
    return () => { live = false; clearTimeout(t); };
  }, [previewMeterId, mayManage, isPre, typedKey]);

  if (!m) return null;
  // What the typed reading adds on top of the current one; the invoice card below prices everything since the last bill.
  const added = ahead ? Math.round((typed - m.currentReading) * 1000) / 1000 : 0;
  const canBill = mayManage && !isPre && !pending && !!preview?.ok;
  const cost = isPre ? readingCost(m, typed) : 0;
  const noRate = isPre && !(m.ratePerUnit > 0);
  const switchToPrepaid = async () => {
    setSwitching(true);
    try {
      await api.makeMeterPrepaid(m.id);
      dispatch(pushToast({ id: uid('t'), kind: 'success', message: `${m.meterNumber} is now prepaid.` }));
      void dispatch(bootstrap());
      onClose();
    } catch (err) {
      dispatch(pushToast({ id: uid('t'), kind: 'error', message: err instanceof ApiError ? Object.values(err.errors ?? {}).flat()[0] ?? err.message : 'That did not work. Try again.' }));
      setSwitching(false);
    }
  };
  const bill = () => {
    dispatch(dataActions.billMeter({ meterId: m.id, actorId: user!.id }));
    dispatch(pushToast({ id: uid('t'), kind: 'success', message: `Billing ${m.meterNumber} to the tenant.` }));
    onClose();
  };
  const logAndBill = () => {
    dispatch(dataActions.addMeterReading({ meterId: m.id, value: typed, date }));
    dispatch(dataActions.billMeter({ meterId: m.id, actorId: user!.id }));
    dispatch(pushToast({ id: uid('t'), kind: 'success', message: `Reading logged and ${m.meterNumber} billed to the tenant.` }));
    onClose();
  };
  const submit = () => {
    if (value < m.currentReading) { dispatch(pushToast({ id: uid('t'), kind: 'error', message: 'New reading cannot be below the current reading.' })); return; }
    dispatch(dataActions.addMeterReading({ meterId: m.id, value: Number(value), date }));
    dispatch(pushToast({ id: uid('t'), kind: 'success', message: `Reading logged for ${m.meterNumber}.` }));
    onClose();
  };

  return (
    <>
    <Modal open onClose={onClose} title={`${mayManage ? 'Log reading' : 'Readings'} · ${m.meterNumber}`} subtitle={METER_META[m.type].label} size="sm"
      footer={!mayManage ? <button className="btn-secondary" onClick={onClose}>Done</button> : <><button className="btn-secondary" onClick={onClose}>Cancel</button>{canBill && <button className="btn-secondary" onClick={ahead ? logAndBill : bill}>{ahead ? 'Log & bill' : 'Bill'} ₦{preview?.ok ? preview.total.toLocaleString('en-NG') : 0}{ahead ? '' : ' to tenant'}</button>}<button className="btn-primary" disabled={below || noRate} onClick={submit}>Log reading</button></>}>
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-lg bg-ink-50 p-3 text-sm">
          <span className="text-ink-500">Current reading</span>
          <span className="font-semibold text-ink-800">{m.currentReading.toLocaleString()} {m.unitOfMeasure}</span>
        </div>
        {isPre && <CreditPanel meter={m} className="rounded-lg border border-ink-200 p-3" />}
        {isPre && mayManage && (
          <div className="-mt-1 flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => setCreditDialog('add')}>Add credit</button>
            <button className="btn-ghost text-xs" onClick={() => setCreditDialog('adjust')}>Adjust credit</button>
            {creditOf(m) > 0 && <button className="btn-ghost text-xs" onClick={() => setCreditDialog('refund')}>Give credit back</button>}
          </div>
        )}
        {!mayManage && !isPre && (
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg bg-ink-50 p-3"><p className="text-xs text-ink-400">Rate</p><p className="font-semibold text-ink-800">₦{m.ratePerUnit.toLocaleString('en-NG')} per {m.unitOfMeasure}</p></div>
            <div className="rounded-lg bg-ink-50 p-3"><p className="text-xs text-ink-400">Not yet billed</p><p className="font-semibold text-ink-800">{consumption(m).toLocaleString()} {m.unitOfMeasure}</p></div>
          </div>
        )}
        {mayManage && (
          <div className="grid grid-cols-2 gap-4">
            <Field label={`New reading (${m.unitOfMeasure})`}><Input aria-label={`New reading (${m.unitOfMeasure})`} type="number" value={value} aria-invalid={below} onChange={(e) => setValue(Number(e.target.value))} /></Field>
            <Field label="Date"><Input aria-label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          </div>
        )}
        {mayManage && below && (
          <p role="alert" data-testid="reading-below" className="-mt-2 text-sm text-red-600">Not below the current reading ({m.currentReading.toLocaleString()} {m.unitOfMeasure}).</p>
        )}
        {mayManage && ahead && !isPre && (
          <div data-testid="reading-adds" className="flex items-center justify-between gap-3 rounded-lg border border-brand-100 bg-brand-50/50 p-3 text-sm">
            <span className="text-ink-600">This reading adds {added.toLocaleString()} {m.unitOfMeasure} × ₦{m.ratePerUnit.toLocaleString('en-NG')}</span>
            <Money value={Math.round(added * m.ratePerUnit)} className="font-bold text-brand-700" />
          </div>
        )}
        {noRate && mayManage && <p role="alert" data-testid="no-rate" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Set a rate per unit on this meter before recording a reading: use is charged at the rate, so a reading could not be taken off the credit.</p>}
        {isPre && mayManage && ahead && !noRate && (
          <div data-testid="reading-takes" className="rounded-lg border border-brand-100 bg-brand-50/50 p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-600">This reading uses {(Math.round((typed - (m.billedReading ?? m.currentReading)) * 1000) / 1000).toLocaleString()} {m.unitOfMeasure} × ₦{m.ratePerUnit.toLocaleString('en-NG')}, taken off the credit</span>
              <Money value={cost} className="font-bold text-brand-700" />
            </div>
            <p className="mt-1 text-xs text-ink-500" data-testid="reading-after">{creditOf(m) - cost < 0 ? `More than the credit left: the meter will be overdrawn by ${formatCurrency(cost - creditOf(m))}.` : `It will hold ${formatCurrency(creditOf(m) - cost)} afterwards.`}</p>
          </div>
        )}
        {mayManage && !isPre && <BillPreviewCard meter={m} preview={preview} pending={pending} failed={previewFailed} typed={ahead} />}
        {mayManage && !isPre && (
          <button className="text-left text-xs font-medium text-brand-600 hover:underline disabled:opacity-50" disabled={switching} onClick={switchToPrepaid} data-testid="make-prepaid">Switch this meter to prepaid</button>
        )}
        {isPre && (
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-400">Top-ups and use</p>
            <CreditHistory meter={m} refreshKey={historyKey} limit={6} />
          </div>
        )}
        {m.history.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-400">Recent readings</p>
            <div className="space-y-1">
              {m.history.slice(-4).reverse().map((h, i) => (
                <div key={i} className="flex items-center justify-between text-sm"><span className="text-ink-500">{formatDate(h.date)}</span><span className="text-ink-700">{h.value.toLocaleString()} {m.unitOfMeasure}</span></div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
    {creditDialog === 'add' && <AddCreditModal meter={m} onClose={() => setCreditDialog(null)} onDone={() => setHistoryKey((k) => k + 1)} />}
    {creditDialog === 'refund' && <RefundCreditModal meter={m} onClose={() => setCreditDialog(null)} onDone={() => setHistoryKey((k) => k + 1)} />}
    {creditDialog === 'adjust' && <AdjustCreditModal meter={m} onClose={() => setCreditDialog(null)} onDone={() => setHistoryKey((k) => k + 1)} />}
    </>
  );
}

/** What "Bill to tenant" would raise, shown before it is clicked (or why it cannot be billed). */
export function BillPreviewCard({ meter, preview, pending, failed, typed }: { meter: Meter; preview: BillPreview | null; pending?: boolean; failed?: boolean; typed?: boolean }) {
  if (pending || failed || !preview) {
    return (
      <div data-testid="bill-preview" className="rounded-lg border border-ink-200 bg-ink-50 p-3 text-sm text-ink-500">
        <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-ink-400">Bill to tenant</p>
        {failed && !pending ? 'Could not check what billing would raise. Try again in a moment.' : 'Checking what billing would raise…'}
      </div>
    );
  }
  if (!preview.ok) {
    return (
      <div data-testid="bill-preview" className="rounded-lg border border-ink-200 bg-ink-50 p-3 text-sm text-ink-500">
        <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-ink-400">Bill to tenant</p>
        {preview.reason}
        {typed && <span className="mt-1 block text-xs text-ink-400">This is for the reading you typed, not yet logged.</span>}
      </div>
    );
  }
  return (
    <div data-testid="bill-preview" className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-sm">
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700">{typed ? 'Invoice if you log this reading and bill' : 'Invoice if billed now'}</p>
      {preview.final && <p data-testid="final-note" className="mb-1.5 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">Final bill: {preview.tenantName} moved out{preview.endedOn ? ` on ${formatDate(preview.endedOn)}` : ''}. This is their last use.</p>}
      <div className="space-y-1">
        <div className="flex justify-between gap-3"><span className="text-ink-500">To</span><span className="text-right font-medium text-ink-800">{preview.tenantName} · {preview.leaseCode}</span></div>
        <div className="flex justify-between gap-3"><span className="text-ink-500">Due</span><span className="text-ink-800">{formatDate(preview.dueDate)}</span></div>
        <div className="flex justify-between gap-3">
          <span className="text-ink-500">{preview.from.toLocaleString()} → {preview.to.toLocaleString()} {meter.unitOfMeasure} · {preview.units.toLocaleString()} × ₦{preview.rate.toLocaleString('en-NG')}</span>
          <Money value={preview.total} className="font-bold text-emerald-700" />
        </div>
      </div>
    </div>
  );
}
