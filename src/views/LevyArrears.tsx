'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileText, Send } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectCurrentUser, selectData } from '@/store/selectors';
import { pushToast } from '@/store/uiSlice';
import { Badge, Card, EmptyState, ExportMenu, Field, Input, Modal, Select, StatCard } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatCurrency, formatDate, uid } from '@/lib/format';
import {
  AGEING_BUCKETS, arrearsExportRows, canManageLevies, rateLabel, statementExportRows, worstBucketLabel,
  type ArrearsRow, type DemandNoticeRow, type LevyArrears, type LevyCharge, type LevyStatement, type NoticeOutcome,
} from '@/config/levies';

const reason = (err: unknown) => (err instanceof ApiError ? Object.values(err.errors ?? {}).flat()[0] ?? err.message : 'That did not work. Try again.');
const key = (r: ArrearsRow) => `${r.unitId}|${r.payerId ?? ''}`;

/** Who owes what on levies: the position per unit, ageing, a statement for each, and demand notices for what is overdue. */
export function LevyArrearsPanel({ charges }: { charges: LevyCharge[] }) {
  const dispatch = useAppDispatch();
  const user = useAppSelector(selectCurrentUser);
  const data = useAppSelector(selectData);
  const canSend = canManageLevies(user?.role);

  const [propertyId, setPropertyId] = useState('');
  const [chargeId, setChargeId] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(true);
  const [report, setReport] = useState<LevyArrears | null>(null);
  const [notices, setNotices] = useState<DemandNoticeRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [statementFor, setStatementFor] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<NoticeOutcome | null>(null);

  const load = useCallback(() => {
    api.levyArrears({ propertyId: propertyId || undefined, chargeId: chargeId || undefined, overdue: overdueOnly })
      .then((r) => { setReport(r); setFailed(false); setPicked(new Set()); })
      .catch(() => setFailed(true));
    api.demandNotices(propertyId || undefined).then(setNotices).catch(() => setNotices([]));
  }, [propertyId, chargeId, overdueOnly]);
  useEffect(load, [load]);

  const rows = report?.units ?? [];
  const chargeChoices = useMemo(() => charges.filter((c) => !propertyId || c.propertyId === propertyId), [charges, propertyId]);
  const allPicked = rows.length > 0 && rows.every((r) => picked.has(key(r)));
  const toggle = (r: ArrearsRow) => setPicked((p) => { const n = new Set(p); n.has(key(r)) ? n.delete(key(r)) : n.add(key(r)); return n; });
  const unitIdsPicked = () => Array.from(new Set(rows.filter((r) => picked.has(key(r))).map((r) => r.unitId)));

  const send = async (note: string) => {
    setSending(true);
    try {
      const result = await api.sendDemandNotices(unitIdsPicked(), note.trim() || undefined);
      setOutcome(result);
      dispatch(pushToast({ id: uid('t'), kind: result.issued > 0 ? 'success' : 'error', message: result.issued > 0 ? `${result.issued} demand notice${result.issued === 1 ? '' : 's'} sent.` : 'No notice was sent.' }));
      load();
    } catch (err) {
      dispatch(pushToast({ id: uid('t'), kind: 'error', message: reason(err) }));
    } finally {
      setSending(false);
    }
  };

  const s = report?.summary;

  return (
    <div>
      <Card className="mb-4">
        <div className="grid items-end gap-3 sm:grid-cols-4">
          <Field label="Property">
            <Select aria-label="Property" value={propertyId} onChange={(e) => { setPropertyId(e.target.value); setChargeId(''); }}>
              <option value="">All properties</option>
              {data.properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          <Field label="Charge">
            <Select aria-label="Charge" value={chargeId} onChange={(e) => setChargeId(e.target.value)}>
              <option value="">All charges</option>
              {chargeChoices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm text-ink-700 sm:col-span-2">
            <input type="checkbox" className="h-3.5 w-3.5 accent-brand-600" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
            Only units with something overdue
          </label>
        </div>
      </Card>

      {failed && <p role="alert" className="mb-4 text-sm text-red-600">Couldn’t load the arrears. Try again in a moment.</p>}

      {s && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="arrears-summary">
            <StatCard label="Billed" value={formatCurrency(s.billed)} tone="blue" />
            <StatCard label="Collected" value={formatCurrency(s.collected)} tone="green" />
            <StatCard label="Outstanding" value={formatCurrency(s.outstanding)} tone="amber" hint={`${s.unitsOwing} unit${s.unitsOwing === 1 ? '' : 's'}`} />
            <StatCard label="Overdue" value={formatCurrency(s.overdue)} tone="red" />
            <StatCard label="Collected of what is due" value={rateLabel(s.collectionRate)} tone="purple" />
          </div>

          <Card className="mb-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-400">What is owed, by how late it is</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5" data-testid="ageing">
              {AGEING_BUCKETS.map((b) => (
                <div key={b.key} data-testid={`ageing-${b.key}`}>
                  <p className="text-xs text-ink-500">{b.label}</p>
                  <p className="text-sm font-semibold text-ink-900">{formatCurrency(s.ageing[b.key])}</p>
                </div>
              ))}
            </div>
          </Card>

          {report.byCharge.length > 1 && (
            <Card className="mb-4 overflow-x-auto p-0">
              <table className="w-full text-sm" data-testid="by-charge">
                <thead><tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400"><th className="px-4 py-3 font-semibold">Charge</th><th className="px-4 py-3 text-right font-semibold">Billed</th><th className="px-4 py-3 text-right font-semibold">Collected</th><th className="px-4 py-3 text-right font-semibold">Outstanding</th></tr></thead>
                <tbody className="divide-y divide-ink-50">
                  {report.byCharge.map((c) => (
                    <tr key={c.chargeId ?? c.name}><td className="px-4 py-2.5 font-medium text-ink-900">{c.name}</td><td className="px-4 py-2.5 text-right">{formatCurrency(c.billed)}</td><td className="px-4 py-2.5 text-right">{formatCurrency(c.collected)}</td><td className="px-4 py-2.5 text-right">{formatCurrency(c.outstanding)}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}

      {report && rows.length === 0 ? (
        <Card><EmptyState icon={<FileText className="h-6 w-6" />} title={overdueOnly ? 'Nothing is overdue' : 'Nothing is owed'} description="Units appear here when a levy invoice is not paid by its due date." /></Card>
      ) : report && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-500">{rows.length} unit{rows.length === 1 ? '' : 's'}{picked.size > 0 && <> · <strong>{picked.size}</strong> selected</>}</p>
            <div className="flex items-center gap-2">
              <ExportMenu filename="levy-arrears" title="Levy arrears" rows={arrearsExportRows(rows)} size="md" />
              {canSend && <button className="btn-primary" disabled={picked.size === 0 || sending} onClick={() => send('')}><Send className="h-4 w-4" /> Send demand notice{picked.size > 1 ? 's' : ''}</button>}
            </div>
          </div>
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm" data-testid="arrears">
              <thead>
                <tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400">
                  {canSend && <th className="w-10 px-4 py-3"><input type="checkbox" aria-label="Select all" className="accent-brand-600" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map(key)))} /></th>}
                  <th className="px-4 py-3 font-semibold">Unit</th><th className="px-4 py-3 font-semibold">Billed to</th>
                  <th className="px-4 py-3 text-right font-semibold">Overdue</th><th className="px-4 py-3 text-right font-semibold">Outstanding</th>
                  <th className="px-4 py-3 font-semibold">Late</th><th className="px-4 py-3 font-semibold">Notices</th><th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-50">
                {rows.map((r) => (
                  <tr key={key(r)} data-testid="arrears-row">
                    {canSend && <td className="px-4 py-3"><input type="checkbox" aria-label={`Select ${r.unit}`} className="accent-brand-600" checked={picked.has(key(r))} onChange={() => toggle(r)} /></td>}
                    <td className="px-4 py-3"><span className="font-semibold text-ink-900">{r.unit}</span><span className="block text-xs text-ink-400">{r.property}</span></td>
                    <td className="px-4 py-3 text-ink-700">{r.payer ?? '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold text-red-700">{formatCurrency(r.overdue)}</td>
                    <td className="px-4 py-3 text-right text-ink-700">{formatCurrency(r.outstanding)}</td>
                    <td className="px-4 py-3 text-ink-600">{r.daysOverdue > 0 ? <>{r.daysOverdue} days<span className="block text-xs text-ink-400">{worstBucketLabel(r.ageing)}</span></> : '—'}</td>
                    <td className="px-4 py-3 text-ink-600">{r.notices > 0 ? <>{r.notices}<span className="block text-xs text-ink-400">last {formatDate(r.lastNotice!)}</span></> : <Badge tone="gray">None sent</Badge>}</td>
                    <td className="px-4 py-3 text-right"><button className="btn-ghost" onClick={() => setStatementFor(r.unitId)}>Statement</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {notices.length > 0 && (
        <Card className="mt-4 overflow-x-auto p-0">
          <p className="border-b border-ink-100 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-ink-400">Demand notices sent</p>
          <table className="w-full text-sm" data-testid="notices">
            <tbody className="divide-y divide-ink-50">
              {notices.map((n) => (
                <tr key={n.id} data-testid="notice-row">
                  <td className="px-4 py-2.5 font-medium text-ink-900">{n.code}</td>
                  <td className="px-4 py-2.5 text-ink-600">{n.unit} · {n.payer ?? '—'}</td>
                  <td className="px-4 py-2.5 text-right text-ink-900">{formatCurrency(n.amount)}</td>
                  <td className="px-4 py-2.5 text-ink-500">{formatDate(n.issuedOn)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {statementFor && <StatementModal unitId={statementFor} onClose={() => setStatementFor(null)} />}
      {outcome && <OutcomeModal outcome={outcome} onClose={() => setOutcome(null)} onForce={async (ids) => { await api.sendDemandNotices(ids, undefined, true).then(setOutcome); load(); }} />}
    </div>
  );
}

function StatementModal({ unitId, onClose }: { unitId: string; onClose: () => void }) {
  const [statement, setStatement] = useState<LevyStatement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { api.levyStatement(unitId).then(setStatement).catch(() => setFailed(true)); }, [unitId]);

  return (
    <Modal open onClose={onClose} title={statement ? `Statement: unit ${statement.unit.code}` : 'Statement'} size="lg"
      subtitle={statement ? `${statement.unit.property ?? ''}${statement.payer ? ` · ${statement.payer.name}` : ''} · as of ${formatDate(statement.asOf)}` : undefined}
      footer={<>{statement && <ExportMenu filename={`levy-statement-${statement.unit.code}`} title={`Levy statement ${statement.unit.code}`} rows={statementExportRows(statement)} size="md" />}<button className="btn-secondary" onClick={onClose}>Close</button></>}>
      {failed && <p role="alert" className="text-sm text-red-600">Couldn’t load the statement.</p>}
      {!statement && !failed && <p className="text-sm text-ink-500">Loading…</p>}
      {statement && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="statement-totals">
            {([['Billed', statement.totals.billed], ['Paid', statement.totals.paid], ['Owing', statement.totals.owing], ['Overdue', statement.totals.overdue]] as const).map(([label, value]) => (
              <div key={label}><p className="text-xs text-ink-500">{label}</p><p className="text-sm font-semibold text-ink-900">{formatCurrency(value)}</p></div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="statement-invoices">
              <thead><tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400"><th className="py-2 pr-3 font-semibold">Invoice</th><th className="py-2 pr-3 font-semibold">Charge</th><th className="py-2 pr-3 font-semibold">Due</th><th className="py-2 pr-3 text-right font-semibold">Billed</th><th className="py-2 pr-3 text-right font-semibold">Paid</th><th className="py-2 text-right font-semibold">Owing</th></tr></thead>
              <tbody className="divide-y divide-ink-50">
                {statement.invoices.map((i) => (
                  <tr key={i.id} data-testid="statement-invoice">
                    <td className="py-2 pr-3 font-medium text-ink-900">{i.code}</td>
                    <td className="py-2 pr-3 text-ink-600">{i.charge}</td>
                    <td className="py-2 pr-3 text-ink-600">{i.dueDate ? formatDate(i.dueDate) : '—'}{i.daysOverdue > 0 && <span className="block text-xs text-red-600">{i.daysOverdue} days late</span>}</td>
                    <td className="py-2 pr-3 text-right">{formatCurrency(i.total)}</td>
                    <td className="py-2 pr-3 text-right">{formatCurrency(i.paid)}</td>
                    <td className="py-2 text-right font-semibold">{formatCurrency(i.owing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {statement.notices.length > 0 && (
            <p className="text-xs text-ink-500" data-testid="statement-notices">{statement.notices.length} demand notice{statement.notices.length === 1 ? '' : 's'} sent; the last on {formatDate(statement.notices[0].issuedOn)} for {formatCurrency(statement.notices[0].amount)}.</p>
          )}
        </div>
      )}
    </Modal>
  );
}

function OutcomeModal({ outcome, onClose, onForce }: { outcome: NoticeOutcome; onClose: () => void; onForce: (unitIds: string[]) => Promise<void> }) {
  const recent = outcome.results.filter((r) => r.reason === 'already sent this week').map((r) => r.unitId);
  return (
    <Modal open onClose={onClose} title="Demand notices" size="md"
      footer={<>{recent.length > 0 && <button className="btn-secondary" onClick={() => onForce(recent)}>Send again anyway ({recent.length})</button>}<button className="btn-primary" onClick={onClose}>Done</button></>}>
      <p className="mb-3 text-sm text-ink-700" data-testid="outcome-summary"><strong>{outcome.issued}</strong> sent, <strong>{outcome.skipped}</strong> skipped.</p>
      <ul className="space-y-1.5 text-sm" data-testid="outcome">
        {outcome.results.map((r, i) => (
          <li key={`${r.unitId}-${i}`} className="flex items-center justify-between gap-3">
            <span className="font-medium text-ink-900">{r.unit ?? r.unitId}</span>
            {r.status === 'issued' ? <Badge tone="green">Sent {r.amount ? formatCurrency(r.amount) : ''}</Badge> : <Badge tone="gray">{r.reason}</Badge>}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
