'use client';

import { Suspense } from 'react';
import { PlatformCustomers } from '@/views/PlatformCustomers';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PlatformCustomers />
    </Suspense>
  );
}
