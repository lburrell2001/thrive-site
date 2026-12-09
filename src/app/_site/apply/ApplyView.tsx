'use client';

// The application. /api/apply scores it and answers only with where to go:
// book a call, "we'll be in touch", or a thank-you.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ASK, INVESTMENTS, OWNED, PAGES, TIMELINES, type ApplyAnswers, type ApplyKind } from '@/lib/application';
import { readAttribution } from '../../components/SiteTracker';
import s from '../redesign.module.css';
import f from '../contact/contact.module.css';
import c from '../color-check/color-check.module.css';

type Key = keyof ApplyAnswers;
const YES_NO: [string | boolean, string][] = [[true, 'Yes'], [false, 'No']];
const choices = (o: Record<string, string>): [string | boolean, string][] => Object.entries(o);

const QUESTIONS: { key: Key; options?: [string | boolean, string][]; short?: boolean; website?: boolean }[] = [
  { key: 'runs_it', options: YES_NO },
  { key: 'story' },
  { key: 'sells' },
  { key: 'not_working' },
  { key: 'bold', options: YES_NO },
  { key: 'owned', options: choices(OWNED) },
  { key: 'location', short: true },
  { key: 'timeline', options: choices(TIMELINES) },
  { key: 'investment', options: choices(INVESTMENTS) },
  { key: 'pages', options: choices(PAGES), website: true },
  { key: 'needs_booking', options: YES_NO, website: true },
];

export default function ApplyView({ contact, kind }: { contact: string | null; kind: ApplyKind }) {
  const router = useRouter();
  const [a, setA] = useState<Partial<Record<Key, string | boolean>>>({});
  const [who, setWho] = useState({ name: '', email: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<'nurture' | 'thanks' | null>(null);
  const questions = QUESTIONS.filter((q) => !q.website || kind === 'website');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const missing = questions.findIndex((q) => a[q.key] === undefined || (typeof a[q.key] === 'string' && !(a[q.key] as string).trim()));
    if (missing >= 0) {
      setError(`Question ${missing + 1} still needs an answer.`);
      document.getElementById(`q-${questions[missing].key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    setSending(true); setError('');
    try {
      const res = await fetch('/api/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact, ...who, answers: a, attribution: readAttribution() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.next === 'book') { router.push('/book?fit=1'); return; }
      if (res.ok) { setDone(data.next === 'nurture' ? 'nurture' : 'thanks'); window.scrollTo({ top: 0 }); }
      else setError(data?.error || 'Something went wrong. Please try again, or email hello@thrivecreativestudios.org.');
    } catch {
      setError('Network error. Please try again, or email hello@thrivecreativestudios.org.');
    }
    setSending(false);
  }

  if (done) {
    return (
      <div className={c.page}>
        <section className={`${c.panel} ${s.bMagenta}`} role="status">
          <h1 className={`${s.display} ${c.result}`}>{done === 'nurture' ? 'Thanks, we’ll be in touch.' : 'Thank you.'}</h1>
          <p className={c.resultText}>
            {done === 'nurture'
              ? 'We read every application ourselves.'
              : 'Thank you for telling us about your business. We may not be the right match just now, but we’re rooting for you, and the tips from your free check are yours to keep.'}
          </p>
          <div><Link href={done === 'nurture' ? '/portfolio' : '/journal'} className={`${s.pill} ${s.pillBig}`}>{done === 'nurture' ? 'See our work' : 'Read our free advice'}</Link></div>
        </section>
      </div>
    );
  }

  return (
    <div className={c.page}>
      <section className={c.intro}>
        <h1 className={`${s.display} ${c.title}`}>Let’s see if we’re a match.</h1>
        <p className={c.lede}>Tell us about you and your business. It takes about five minutes.</p>
      </section>
      <section className={`${c.panel} ${c.details}`}>
        <form className={`${f.form} ${c.apply}`} onSubmit={submit}>
          {!contact && (
            <div className={f.row}>
              <label className={f.field}><span>Name</span><input required maxLength={120} autoComplete="name" value={who.name} onChange={(e) => setWho({ ...who, name: e.target.value })} placeholder="Your name" /></label>
              <label className={f.field}><span>Email</span><input type="email" required maxLength={200} autoComplete="email" value={who.email} onChange={(e) => setWho({ ...who, email: e.target.value })} placeholder="you@business.com" /></label>
            </div>
          )}
          {questions.map((q, i) => q.options ? (
            <fieldset key={q.key} id={`q-${q.key}`} className={f.services}>
              <legend>{i + 1}. {ASK[q.key]}</legend>
              <div className={f.chips}>
                {q.options.map(([value, label]) => (
                  <button key={label} type="button" aria-pressed={a[q.key] === value} className={`${s.pill} ${f.chip} ${a[q.key] === value ? s.bMagenta : f.chipOff}`} onClick={() => setA((x) => ({ ...x, [q.key]: value }))}>{label}</button>
                ))}
              </div>
            </fieldset>
          ) : (
            <label key={q.key} id={`q-${q.key}`} className={f.field}>
              <span>{i + 1}. {ASK[q.key]}</span>
              {q.short
                ? <input maxLength={200} value={String(a[q.key] ?? '')} onChange={(e) => setA((x) => ({ ...x, [q.key]: e.target.value }))} placeholder="City and state" />
                : <textarea rows={3} maxLength={3000} value={String(a[q.key] ?? '')} onChange={(e) => setA((x) => ({ ...x, [q.key]: e.target.value }))} />}
            </label>
          ))}
          <p className={c.small}>Your answers are just for us. Read our <Link href="/privacy">privacy policy</Link>.</p>
          {error && <p className={f.error} role="alert">{error}</p>}
          <button type="submit" className={`${s.pill} ${s.pillBig} ${f.submit}`} disabled={sending}>{sending ? 'Sending…' : 'Send my application'}</button>
        </form>
      </section>
    </div>
  );
}
