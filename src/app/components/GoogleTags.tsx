'use client';

// Google Tag Manager and Google Ads. Only after a yes to advertising, only in
// production, and never on private pages: Google is sent the whole page
// address, and a client's link has its key in it.

import Script from 'next/script';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { GOOGLE_ADS_ID } from '@/lib/ads';
import { PRIVATE_PATH, useConsent } from '@/lib/consent';
import { isBrowserExcluded } from './SiteTracker';

const GTM_ID = 'GTM-M3WHLQR6';

export function GoogleTags() {
  const pathname = usePathname() ?? '';
  const consent = useConsent();
  const isPrivate = PRIVATE_PATH.test(pathname);

  // Google's own off switch, for a tag loaded on an earlier public page.
  useEffect(() => {
    (window as unknown as Record<string, unknown>)[`ga-disable-${GOOGLE_ADS_ID}`] = isPrivate;
  }, [isPrivate]);

  if (process.env.NODE_ENV !== 'production' || consent === 'server' || !consent?.ads || isPrivate || isBrowserExcluded()) return null;
  return (
    <>
      <Script id="google-ads" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=gtag;gtag('js',new Date());gtag('config','${GOOGLE_ADS_ID}');dataLayer.push({'gtm.start':new Date().getTime(),event:'gtm.js'});`}
      </Script>
      <Script src={`https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`} strategy="afterInteractive" />
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`} strategy="afterInteractive" />
    </>
  );
}
