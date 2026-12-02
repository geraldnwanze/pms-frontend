'use client';

import { RequireRole } from '@/components/auth/guards';
import { Plan } from '@/views/Plan';

export default function Page() {
  return (
    <RequireRole roles={['admin']}>
      <Plan />
    </RequireRole>
  );
}
