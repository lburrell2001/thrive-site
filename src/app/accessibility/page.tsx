import type { Metadata } from 'next';
import LegalPage from '../components/LegalPage';
import { buildPageMetadata } from '@/lib/seo';
import { BUSINESS } from '@/lib/business';

export const metadata: Metadata = buildPageMetadata({
  title: 'Accessibility',
  description: 'How Thrive Creative Studios works to make its website usable for everyone, and how to get help.',
  path: '/accessibility',
});

export default function AccessibilityPage() {
  return (
    <LegalPage title="Accessibility" updated="December 8, 2026">
      <p>We want everyone to be able to use our site. Our goal is the Web Content Accessibility Guidelines (WCAG) 2.1, level AA.</p>

      <h2>What we do</h2>
      <ul>
        <li>Check our public pages with automated accessibility tests</li>
        <li>Keep text readable against our colors</li>
        <li>Label forms and describe images</li>
        <li>Make menus and forms work with a keyboard, with a “Skip to content” link</li>
        <li>Turn off moving effects if your device asks for less motion</li>
      </ul>

      <h2>What we’re still working on</h2>
      <p>Some PDFs, design samples, and older videos in our portfolio, and parts of the client portal, may not be fully accessible yet. Automated tests don’t catch everything either.</p>

      <h2>Get help</h2>
      <p>If something’s hard to use, email <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a> or call <a href={`tel:${BUSINESS.tel}`}>{BUSINESS.phone}</a>. Tell us the page and what went wrong. We’ll aim to reply within 2 business days, and we’ll get you the information another way if you need it.</p>
    </LegalPage>
  );
}
