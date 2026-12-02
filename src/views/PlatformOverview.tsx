'use client';

import { useEffect, useState } from 'react';
import { Banknote, Building2, Clock, TriangleAlert, TrendingUp, UserPlus } from 'lucide-react';
import { Link } from '@/lib/router';
import { Badge, Card, Money, PageHeader, SectionCard, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { STATE_LABEL, STATE_TONE, type PlatformOverview as Overview } from '@/config/platform';

/** The business at a glance: how many customers, who pays, what comes in, and who needs a call. */
export function PlatformOverview() {
  const [o, setO] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.platformOverview().then(setO).catch(() => setFailed(true));
  }, []);

  return (
    <div>
      <PageHeader title="Platform overview" subtitle="Every customer's business: who they are, what they pay, and who needs attention. Never their own data." />

      {failed && <p role="alert" className="mb-4 text-sm text-red-600">Couldn’t load the overview. Try again in a moment.</p>}
      {!o && !failed && <p className="text-sm text-ink-400">Loading…</p>}

      {o && (
        <>
          <div data-testid="overview-stats" className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Customers" value={o.customers.total} icon={<Building2 className="h-5 w-5" />} tone="blue" hint={`${o.customers.suspended} suspended`} />
            <StatCard label="Paying" value={o.customers.byState.subscribed + o.customers.byState.past_due + o.customers.byState.lapsed} icon={<Banknote className="h-5 w-5" />} tone="green" hint={`${o.payingByCard} by card`} />
            <StatCard label="Monthly revenue" value={<Money value={o.mrr} compact />} icon={<TrendingUp className="h-5 w-5" />} tone="green" hint="recurring, running subscriptions" />
            <StatCard label="Collected, 30 days" value={<Money value={o.collectedLast30Days} compact />} icon={<Banknote className="h-5 w-5" />} tone="indigo" />
            <StatCard label="On trial" value={o.customers.byState.trialing} icon={<Clock className="h-5 w-5" />} tone="blue" hint={`${o.trialsEnding.length} ending soon`} />
            <StatCard label="At risk" value={o.atRisk.length} icon={<TriangleAlert className="h-5 w-5" />} tone={o.atRisk.length ? 'red' : 'gray'} hint={o.atRiskAmount ? `₦${o.atRiskAmount.toLocaleString('en-NG')} a month` : undefined} />
          </div>

          <Card className="mb-6">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-400">Customers by state</p>
            <div data-testid="state-counts" className="flex flex-wrap gap-3">
              {(Object.keys(o.customers.byState) as (keyof typeof o.customers.byState)[]).map((state) => (
                <Link key={state} to={`/platform/customers?state=${state}`} className="flex items-center gap-2 rounded-lg border border-ink-200 px-3 py-2 text-sm hover:border-brand-300">
                  <Badge tone={STATE_TONE[state]}>{STATE_LABEL[state]}</Badge>
                  <span className="font-semibold text-ink-800">{o.customers.byState[state]}</span>
                </Link>
              ))}
            </div>
            <p className="mt-3 flex items-center gap-2 text-sm text-ink-500"><UserPlus className="h-4 w-4" /> {o.signups.last7Days} new in the last 7 days, {o.signups.last30Days} in the last 30.</p>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <SectionCard title="Needs attention" subtitle="Payments that are overdue">
              {o.atRisk.length === 0 ? <p className="text-sm text-ink-400" data-testid="no-risk">Nobody is behind on payments.</p> : (
                <ul data-testid="at-risk" className="divide-y divide-ink-100">
                  {o.atRisk.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <Link to={`/platform/customers/${c.id}`} className="font-semibold text-brand-700 hover:underline">{c.name}</Link>
                      <span className="flex items-center gap-2"><Badge tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Badge><span className="text-ink-500">{c.daysOverdue} days late</span></span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>

            <SectionCard title="Trials ending soon" subtitle="Three days or fewer left">
              {o.trialsEnding.length === 0 ? <p className="text-sm text-ink-400" data-testid="no-trials">No trial ends in the next three days.</p> : (
                <ul data-testid="trials-ending" className="divide-y divide-ink-100">
                  {o.trialsEnding.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <Link to={`/platform/customers/${c.id}`} className="font-semibold text-brand-700 hover:underline">{c.name}</Link>
                      <span className="text-ink-500">{c.daysLeft} {c.daysLeft === 1 ? 'day' : 'days'} left</span>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>
        </>
      )}
    </div>
  );
}
