'use client';

// The free Website Check form. Posts to /api/website-check (an inquiry plus an
// automatic look at the site), then the thank-you page.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GOALS, type Goal } from '@/lib/websiteCheck';
import type { WorkPhoto } from '@/lib/workPhotos';
import { opinlyAnonId, opinlyIdentify } from '../../components/OpinlyPixel';
import { readAttribution } from '../../components/SiteTracker';
import s from '../redesign.module.css';
import f from '../contact/contact.module.css';
import c from '../color-check/color-check.module.css';

const TONES = [s.bMagenta, s.bOrange, s.bBlue, s.bMint, s.bPurple];
const HEARD = ['Instagram', 'Facebook', 'Google', 'A friend or client', 'An event'];

export default function WebsiteCheckView({ photos }: { photos: WorkPhoto[] }) {
  const router = useRouter();
  const [v, setV] = useState({ name: '', email: '', company: '', url: '', no_site: false, sells: '', goal: '' as Goal | '', heard: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const set = (key: 'name' | 'email' | 'company' | 'url' | 'sells' | 'heard') => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [key]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!v.goal) { setError('Pick the main thing your site should do'); return; }
    setSending(true); setError('');
    try {
      const res = await fetch('/api/website-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...v, pageUrl: window.location.href.slice(0, 500), referrer: document.referrer.slice(0, 500), attribution: readAttribution(), opinlyAnonId: opinlyAnonId() }),
      });
      if (res.ok) {
        opinlyIdentify(v.email);
        router.push('/website-check/thank-you');
        return;
      }
      const data = await res.json().catch(() => ({}));
      setError(data?.error || 'Something went wrong. Please try again, or email hello@thrivecreativestudios.org.');
    } catch {
      setError('Network error. Please try again, or email hello@thrivecreativestudios.org.');
    }
    setSending(false);
  }

  return (
    <div className={c.page}>
      <section className={c.intro}>
        <h1 className={`${s.display} ${c.title}`}>Is your website working as hard as you do?</h1>
        <p className={c.lede}>Get a free Website Check. We’ll look at your site and tell you what’s working, what’s costing you customers, and one quick win.</p>
      </section>

      <section className={`${c.panel} ${c.details}`}>
        <form className={f.form} onSubmit={submit}>
          <div className={f.row}>
            <label className={f.field}><span>Name</span><input required maxLength={120} autoComplete="name" value={v.name} onChange={set('name')} placeholder="Your name" /></label>
            <label className={f.field}><span>Email</span><input type="email" required maxLength={200} autoComplete="email" value={v.email} onChange={set('email')} placeholder="you@business.com" /></label>
            <label className={f.field}><span>Business name</span><input required maxLength={160} autoComplete="organization" value={v.company} onChange={set('company')} placeholder="Your business" /></label>
            <div className={c.stack}>
              <label className={f.field}><span>Current website (optional)</span><input inputMode="url" autoCapitalize="none" maxLength={300} autoComplete="url" value={v.url} onChange={set('url')} placeholder="yourbusiness.com" disabled={v.no_site} /></label>
              <label className={c.tick}><input type="checkbox" checked={v.no_site} onChange={(e) => setV((x) => ({ ...x, no_site: e.target.checked, url: e.target.checked ? '' : x.url }))} /> I don’t have a website yet</label>
            </div>
          </div>
          <label className={f.field}><span>What do you sell?</span><textarea required rows={3} maxLength={1000} value={v.sells} onChange={set('sells')} placeholder="Your products or services" /></label>
          <fieldset className={f.services}>
            <legend>What’s the main thing you want your site to do?</legend>
            <div className={f.chips}>
              {(Object.keys(GOALS) as Goal[]).map((g, i) => (
                <button key={g} type="button" aria-pressed={v.goal === g} className={`${s.pill} ${f.chip} ${v.goal === g ? TONES[i] : f.chipOff}`} onClick={() => setV((x) => ({ ...x, goal: g }))}>{GOALS[g]}</button>
              ))}
            </div>
          </fieldset>
          <label className={f.field}><span>How did you find us? (optional)</span><input list="heard" maxLength={200} value={v.heard} onChange={set('heard')} placeholder="Instagram, a friend, Google…" /></label>
          <datalist id="heard">{HEARD.map((h) => <option key={h} value={h} />)}</datalist>
          <p className={c.small}>We’ll run your site through Google’s speed test and email you what we find. Please only send a site you own or run. Read our <Link href="/privacy">Privacy Policy</Link>.</p>
          {error && <p className={f.error} role="alert">{error}</p>}
          <button type="submit" className={`${s.pill} ${s.pillBig} ${f.submit}`} disabled={sending}>{sending ? 'Sending…' : 'Get my Website Check'}</button>
        </form>
      </section>

      <div className={c.photos}>
        {photos.map((p) => <Link key={p.href} href={p.href} className={c.photo}><img src={p.src} alt={p.alt} loading="lazy" /><span>{p.caption}</span></Link>)}
      </div>
    </div>
  );
}
