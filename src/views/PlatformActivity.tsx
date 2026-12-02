'use client';

import { useEffect, useState } from 'react';
import { Link } from '@/lib/router';
import { Card, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { PlatformActionRecord } from '@/config/platform';

/** What operators have done to customers, newest first. This log belongs to the platform: no customer can see it. */
export function PlatformActivity() {
  const [rows, setRows] = useState<PlatformActionRecord[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.platformActivity().then(setRows).catch(() => setFailed(true));
  }, []);

  return (
    <div>
      <PageHeader title="Activity" subtitle="Everything operators have done to a customer or to operator access." />
      {failed && <p role="alert" className="mb-4 text-sm text-red-600">Couldn’t load the activity. Try again in a moment.</p>}
      <Card className="p-0">
        {rows && rows.length === 0 && <p className="px-4 py-8 text-center text-sm text-ink-400" data-testid="no-activity">Nothing has been done yet.</p>}
        <ul className="divide-y divide-ink-100" data-testid="activity">
          {rows?.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm">
              <div>
                <p className="text-ink-800">{a.summary}</p>
                <p className="text-xs text-ink-400">
                  {a.operatorName}
                  {a.organizationId && <> · <Link to={`/platform/customers/${a.organizationId}`} className="underline">{a.organizationName ?? a.organizationId}</Link></>}
                </p>
              </div>
              <span className="shrink-0 text-xs text-ink-400">{formatDateTime(a.createdAt)}</span>
            </li>
          ))}
        </ul>
        {!rows && !failed && <p className="px-4 py-8 text-center text-sm text-ink-400">Loading…</p>}
      </Card>
    </div>
  );
}
