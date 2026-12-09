import type { Metadata } from 'next';
import Link from 'next/link';
import Shell from '../../_site/Shell';
import s from '../../_site/redesign.module.css';
import c from '../../_site/color-check/color-check.module.css';

export const metadata: Metadata = { title: 'Your Website Check Is On Its Way', robots: { index: false } };

export default function ThankYouPage() {
  return (
    <Shell>
      <div className={c.page}>
        <section className={`${c.panel} ${s.bMagenta}`}>
          <h1 className={`${s.display} ${c.result}`}>You’re in!</h1>
          <p className={c.resultText}>We’ll send your Website Check within 3 business days: what’s working, what’s costing you customers, and one quick win.</p>
          <div><Link href="/portfolio" className={`${s.pill} ${s.pillBig}`}>See our work while you wait</Link></div>
        </section>
      </div>
    </Shell>
  );
}
