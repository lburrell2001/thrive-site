// The frame of every legal page: title, date, text, and who to contact.

import Shell from '../_site/Shell';
import { BUSINESS } from '@/lib/business';
import s from './legal.module.css';

export default function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <Shell>
      <div className={s.page}>
        <div className={s.inner}>
          <h1 className={s.title}>{title}</h1>
          <p className={s.updated}>Last updated {updated}</p>
          {children}
          <h2>Contact</h2>
          <p>
            {BUSINESS.name}<br />
            {BUSINESS.mailing}<br />
            <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a><br />
            <a href={`tel:${BUSINESS.tel}`}>{BUSINESS.phone}</a>
          </p>
        </div>
      </div>
    </Shell>
  );
}
