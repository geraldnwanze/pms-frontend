'use client';

import { Suspense } from 'react';
import { RequireRole } from '@/components/auth/guards';
import { BillingCallback } from '@/views/BillingCallback';

export default function Page() {
  return (
    <RequireRole roles={['admin']}>
      <Suspense fallback={null}>
        <BillingCallback />
      </Suspense>
    </RequireRole>
  );
}
