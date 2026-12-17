'use client';

// Client content (migration 094): every social media client's videos and
// photos, which live in Lauren's OneDrive (Thrive Content/<client>/…), and the
// posts she sends back for approval. ?client=<portal id> opens one client
// (ContentClient). The same thing full screen for her phone: /admin/content/app.
// Server: /api/admin/content.

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import ContentClient from './ContentClient';
import ContentOverview from './ContentOverview';

export default function Page() {
  return <Suspense fallback={null}><ContentPage /></Suspense>;
}

function ContentPage() {
  const client = useSearchParams().get('client');
  return client ? <ContentClient key={client} clientId={client} /> : <ContentOverview />;
}
