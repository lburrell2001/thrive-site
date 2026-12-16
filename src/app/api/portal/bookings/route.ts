export const runtime = 'nodejs';

// The client books a call with Lauren from their portal (/portal/calls).
// GET: her open times (Settings → Booking), their projects and their calls
// coming up (each with its cancel-or-rebook link). POST: book one of the open
// times → bookForContact(…, { kind: 'portal' }): invite emailed to them,
// Lauren emailed and texted, on her Outlook calendar, Calls page and their
// timeline.

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePortalClient } from '@/lib/portalAuth';
import { BookingError, availability, bookForContact } from '@/lib/booking';
import { resolveSiteOrigin } from '@/lib/proposalUrls';
import { allow } from '@/lib/rateLimit';

const TOPICS = ['Project check-in', 'A question about my project', 'A new project idea', 'Something else'] as const;

const bookSchema = z.object({
  starts_at: z.string().datetime(),
  topic: z.enum(TOPICS),
  project: z.string().trim().max(200).nullish(),
  notes: z.string().trim().max(2000).optional(),
});

async function contactOf(db: Parameters<typeof availability>[0], clientId: string) {
  const { data } = await db.from('crm_contacts').select('id').eq('portal_client_id', clientId).order('created_at').limit(1).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

export async function GET(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const db = auth.db;
  const site = resolveSiteOrigin(req);
  const contactId = await contactOf(db, auth.user.id);
  const [{ settings, days }, projects, upcoming] = await Promise.all([
    availability(db).catch(() => ({ settings: null, days: [] })),
    db.from('portal_projects').select('name, archived').eq('client_id', auth.user.id).order('created_at', { ascending: false }),
    contactId
      ? db.from('bookings').select('id, token, starts_at, ends_at, notes').eq('crm_contact_id', contactId).eq('status', 'confirmed')
          .gte('ends_at', new Date().toISOString()).order('starts_at')
      : Promise.resolve({ data: [] as { id: string; token: string; starts_at: string; ends_at: string; notes: string | null }[] }),
  ]);
  return NextResponse.json({
      enabled: Boolean(settings?.enabled) && Boolean(contactId),
      duration_minutes: settings?.duration_minutes ?? 15,
      meeting_note: settings?.meeting_link ? 'I’ll send the video link with your invite.' : settings?.meeting_note ?? '',
      topics: TOPICS,
      days: days.filter((d) => d.slots.length),
      projects: (projects.data ?? []).filter((p) => !p.archived).map((p) => p.name as string),
      upcoming: (upcoming.data ?? []).map((b) => ({
        id: b.id, starts_at: b.starts_at, ends_at: b.ends_at,
        title: (b.notes ?? '').split('\n')[0] || 'Call with Lauren',
        manage: `${site}/book/${b.token}`,
      })),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: Request) {
  const auth = await requirePortalClient(req);
  if (!auth.ok) return auth.response;
  const parsed = bookSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Pick a time and what it’s about.' }, { status: 400 });
  if (!(await allow(auth.db, req, 'portal_booking', 5, 60 * 60_000))) {
    return NextResponse.json({ error: 'That’s a lot of bookings at once. Please try again later, or send me a message.' }, { status: 429 });
  }
  const contactId = await contactOf(auth.db, auth.user.id);
  if (!contactId) return NextResponse.json({ error: 'Booking isn’t set up for your account yet. Send me a message and I’ll fix it.' }, { status: 400 });

  const { settings } = await availability(auth.db);
  const { topic, project, notes } = parsed.data;
  // Only their own project names count.
  const { data: own } = project
    ? await auth.db.from('portal_projects').select('name').eq('client_id', auth.user.id).eq('name', project).limit(1)
    : { data: [] };
  const projectName = own?.length ? project! : null;
  try {
    const result = await bookForContact(auth.db, {
      contact_id: contactId,
      starts_at: parsed.data.starts_at,
      duration_minutes: settings.duration_minutes,
      title: projectName ? `${topic}: ${projectName}` : topic,
      notes: notes || null,
      deal_id: null,
      notify: true,
    }, resolveSiteOrigin(req), { kind: 'portal', clientId: auth.user.id, project: projectName });
    return NextResponse.json({ ok: true, starts_at: result.starts_at });
  } catch (error) {
    if (error instanceof BookingError) {
      const msg = error.message.startsWith('CLASH:') ? 'That time was just taken. Please pick another.' : error.message;
      return NextResponse.json({ error: msg }, { status: 409 });
    }
    console.error('Portal booking failed:', error);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
