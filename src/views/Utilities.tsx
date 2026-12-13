'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Gauge, Zap, Droplet, Flame, Activity, Wallet, AlertTriangle, BatteryLow } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectData, selectCurrentUser, selectRbac, scopedPropertyIds } from '@/store/selectors';
import { dataActions } from '@/store/dataSlice';
import { pushToast } from '@/store/uiSlice';
import {
  PageHeader, Card, StatCard, Money, Chip, DataTable, type Column, ExportMenu,
  Modal, Field, Input,
} from '@/components/ui';
import { canManageMeters } from '@/lib/usage';
import { AddCreditModal, AdjustCreditModal, CreditBadge, CreditHistory, CreditPanel, RefundCreditModal } from '@/components/MeterCredit';
import { creditExportRows, creditOf, leftLabel, readingCost } from '@/config/credit';
import { formatCurrency } from '@/lib/format';
import { formatDate, today, uid, classNames } from '@/lib/format';
import type { Meter, MeterType } from '@/types';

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

export function Utilities() {
  const data = useAppSelector(selectData);
  const user = useAppSelector(selectCurrentUser);
  const scoped = useAppSelector(scopedPropertyIds);
  const [type, setType] = useState<MeterType | 'all'>('all');
  // A manager alert links here as ?credit=out (or low) to show just the meters that need attention.
  const wantedCredit = useSearchParams()?.get('credit');
  const [credit, setCredit] = useState<'all' | 'low' | 'out'>(wantedCredit === 'low' || wantedCredit === 'out' ? wantedCredit : 'all');
  // An invoice's "See readings" link arrives as ?meter=<id> and opens that meter.
  const wanted = useSearchParams()?.get('meter') ?? null;
  const [readingFor, setReadingFor] = useState<string | null>(wanted && data.meters.some((m) => m.id === wanted) ? wanted : null);

  const all = useMemo(
    () => data.meters.filter((m) => scoped.has(m.propertyId)).slice().sort((a, b) => a.meterNumber.localeCompare(b.meterNumber)),
    [data.meters, scoped],
  );
  const byType = type === 'all' ? all : all.filter((m) => m.type === type);
  const rows = credit === 'all' ? byType : byType.filter((m) => m.creditState === credit);

  // The server decides who may manage meters; the wording follows the rules it sends.
  const rbac = useAppSelector(selectRbac);
  const canManage = canManageMeters(user?.role, rbac);
  const propName = (id: string) => data.properties.find((p) => p.id === id)?.name ?? '—';
  const unitCode = (id?: string) => id ? (data.units.find((u) => u.id === id)?.code ?? '—') : 'Common';
  const creditHeld = all.reduce((s, m) => s + Math.max(0, creditOf(m)), 0);
  const lowCount = all.filter((m) => m.creditState === 'low').length;
  const outCount = all.filter((m) => m.creditState === 'out').length;

  const exportRows = creditExportRows(rows, propName, unitCode);

  const columns: Column<Meter>[] = [
    { key: 'meter', header: 'Meter', sortValue: (m) => m.meterNumber, render: (m) => <div className="flex items-center gap-2.5"><span className={classNames('flex h-8 w-8 items-center justify-center rounded-lg', METER_META[m.type].tone)}>{METER_META[m.type].icon}</span><div><p className="font-semibold text-ink-800">{m.meterNumber}</p><p className="text-xs text-ink-400">{METER_META[m.type].label}</p></div></div> },
    { key: 'loc', header: 'Location', sortValue: (m) => propName(m.propertyId), render: (m) => <div><p className="text-sm text-ink-700">{unitCode(m.unitId) === 'Common' ? 'Common area' : `Unit ${unitCode(m.unitId)}`}</p><p className="text-xs text-ink-400">{propName(m.propertyId)}</p></div> },
    { key: 'reading', header: 'Current reading', align: 'right', sortValue: (m) => m.currentReading, render: (m) => <div><p className="font-medium text-ink-800">{m.currentReading.toLocaleString()} <span className="text-xs text-ink-400">{m.unitOfMeasure}</span></p><p className="text-xs text-ink-400">charged to {(m.billedReading ?? m.previousReading).toLocaleString()}</p></div> },
    { key: 'credit', header: 'Credit', align: 'right', sortValue: (m) => creditOf(m),
      render: (m) => <div data-testid="credit-cell"><p className="font-semibold text-ink-800">{creditOf(m) < 0 ? '−' : ''}{formatCurrency(Math.abs(creditOf(m)))}</p><p className="text-xs text-ink-400">{leftLabel(m)}</p><span className="mt-0.5 inline-block"><CreditBadge meter={m} /></span></div> },
    { key: 'asof', header: 'Last read', align: 'right', sortValue: (m) => m.creditAsOf ?? '', render: (m) => <span className="text-sm text-ink-600">{m.creditAsOf ? formatDate(m.creditAsOf) : '—'}</span> },
  ];

  return (
    <div>
      <PageHeader title="Utilities & Meters" subtitle="Prepaid meters: readings, credit and top-ups"
        actions={<ExportMenu filename="meters" title="Utility meters" rows={exportRows} size="md" />} />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="meter-stats">
        <StatCard label="Meters" value={all.length} icon={<Gauge className="h-5 w-5" />} tone="blue" />
        <StatCard label="Credit held" value={<Money value={creditHeld} />} icon={<Wallet className="h-5 w-5" />} tone="green" hint={`across ${all.length} meter${all.length === 1 ? '' : 's'}`} />
        <StatCard label="Running low" value={lowCount} icon={<BatteryLow className="h-5 w-5" />} tone="amber" />
        <StatCard label="Out of credit" value={outCount} icon={<AlertTriangle className="h-5 w-5" />} tone="red" />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {TYPE_FILTERS.map((f) => (
          <Chip key={f.key} active={type === f.key} onClick={() => setType(f.key)}>
            {f.label}{f.key !== 'all' && <span className={classNames('ml-1', type === f.key ? 'text-white/80' : 'text-ink-400')}>{all.filter((m) => m.type === f.key).length}</span>}
          </Chip>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5" data-testid="credit-filters">
        {([['all', 'All meters', all.length], ['low', 'Running low', lowCount], ['out', 'Out of credit', outCount]] as const).map(([key, label, n]) => (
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

  const mayManage = canManageMeters(user?.role, rbac);
  // A reading typed above the current one is previewed as if it were logged: what it would take off the credit is shown first.
  const typed = Number(value);
  const ahead = !!m && Number.isFinite(typed) && typed > m.currentReading;
  const below = !!m && typed < m.currentReading;

  if (!m) return null;
  const cost = readingCost(m, typed);
  const noRate = !(m.ratePerUnit > 0);
  const submit = () => {
    if (value < m.currentReading) { dispatch(pushToast({ id: uid('t'), kind: 'error', message: 'New reading cannot be below the current reading.' })); return; }
    dispatch(dataActions.addMeterReading({ meterId: m.id, value: Number(value), date }));
    dispatch(pushToast({ id: uid('t'), kind: 'success', message: `Reading logged for ${m.meterNumber}.` }));
    onClose();
  };

  return (
    <>
    <Modal open onClose={onClose} title={`${mayManage ? 'Log reading' : 'Readings'} · ${m.meterNumber}`} subtitle={METER_META[m.type].label} size="sm"
      footer={!mayManage ? <button className="btn-secondary" onClick={onClose}>Done</button> : <><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={below || noRate} onClick={submit}>Log reading</button></>}>
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-lg bg-ink-50 p-3 text-sm">
          <span className="text-ink-500">Current reading</span>
          <span className="font-semibold text-ink-800">{m.currentReading.toLocaleString()} {m.unitOfMeasure}</span>
        </div>
        <CreditPanel meter={m} className="rounded-lg border border-ink-200 p-3" />
        {mayManage && (
          <div className="-mt-1 flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => setCreditDialog('add')}>Add credit</button>
            <button className="btn-ghost text-xs" onClick={() => setCreditDialog('adjust')}>Adjust credit</button>
            {creditOf(m) > 0 && <button className="btn-ghost text-xs" onClick={() => setCreditDialog('refund')}>Give credit back</button>}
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
        {noRate && mayManage && <p role="alert" data-testid="no-rate" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Set a rate per unit on this meter before recording a reading: use is charged at the rate, so a reading could not be taken off the credit.</p>}
        {mayManage && ahead && !noRate && (
          <div data-testid="reading-takes" className="rounded-lg border border-brand-100 bg-brand-50/50 p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-ink-600">This reading uses {(Math.round((typed - (m.billedReading ?? m.currentReading)) * 1000) / 1000).toLocaleString()} {m.unitOfMeasure} × ₦{m.ratePerUnit.toLocaleString('en-NG')}, taken off the credit</span>
              <Money value={cost} className="font-bold text-brand-700" />
            </div>
            <p className="mt-1 text-xs text-ink-500" data-testid="reading-after">{creditOf(m) - cost < 0 ? `More than the credit left: the meter will be overdrawn by ${formatCurrency(cost - creditOf(m))}.` : `It will hold ${formatCurrency(creditOf(m) - cost)} afterwards.`}</p>
          </div>
        )}
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-400">Top-ups and use</p>
          <CreditHistory meter={m} refreshKey={historyKey} limit={6} />
        </div>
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
