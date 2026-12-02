'use client';

import type { ReactNode } from 'react';
import { RequireRole } from '@/components/auth/guards';

/** The platform console is for operators alone; nobody else is let in, and operators are let in nowhere else. */
export default function PlatformLayout({ children }: { children: ReactNode }) {
  return <RequireRole roles={['operator']}>{children}</RequireRole>;
}
