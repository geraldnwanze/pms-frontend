'use client';

import { Link } from '@/lib/router';
import { Info, AlertTriangle } from 'lucide-react';
import { useAppSelector } from '@/store/hooks';
import { selectCurrentUser, selectPlan } from '@/store/selectors';
import { planNotice } from '@/config/plans';

const TONE = {
  info: 'border-brand-200 bg-brand-50 text-brand-900 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-100',
  warning: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200',
  danger: 'border-red-300 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
} as const;

/** The trial / unit-allowance notice above the app, for the account's administrators. */
export function PlanBanner() {
  const user = useAppSelector(selectCurrentUser);
  const plan = useAppSelector(selectPlan);
  const notice = planNotice(plan);

  if (!notice || !user || !['admin', 'superadmin'].includes(user.role)) return null;

  const Icon = notice.tone === 'info' ? Info : AlertTriangle;

  return (
    <div role="status" data-testid="plan-banner" className={`border-b px-4 py-2.5 text-sm sm:px-6 lg:px-8 ${TONE[notice.tone]}`}>
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-4 gap-y-2">
        <Icon className="h-4 w-4 shrink-0" />
        <p className="min-w-0 flex-1">{notice.message}</p>
        <Link to="/plan" className="shrink-0 font-semibold underline">See plans</Link>
      </div>
    </div>
  );
}
