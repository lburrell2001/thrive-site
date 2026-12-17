// Web app manifests for the two installable content apps (094): the client's
// (/portal/app, shared as /send) and Lauren's (/admin/content/app). Each opens
// straight into its own page, full screen, when added to a home screen.

const APPS = {
  client: { id: '/portal/app', name: 'Thrive Content', short_name: 'Thrive', start_url: '/portal/app', scope: '/portal/app', description: 'Send your videos and photos to Thrive, and approve your posts.' },
  admin: { id: '/admin/content/app', name: 'Thrive Studio', short_name: 'Studio', start_url: '/admin/content/app', scope: '/admin/content/app', description: 'Client content: watch what clients sent and send posts for approval.' },
} as const;

type Ctx = { params: Promise<{ app: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const { app } = await params;
  const a = APPS[app as keyof typeof APPS];
  if (!a) return new Response('Not found', { status: 404 });
  return Response.json({
    ...a,
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/app/content-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/app/content-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/app/content-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' } });
}
