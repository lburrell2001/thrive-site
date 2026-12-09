'use client';

// True Color, the signature package. Prices and founding spots come from
// src/app/true-color/config.ts.

import Link from 'next/link';
import { TRUE_COLOR as T } from '@/app/true-color/config';
import type { WorkPhoto } from '@/lib/workPhotos';
import { rd } from '../links';
import { ThriveIcon, type ThriveIconName } from '../ThriveIcons';
import { useReveal } from '../useReveal';
import s from '../redesign.module.css';
import t from './true-color.module.css';

const FOR_YOU = ['You answer your own DMs.', 'You have a story worth showing.', 'You’re done blending in.'];

const INCLUDED: { title: string; text: string; icon: ThriveIconName; tone: string }[] = [
  { title: 'Brand Refresh', icon: 'palette', tone: s.bMagenta, text: 'We clean up your logo, choose your colors and type, and put it all in a one-page brand guide.' },
  { title: 'Starter Website', icon: 'web', tone: s.bOrange, text: 'Three to five pages that look and sound like you. We write the copy.' },
  { title: '3 Months of Social', icon: 'social', tone: s.bBlue, text: 'We manage your social media for three months, starting the day you launch.' },
  { title: 'Launch Kit', icon: 'sparkle', tone: s.bMint, text: 'Announcement graphics and a brand reveal post, ready for the big day.' },
];

const TIMELINE = [
  { when: 'Weeks 1–2', title: 'Brand', text: 'Your logo, colors, type and guide come together.', tone: s.bMagenta },
  { when: 'Weeks 3–5', title: 'Website', text: 'We write, design and build your site.', tone: s.bOrange },
  { when: 'Week 6', title: 'Launch', text: 'You go live, and social starts the same day.', tone: s.bMint },
];

function ColorCheck({ className = '' }: { className?: string }) {
  return <Link href={rd('/color-check')} className={`${s.pill} ${s.pillBig} ${t.check} ${className}`}>Get your free Brand Color Check</Link>;
}

function Payments({ list }: { list: { amount: string; when: string }[] }) {
  return <ul className={t.payments}>{list.map((x) => <li key={x.when}><span>{x.when}</span><strong>{x.amount}</strong></li>)}</ul>;
}

export default function TrueColorView({ photos }: { photos: WorkPhoto[] }) {
  const root = useReveal<HTMLDivElement>();
  return (
    <div ref={root} className={t.page}>
      {/* ── Hero ── */}
      <section className={t.heroWrap}>
        <div className={`${t.hero} ${s.bMagenta}`}>
          <h1 className={`${s.display} ${t.title}`}>Your brand should look like you. True Color makes sure it does.</h1>
          <div>
            <p className={t.lede}>We bring the color back to founder-led brands with a real story. If you’ve been told to “clean it up,” we disagree. Your magic is that you aren’t quiet.</p>
            <ColorCheck />
          </div>
        </div>
        <div className={t.photos}>
          {photos.map((p) => (
            <Link key={p.href} href={rd(p.href)} className={t.photo}>
              <img src={p.src} alt={p.alt} />
              <span className={t.tag}>{p.caption}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* ── Who it's for ── */}
      <section className={t.block}>
        <h2 className={`${s.display} ${t.heading} ${s.rise}`}>For founders who show up as themselves</h2>
        <ul className={t.forYou}>
          {FOR_YOU.map((f) => <li key={f} className={s.rise}>{f}</li>)}
        </ul>
        <p className={t.notFor}><strong>It’s not for you</strong> if you want to play it safe and look like the big brands.</p>
      </section>

      {/* ── What's included ── */}
      <section className={t.block}>
        <h2 className={`${s.display} ${t.heading} ${s.rise}`}>What’s included</h2>
        <div className={t.cards}>
          {INCLUDED.map((x, i) => (
            <article key={x.title} className={`${t.card} ${x.tone} ${s.rise}`} style={{ '--d': `${i * 70}ms` } as React.CSSProperties}>
              <ThriveIcon name={x.icon} className={t.icon} />
              <h3 className={t.cardTitle}>{x.title}</h3>
              <p>{x.text}</p>
            </article>
          ))}
        </div>
      </section>

      {/* ── Timeline ── */}
      <section className={t.block}>
        <div className={`${t.timeline} ${s.bBlack}`}>
          <h2 className={`${s.display} ${t.heading}`}>Live in 6 weeks.</h2>
          <ol className={t.steps}>
            {TIMELINE.map((x) => (
              <li key={x.title}>
                <span className={`${t.when} ${x.tone}`}>{x.when}</span>
                <h3 className={t.cardTitle}>{x.title}</h3>
                <p>{x.text}</p>
              </li>
            ))}
          </ol>
          <p className={t.fine}>Six weeks is our usual schedule. It starts once we have your first payment and content, and depends on getting your feedback on time.</p>
        </div>
      </section>

      {/* ── Investment ── */}
      <section className={t.block} id="investment">
        <h2 className={`${s.display} ${t.heading} ${s.rise}`}>Your investment</h2>
        <div className={`${t.prices} ${T.foundingSpotsLeft > 0 ? '' : t.pricesOne}`}>
          <article className={t.price}>
            <h3 className={t.cardTitle}>True Color</h3>
            <p className={t.amount}>{T.price}</p>
            <p>{T.paidInFull}</p>
            <h4 className={t.or}>Or split it into {T.payments.length} payments</h4>
            <Payments list={T.payments} />
          </article>
          {T.foundingSpotsLeft > 0 && (
            <article className={`${t.price} ${t.founding} ${s.bMagenta}`}>
              <h3 className={t.cardTitle}>Founding clients</h3>
              <p className={t.amount}>{T.foundingPrice}</p>
              <p>Our first {T.foundingSpotsTotal} clients get this price in exchange for an honest review, good or bad, and permission to share their before and after.</p>
              <h4 className={t.or}>Or split it into {T.foundingPayments.length} payments</h4>
              <Payments list={T.foundingPayments} />
              <p className={t.spots}>{T.foundingSpotsLeft} of {T.foundingSpotsTotal} spots left</p>
            </article>
          )}
        </div>
      </section>

      {/* ── Not ready ── */}
      <section className={t.block}>
        <div className={t.notReady}>
          <h2 className={t.cardTitle}>Not ready for the full package?</h2>
          <p>Start with just the brand refresh. <Link href={rd('/book')} className={t.link}>Book a call</Link> and we’ll talk it through.</p>
        </div>
      </section>

      {/* ── Close ── */}
      <section className={`${t.close} ${s.bMagenta}`}>
        <h2 className={`${s.display} ${t.closeHead}`}>Show us your true color.</h2>
        <ColorCheck />
      </section>
    </div>
  );
}
