'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Coins, Eye, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { scopedPropertyIds, selectCurrentUser, selectData } from '@/store/selectors';
import { pushToast } from '@/store/uiSlice';
import { Badge, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Tabs } from '@/components/ui';
import { LevyArrearsPanel } from '@/views/LevyArrears';
import { api, ApiError } from '@/lib/api';
import { formatCurrency, formatDate, today, uid } from '@/lib/format';
import {
  LEVY_BASES, LEVY_CYCLES, PROBLEM_LABEL, amountSummary, basisLabel, canManageLevies, cycleLabel, levyFormProblem, levyPayload,
  type LevyCharge, type LevyForm, type LevyPreview,
} from '@/config/levies';

const reason = (err: unknown) => (err instanceof ApiError ? Object.values(err.errors ?? {}).flat()[0] ?? err.message : 'That did not work. Try again.');

/** The recurring charges an estate raises on its units: set them up, see what the next period would bill, switch them off. */
export function Levies() {
  const dispatch = useAppDispatch();
  const user = useAppSelector(selectCurrentUser);
  const data = useAppSelector(selectData);
  const scoped = useAppSelector(scopedPropertyIds);
  const canEdit = canManageLevies(user?.role);

  const [charges, setCharges] = useState<LevyCharge[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<LevyCharge | 'new' | null>(null);
  const [previewing, setPreviewing] = useState<LevyCharge | null>(null);
  const [deleting, setDeleting] = useState<LevyCharge | null>(null);
  const [tab, setTab] = useState<'charges' | 'arrears'>('charges');

  const load = useCallback(() => {
    api.levyCharges().then((c) => { setCharges(c); setFailed(false); }).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const propertyName = (id: string) => data.properties.find((p) => p.id === id)?.name ?? '—';
  const toast = (kind: 'success' | 'error', message: string) => dispatch(pushToast({ id: uid('t'), kind, message }));

  const toggle = async (c: LevyCharge) => {
    try {
      await api.updateLevyCharge(c.id, { active: !c.active });
      toast('success', c.active ? `${c.name} switched off. Nothing more will be billed.` : `${c.name} switched on.`);
      load();
    } catch (err) { toast('error', reason(err)); }
  };

  const remove = async (c: LevyCharge) => {
    try {
      await api.deleteLevyCharge(c.id);
      toast('success', `${c.name} deleted.`);
      setDeleting(null);
      load();
    } catch (err) { toast('error', reason(err)); setDeleting(null); }
  };

  const rows = useMemo(() => (charges ?? []).filter((c) => scoped.has(c.propertyId) || user?.role === 'admin'), [charges, scoped, user?.role]);

  return (
    <div>
      <PageHeader title="Service charges" subtitle="Recurring estate charges, billed to each unit’s owner or occupant apart from rent"
        actions={canEdit && tab === 'charges' ? <button className="btn-primary" onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> Add charge</button> : undefined} />

      <Tabs className="mb-5" active={tab} onChange={(k) => setTab(k as 'charges' | 'arrears')} tabs={[{ key: 'charges', label: 'Charges' }, { key: 'arrears', label: 'Arrears' }]} />

      {tab === 'arrears' && <LevyArrearsPanel charges={rows} />}


      {tab === 'charges' && failed && <p role="alert" className="mb-4 text-sm text-red-600">Couldn’t load the charges. Try again in a moment.</p>}

      {tab === 'charges' && (charges && rows.length === 0 ? (
        <Card>
          <EmptyState icon={<Coins className="h-6 w-6" />} title="No charges yet"
            description="Add a service charge, security levy or sinking fund. Each unit is invoiced automatically when a period comes round."
            action={canEdit ? <button className="btn-primary" onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> Add charge</button> : undefined} />
        </Card>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="charges">
            <thead>
              <tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400">
                <th className="px-4 py-3 font-semibold">Charge</th><th className="px-4 py-3 font-semibold">Property</th><th className="px-4 py-3 font-semibold">How it is worked out</th>
                <th className="px-4 py-3 font-semibold">Billed</th><th className="px-4 py-3 font-semibold">Status</th><th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-50">
              {rows.map((c) => (
                <tr key={c.id} data-testid="charge-row">
                  <td className="px-4 py-3 font-semibold text-ink-900">{c.name}</td>
                  <td className="px-4 py-3 text-ink-600">{propertyName(c.propertyId)}</td>
                  <td className="px-4 py-3 text-ink-600"><span className="block">{basisLabel(c.basis)}</span><span className="text-xs text-ink-400">{amountSummary(c)}</span></td>
                  <td className="px-4 py-3 text-ink-600">{cycleLabel(c.cycle)}<span className="block text-xs text-ink-400">from {formatDate(c.startDate)}{c.endDate ? ` to ${formatDate(c.endDate)}` : ''}</span></td>
                  <td className="px-4 py-3"><Badge tone={c.active ? 'green' : 'gray'}>{c.active ? 'On' : 'Off'}</Badge></td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button className="btn-ghost" aria-label={`Preview ${c.name}`} onClick={() => setPreviewing(c)}><Eye className="h-4 w-4" /></button>
                      {canEdit && <>
                        <button className="btn-ghost" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil className="h-4 w-4" /></button>
                        <button className="btn-ghost" aria-label={`${c.active ? 'Switch off' : 'Switch on'} ${c.name}`} onClick={() => toggle(c)}><Power className="h-4 w-4" /></button>
                        <button className="btn-ghost" aria-label={`Delete ${c.name}`} onClick={() => setDeleting(c)}><Trash2 className="h-4 w-4" /></button>
                      </>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}

      {editing && <ChargeModal charge={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {previewing && <PreviewModal charge={previewing} onClose={() => setPreviewing(null)} />}
      {deleting && (
        <Modal open onClose={() => setDeleting(null)} title={`Delete ${deleting.name}?`} size="sm"
          footer={<><button className="btn-secondary" onClick={() => setDeleting(null)}>Keep it</button><button className="btn-danger" onClick={() => remove(deleting)}>Delete</button></>}>
          <p className="text-sm text-ink-600">A charge that has already been invoiced cannot be deleted — switch it off instead, and it stops billing.</p>
        </Modal>
      )}
    </div>
  );
}

function ChargeModal({ charge, onClose, onSaved }: { charge: LevyCharge | null; onClose: () => void; onSaved: () => void }) {
  const dispatch = useAppDispatch();
  const data = useAppSelector(selectData);
  const scoped = useAppSelector(scopedPropertyIds);
  const properties = useMemo(() => data.properties.filter((p) => scoped.has(p.id)), [data.properties, scoped]);

  const [form, setForm] = useState<LevyForm>(() => ({
    propertyId: charge?.propertyId ?? properties[0]?.id ?? '',
    name: charge?.name ?? 'Service charge',
    basis: charge?.basis ?? 'flat',
    amount: charge?.amount ? String(charge.amount) : '',
    typeRates: Object.fromEntries(Object.entries(charge?.typeRates ?? {}).map(([k, v]) => [k, String(v)])),
    cycle: charge?.cycle ?? 'monthly',
    startDate: charge?.startDate ?? today(),
    endDate: charge?.endDate ?? '',
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof LevyForm>(k: K, v: LevyForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  // The unit types actually in use on the chosen property, so a rate can be set for each.
  const types = useMemo(
    () => Array.from(new Set(data.units.filter((u) => u.propertyId === form.propertyId).map((u) => u.type))).sort(),
    [data.units, form.propertyId],
  );
  const help = LEVY_BASES.find((b) => b.key === form.basis)?.help;
  const amountLabel = form.basis === 'per-sqm' ? 'Yearly amount per m² (₦)' : form.basis === 'budget' ? 'Yearly budget for the estate (₦)' : 'Yearly amount per unit (₦)';

  const save = async () => {
    const problem = levyFormProblem(form);
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError(null);
    try {
      const body = levyPayload(form);
      if (charge) await api.updateLevyCharge(charge.id, body);
      else await api.createLevyCharge(body);
      dispatch(pushToast({ id: uid('t'), kind: 'success', message: charge ? 'Charge updated.' : 'Charge added. Units are invoiced when a period comes round.' }));
      onSaved();
    } catch (err) {
      setError(reason(err));
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={charge ? 'Edit charge' : 'Add a charge'} size="md"
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={saving} onClick={save}>{charge ? 'Save changes' : 'Add charge'}</button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Property" className="sm:col-span-2">
          <Select aria-label="Property" value={form.propertyId} disabled={!!charge} onChange={(e) => set('propertyId', e.target.value)}>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Name" className="sm:col-span-2"><Input aria-label="Name" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Service charge, Security, Sinking fund…" /></Field>
        <Field label="How it is worked out" className="sm:col-span-2" hint={help}>
          <Select aria-label="How it is worked out" value={form.basis} onChange={(e) => set('basis', e.target.value as LevyForm['basis'])}>
            {LEVY_BASES.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          </Select>
        </Field>

        {(form.basis === 'flat' || form.basis === 'per-sqm' || form.basis === 'budget') && (
          <Field label={amountLabel} className="sm:col-span-2">
            <Input aria-label={amountLabel} type="number" min={1} value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
        )}

        {form.basis === 'by-type' && (
          <div className="sm:col-span-2">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Yearly amount for each unit type (₦)</p>
            {types.length === 0 && <p className="text-sm text-ink-500">This property has no units yet.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {types.map((t) => (
                <Field key={t} label={t}><Input aria-label={t} type="number" min={0} value={form.typeRates[t] ?? ''} onChange={(e) => set('typeRates', { ...form.typeRates, [t]: e.target.value })} /></Field>
              ))}
            </div>
          </div>
        )}

        <Field label="Billed"><Select aria-label="Billed" value={form.cycle} onChange={(e) => set('cycle', e.target.value as LevyForm['cycle'])}>{LEVY_CYCLES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select></Field>
        <Field label="Starts"><Input aria-label="Starts" type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
        <Field label="Ends (optional)" className="sm:col-span-2"><Input aria-label="Ends (optional)" type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} /></Field>
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}

function PreviewModal({ charge, onClose }: { charge: LevyCharge; onClose: () => void }) {
  const [preview, setPreview] = useState<LevyPreview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.levyPreview(charge.id).then(setPreview).catch(() => setFailed(true));
  }, [charge.id]);

  return (
    <Modal open onClose={onClose} title={`${charge.name}: next invoices`} size="lg"
      subtitle={preview?.period ? `${formatDate(preview.period.start)} to ${formatDate(preview.period.end)}` : undefined}
      footer={<button className="btn-secondary" onClick={onClose}>Close</button>}>
      {failed && <p role="alert" className="text-sm text-red-600">Couldn’t load the preview.</p>}
      {!preview && !failed && <p className="text-sm text-ink-500">Working it out…</p>}
      {preview && !preview.period && <p className="text-sm text-ink-500">This charge has ended, so nothing more will be billed.</p>}
      {preview?.period && (
        <>
          <p data-testid="preview-totals" className="mb-3 text-sm text-ink-700">
            <strong>{preview.totals.billable}</strong> unit{preview.totals.billable === 1 ? '' : 's'} would be billed, <strong>{formatCurrency(preview.totals.amount)}</strong> in all
            {preview.totals.unbillable > 0 && <> · <span className="text-amber-700">{preview.totals.unbillable} with no one to bill</span></>}.
            Nothing is billed from here; invoices go out on their own.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="preview">
              <thead><tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400"><th className="py-2 pr-3 font-semibold">Unit</th><th className="py-2 pr-3 font-semibold">Billed to</th><th className="py-2 text-right font-semibold">Amount</th></tr></thead>
              <tbody className="divide-y divide-ink-50">
                {preview.units.map((u) => (
                  <tr key={u.unitId} data-testid="preview-row">
                    <td className="py-2 pr-3 font-medium text-ink-900">{u.unit}</td>
                    <td className="py-2 pr-3 text-ink-600">{u.payer ? u.payer.name : <Badge tone={u.problem === 'no payer' ? 'amber' : 'gray'}>{u.problem ? PROBLEM_LABEL[u.problem] : '—'}</Badge>}</td>
                    <td className="py-2 text-right text-ink-900">{u.problem ? '—' : formatCurrency(u.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.totals.unbillable > 0 && <p className="mt-3 text-xs text-ink-500">To bill a unit with no tenant, open the unit and name who pays its levies.</p>}
        </>
      )}
    </Modal>
  );
}
