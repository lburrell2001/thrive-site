'use client';

// The magenta "Let's Bring Your Color Back." band that closes every redesign page.
// It runs its own fade-in, so it also works on pages that don't use useReveal.

import Link from 'next/link';
import { rd } from './links';
import { useReveal } from './useReveal';
import s from './redesign.module.css';

export default function CtaBand({ heading = <>Let’s Bring Your<br />Color Back.</>, text = 'The world went minimal. Your brand doesn’t have to. Tell us about your business, and you’ll get a written proposal before any work begins.' }: { heading?: React.ReactNode; text?: string }) {
  const root = useReveal<HTMLElement>();
  return (
    <section ref={root} className={s.cta}>
      <h2 className={`${s.display} ${s.ctaHead} ${s.rise}`}>{heading}</h2>
      <p className={s.leadText}>{text}</p>
      <div className={s.ctaRow}>
        <Link href={rd('/contact')} className={`${s.pill} ${s.pillBig}`}>Let’s Start a Project</Link>
        <Link href="/book" className={`${s.pill} ${s.pillBig} ${s.pillOutline}`}>Book a call</Link>
      </div>
    </section>
  );
}
