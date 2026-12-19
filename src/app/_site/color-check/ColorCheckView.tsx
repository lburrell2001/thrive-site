'use client';

// The free Brand Color Check: one question at a time, then name and email,
// then the result right here. Sent to /api/contact like the contact form, so
// it arrives as an inquiry with the answers in the message.

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { trackConversion } from '@/lib/ads';
import { COLOR_CHECK } from '@/lib/websiteCheck';
import type { WorkPhoto } from '@/lib/workPhotos';
import { opinlyAnonId, opinlyIdentify } from '../../components/OpinlyPixel';
import { readAttribution } from '../../components/SiteTracker';
import { rd } from '../links';
import s from '../redesign.module.css';
import f from '../contact/contact.module.css';
import c from './color-check.module.css';
import { ANSWERS, MAX_SCORE, QUESTIONS, resultFor } from './questions';

const TONES = [s.bMagenta, s.bOrange, s.bBlue, s.bMint, s.bPurple, s.bBlack];
const ERROR = 'Something went wrong. Please try again, or email hello@thrivecreativestudios.org.';

export default function ColorCheckView({ photos }: { photos: WorkPhoto[] }) {
  // 0–5 the questions, 6 their details, 7 the result.
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const [form, setForm] = useState({ name: '', email: '', company: '', link: '' });
  // Their own application, once they're in.
  const [apply, setApply] = useState('/apply');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // Set at once, unlike state: one submission at a time, so one conversion.
  const busy = useRef(false);
  const head = useRef<HTMLHeadingElement>(null);
  const shown = useRef(0);

  // Each new step is read out, and back in view on a phone.
  useEffect(() => {
    if (shown.current === step) return; // not on load
    shown.current = step;
    head.current?.focus({ preventScroll: true });
    head.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [step]);

  const score = answers.reduce((n, a) => n + a, 0);
  const result = resultFor(score);
  const fixes = QUESTIONS.map((q, i) => ({ ...q, n: answers[i] ?? 0 })).filter((q) => q.n < 2).sort((a, b) => a.n - b.n).slice(0, 3);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((v) => ({ ...v, [key]: e.target.value }));

  function answer(n: number) {
    setAnswers((a) => { const next = [...a]; next[step] = n; return next; });
    setStep(step + 1);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSending(true); setError('');
    const message = [
      `Brand Color Check: ${score} of ${MAX_SCORE}. ${result.title}`,
      ...(form.link.trim() ? [`Website or Instagram: ${form.link.trim()}`] : []),
      '',
      ...QUESTIONS.map((q, i) => `${q.ask} ${ANSWERS[answers[i]]}`),
    ].join('\n');
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name, email: form.email, company: form.company, projectType: COLOR_CHECK, message,
          pageUrl: window.location.href, referrer: document.referrer, attribution: readAttribution(), opinlyAnonId: opinlyAnonId(),
        }),
      });
      if (res.ok) {
        opinlyIdentify(form.email);
        trackConversion('colorCheck');
        const data = await res.json().catch(() => ({}));
        setApply(data?.contact ? `/apply?contact=${data.contact}` : '/apply');
        setStep(QUESTIONS.length + 1);
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data?.error || ERROR);
      }
    } catch {
      setError('Network error. Please try again, or email hello@thrivecreativestudios.org.');
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  const q = QUESTIONS[step];
  return (
    <div className={c.page}>
      <section className={c.intro}>
        <h1 className={`${s.display} ${c.title}`}>Does your brand look like you?</h1>
        <p className={c.lede}>Take the free Brand Color Check. Six quick questions, and you’ll see where your color is showing and where it’s fading.</p>
      </section>

      {q ? (
        <section className={`${c.panel} ${TONES[step]}`} aria-label="Brand Color Check">
          <div className={c.progress}>
            <span>{step + 1} of {QUESTIONS.length}</span>
            {step > 0 && <button type="button" className={c.back} onClick={() => setStep(step - 1)}>Back</button>}
          </div>
          <h2 ref={head} tabIndex={-1} className={c.ask}>{q.ask}</h2>
          <div className={c.answers}>
            {[2, 1, 0].map((n) => (
              <button key={n} type="button" aria-pressed={answers[step] === n} className={`${s.pill} ${s.pillBig} ${c.answer} ${answers[step] === n ? c.picked : ''}`} onClick={() => answer(n)}>{ANSWERS[n]}</button>
            ))}
          </div>
        </section>
      ) : step === QUESTIONS.length ? (
        <section className={`${c.panel} ${c.details}`}>
          <div className={c.progress}><span>Last step</span><button type="button" className={c.back} onClick={() => setStep(step - 1)}>Back</button></div>
          <h2 ref={head} tabIndex={-1} className={c.ask}>Who’s this for?</h2>
          <form className={f.form} onSubmit={submit}>
            <div className={f.row}>
              <label className={f.field}><span>Name</span><input name="name" required autoComplete="name" value={form.name} onChange={set('name')} placeholder="Your name" /></label>
              <label className={f.field}><span>Email</span><input name="email" type="email" required autoComplete="email" value={form.email} onChange={set('email')} placeholder="you@business.com" /></label>
              <label className={f.field}><span>Business</span><input name="company" autoComplete="organization" value={form.company} onChange={set('company')} placeholder="Business name (optional)" /></label>
              <label className={f.field}><span>Website or Instagram</span><input name="link" maxLength={300} value={form.link} onChange={set('link')} placeholder="@yourbusiness (optional)" /></label>
            </div>
            <p className={c.small}>Your results show up right here. By sending this you agree we can email you about them. Read our <Link href="/privacy">Privacy Policy</Link>.</p>
            {error && <p className={f.error} role="alert">{error}</p>}
            <button type="submit" className={`${s.pill} ${s.pillBig} ${f.submit}`} disabled={sending}>{sending ? 'Checking…' : 'See my results'}</button>
          </form>
        </section>
      ) : (
        <>
          <section className={`${c.panel} ${s.bMagenta}`}>
            <p className={c.score}>{score} of {MAX_SCORE}</p>
            <h2 ref={head} tabIndex={-1} className={`${s.display} ${c.result}`}>{result.title}</h2>
            <p className={c.resultText}>{result.text}</p>
          </section>
          {fixes.length > 0 && (
            <section className={c.fixes}>
              <h2 className={c.ask}>Where to start</h2>
              <div className={c.cards}>
                {fixes.map((x, i) => <article key={x.name} className={`${c.card} ${[s.bOrange, s.bBlue, s.bMint][i]}`}><h3>{x.name}</h3><p>{x.tip}</p></article>)}
              </div>
            </section>
          )}
          <section className={c.next}>
            <h2 className={c.ask}>Want help bringing it out?</h2>
            <p>Tell us about your business and we’ll see if we’re a match. Our signature package, True Color, gives you a brand refresh, a website and three months of social media.</p>
            <div className={c.answers}>
              {/* A full load: analytics scripts don't follow them in. */}
              <a href={apply} className={`${s.pill} ${s.pillBig}`}>Apply to work with us</a>
              <Link href={rd('/true-color')} className={`${s.pill} ${s.pillBig} ${s.pillOutline}`}>See True Color</Link>
            </div>
          </section>
        </>
      )}

      <div className={c.photos}>
        {photos.map((p) => (
          <Link key={p.href} href={rd(p.href)} className={c.photo}><img src={p.src} alt={p.alt} loading="lazy" /><span>{p.caption}</span></Link>
        ))}
      </div>
    </div>
  );
}
