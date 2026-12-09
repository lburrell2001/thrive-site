import type { Metadata } from 'next';
import LegalPage from '../components/LegalPage';
import { CookieSettingsButton } from '../components/CookieConsent';
import s from '../components/legal.module.css';
import { buildPageMetadata } from '@/lib/seo';

export const metadata: Metadata = buildPageMetadata({
  title: 'Cookie Policy',
  description: 'The cookies and browser storage thrivecreativestudios.org uses, what each is for, and how to turn them off.',
  path: '/cookies',
});

const ROWS: [string, string, string, string][] = [
  ['Necessary', 'thrive_consent (us)', 'Remembers your cookie choice', 'Until you clear it'],
  ['Necessary', 'Sign-in storage (Supabase, us)', 'Keeps clients signed in to the portal', 'Until you sign out'],
  ['Necessary', 'Stripe', 'Takes payments and prevents fraud, on Stripe’s own checkout page', 'Set by Stripe'],
  ['Basic counts', 'thrive_sid, thrive_sid_seen (us)', 'Groups the pages of one visit. Not used if you choose “Necessary only”', 'Until you close the tab'],
  ['Analytics', 'thrive_vid (us)', 'A random ID, to tell when someone comes back', 'Until you clear it'],
  ['Analytics', 'thrive_first_touch (us)', 'How you first found us', 'Until you clear it'],
  ['Analytics', 'Opinly', 'A random ID, to see which articles lead to inquiries', 'Until you clear it'],
  ['Advertising', '_gcl_au, _gcl_aw (Google)', 'Whether our Google ads lead to inquiries', 'About 90 days'],
  ['Advertising', 'IDE and similar (Google DoubleClick)', 'Ad measurement and showing you our ads elsewhere', 'Up to about 2 years'],
];

export default function CookiesPage() {
  return (
    <LegalPage title="Cookie Policy" updated="December 8, 2026">
      <p>Cookies are small files a site saves in your browser. We also use browser storage, which works in a similar way. This page covers both.</p>

      <h2>Your choice</h2>
      <p>Analytics and advertising stay off until you say yes. Change your choice here or at the bottom of any page: <CookieSettingsButton />.</p>
      <p>If your browser sends a Global Privacy Control signal, they stay off and we don’t ask. You can also block or delete cookies in your browser’s settings. The client portal needs its sign-in storage to work.</p>

      <h2>What we use</h2>
      <div className={s.tableWrap} tabIndex={0} role="region" aria-label="Cookies and storage we use">
        <table>
          <thead><tr><th scope="col">Type</th><th scope="col">Name</th><th scope="col">What it’s for</th><th scope="col">Kept</th></tr></thead>
          <tbody>{ROWS.map(([type, name, why, kept]) => <tr key={name}><td>{type}</td><td>{name}</td><td>{why}</td><td>{kept}</td></tr>)}</tbody>
        </table>
      </div>
      <p>Vercel’s page counts also run only if you agree to analytics. They don’t use cookies. Other companies can change their cookies; Google explains its own at <a href="https://policies.google.com/technologies/cookies">policies.google.com</a>.</p>
      <p>Our <a href="/privacy">Privacy Policy</a> explains what we do with the information.</p>
    </LegalPage>
  );
}
