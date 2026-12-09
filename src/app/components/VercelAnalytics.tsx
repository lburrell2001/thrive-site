'use client';

// Vercel's page counts: after a yes to analytics, and never private pages.

import { Analytics } from '@vercel/analytics/next';
import { usePathname } from 'next/navigation';
import { PRIVATE_PATH, readConsent, useConsent } from '@/lib/consent';

export function VercelAnalytics() {
  const consent = useConsent();
  const pathname = usePathname() ?? '';
  if (consent === 'server' || !consent?.analytics || PRIVATE_PATH.test(pathname)) return null;
  return (
    <Analytics
      beforeSend={(event) => (PRIVATE_PATH.test(new URL(event.url).pathname) || !readConsent()?.analytics ? null : event)}
    />
  );
}
