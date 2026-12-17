// Web app manifests for the two installable content apps (094): the client's
// (/portal/app, shared as /send; icon public/app/content-*) and Lauren's
// (/admin/content/app; icon public/app/studio-*, made from public/admin-icon.svg). Each opens
// straight into its own page, full screen, when added to a home screen.

const APPS = {
  client: { icon: 'content', background: '#0a0a0a', id: '/portal/app', name: 'Thrive Content', short_name: 'Thrive', start_url: '/portal/app', scope: '/portal/app', description: 'Send your videos and photos to Thrive, and approve your posts.' },
  admin: { icon: 'studio', background: '#f2f2f2', id: '/admin/content/app', name: 'Thrive Studio', short_name: 'Studio', start_url: '/admin/content/app', scope: '/admin/content/app', description: 'Client content: watch what clients sent and send posts for approval.' },
} as const;

type Ctx = { params: Promise<{ app: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { app } = await params;
  const found = APPS[app as keyof typeof APPS];
  if (!found) return new Response('Not found', { status: 404 });
  const { icon, background, ...a } = found;
  return Response.json({
    ...a,
    display: 'standalone',
    orientation: 'portrait',
    background_color: background,
    theme_color: '#0a0a0a',
    icons: [
      { src: `/app/${icon}-192.png`, sizes: '192x192', type: 'image/png' },
      { src: `/app/${icon}-512.png`, sizes: '512x512', type: 'image/png' },
      { src: `/app/${icon}-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' } });
}
