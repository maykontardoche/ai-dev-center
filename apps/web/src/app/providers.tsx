'use client';

import type { ReactNode } from 'react';
import { SWRConfig } from 'swr';
import { fetcher } from '@/lib/api';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, shouldRetryOnError: (err) => (err as { status?: number })?.status !== 401 && (err as { status?: number })?.status !== 403, errorRetryCount: 2 }}>
      {children}
    </SWRConfig>
  );
}
