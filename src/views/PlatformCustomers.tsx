'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Link } from '@/lib/router';
import { Badge, Card, PageHeader, Input, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { STATE_LABEL, STATE_TONE, suspensionLabel, type PlatformCustomerRow, type PlatformListMeta } from '@/config/platform';

/** Every customer, searchable and filterable by where they stand. */
export function PlatformCustomers() {
  const params = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [state, setState] = useState(params.get('state') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<PlatformCustomerRow[] | null>(null);
  const [meta, setMeta] = useState<PlatformListMeta | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    api.platformCustomers({ search, state, status, page })
      .then((r) => { setRows(r.rows); setMeta(r.meta); setFailed(false); })
      .catch(() => setFailed(true));
  }, [search, state, status, page]);

  // A small pause after typing, so a search is not sent for every keystroke.
  useEffect(() => {
    const t = setTimeout(load, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  const change = (apply: () => void) => { apply(); setPage(1); };

  return (
    <div>
      <PageHeader title="Customers" subtitle="Each customer's plan, payment state and size. Open one to act on it." />

      <Card className="mb-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input aria-label="Search customers" placeholder="Search by name or owner’s email" value={search} onChange={(e) => change(() => setSearch(e.target.value))} />
          <Select aria-label="State" value={state} onChange={(e) => change(() => setState(e.target.value))}>
            <option value="">Any state</option>
            {(Object.keys(STATE_LABEL) as (keyof typeof STATE_LABEL)[]).map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
          </Select>
          <Select aria-label="Account" value={status} onChange={(e) => change(() => setStatus(e.target.value))}>
            <option value="">Active and suspended</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </Select>
        </div>
      </Card>

      {failed && <p role="alert" className="mb-4 text-sm text-red-600">Couldn’t load the customers. Try again in a moment.</p>}

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm" data-testid="customers">
          <thead>
            <tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400">
              <th className="px-4 py-3 font-semibold">Customer</th><th className="px-4 py-3 font-semibold">Owner</th><th className="px-4 py-3 font-semibold">Plan</th>
              <th className="px-4 py-3 font-semibold">State</th><th className="px-4 py-3 text-right font-semibold">Units</th><th className="px-4 py-3 text-right font-semibold">People</th><th className="px-4 py-3 font-semibold">Joined</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-50">
            {rows?.map((c) => (
              <tr key={c.id} data-testid="customer-row">
                <td className="px-4 py-3">
                  <Link to={`/platform/customers/${c.id}`} className="font-semibold text-brand-700 hover:underline">{c.name}</Link>
                  {c.status === 'suspended' && <span className="ml-2"><Badge tone="red">{suspensionLabel(c.suspendedReason)}</Badge></span>}
                </td>
                <td className="px-4 py-3 text-ink-600">{c.ownerEmail ?? '—'}</td>
                <td className="px-4 py-3">{c.planName ?? '—'}</td>
                <td className="px-4 py-3">
                  <Badge tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Badge>
                  {c.trialDaysLeft !== null && <span className="ml-2 text-xs text-ink-400">{c.trialDaysLeft}d left</span>}
                  {c.daysOverdue ? <span className="ml-2 text-xs text-ink-400">{c.daysOverdue}d late</span> : null}
                </td>
                <td className="px-4 py-3 text-right">{c.units}</td>
                <td className="px-4 py-3 text-right">{c.users}</td>
                <td className="px-4 py-3 text-ink-500">{formatDate(c.createdAt ?? undefined)}</td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-400" data-testid="no-customers">No customer matches.</td></tr>}
            {!rows && !failed && <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-400">Loading…</td></tr>}
          </tbody>
        </table>
      </Card>

      {meta && meta.pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-ink-500" data-testid="pager">
          <span>{meta.total} customers · page {meta.page} of {meta.pages}</span>
          <div className="flex gap-2">
            <button className="btn-secondary" disabled={meta.page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <button className="btn-secondary" disabled={meta.page >= meta.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </div>
      )}
    </div>
  );
}
