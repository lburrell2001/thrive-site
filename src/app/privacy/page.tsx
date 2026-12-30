import type { Metadata } from 'next';
import LegalPage from '../components/LegalPage';
import { CookieSettingsButton } from '../components/CookieConsent';
import s from '../components/legal.module.css';
import { buildPageMetadata } from '@/lib/seo';
import { BUSINESS } from '@/lib/business';

export const metadata: Metadata = buildPageMetadata({
  title: 'Privacy Policy',
  description: 'What information Thrive Creative Studios collects through its website and client portal, how it is used, and your choices.',
  path: '/privacy',
});

// Every line here describes something the site does. Change one, change both.
export default function PrivacyPage() {
  const mail = <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a>;
  return (
    <LegalPage title="Privacy Policy" updated="December 30, 2026">
      <p>
        Thrive Creative Studios (“Thrive”, “we”, “us”) is a creative studio based in Texas. This policy covers
        thrivecreativestudios.org and our client portal: what we collect, why, who helps us, and what you can ask us to do.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>What you send us.</strong> When you use our contact form, Brand Color Check, Website Check, application, or call booking: your name, email, and what you tell us about your business, project, budget, and timeline. Your phone number and company are optional on our booking form.</li>
        <li><strong>Website Checks.</strong> We look at the public homepage you give us and run its address through Google’s PageSpeed test.</li>
        <li><strong>Applications.</strong> Your answers are scored by our system to help us see whether we’re a good fit and what to suggest next. If you’d like a person to look again, email us.</li>
        <li><strong>Client accounts.</strong> Name, company, email, and, if you add them, a mobile number, billing address, and text message preference. We also record when clients sign in, which portal pages they use, and actions such as downloads and payments.</li>
        <li><strong>Project records.</strong> Estimates, proposals, agreements, invoices, questionnaires, files, requests, and comments. When you sign, accept, or decline a document we record your name, the time, your IP address, and, for some documents, your browser, as proof.</li>
        <li><strong>Messages and calls.</strong> Emails, texts, voicemails, and notes of our calls and meetings, kept with your contact record.</li>
        <li><strong>Logins you share with us.</strong> Passwords saved in the portal vault are encrypted before they’re stored.</li>
        <li><strong>Payments.</strong> Stripe takes your card details. We don’t see or store your full card number. If you turn on automatic payments, Stripe keeps your card and we keep its brand, last four digits, and expiry date, with a record of what you agreed to: the amount, the time, your IP address, and your browser. Turning them off removes the card.</li>
        <li><strong>Information from others.</strong> If we reach out to you first, we may have found your business contact details on your website, on social media, at an event, or through a referral.</li>
      </ul>

      <h2>When you visit the site</h2>
      <ul>
        <li><strong>Basic visit counts.</strong> Pages viewed, time spent, whether you scrolled or clicked (yes or no, to spot bots), how you found us, device type, and approximate city from your IP address. We don’t store the IP address, only a scrambled code that changes daily. We keep no lasting ID in your browser unless you agree to analytics. If you send us a form, we connect it to that visit. Choosing “Necessary only” turns this off.</li>
        <li><strong>Analytics, if you agree.</strong> We add a random ID in your browser so we can tell when you come back, and connect earlier visits to a form you send. Opinly, which publishes our blog, and Vercel, our host, also count visits. If you type your email into one of our forms, Opinly receives it and keeps a one-way hash to match visits to inquiries.</li>
        <li><strong>Advertising, if you agree.</strong> Google Ads and Google Tag Manager use cookies to tell us whether our ads work and may show you our ads on other sites. Google receives your IP address and the page you’re on. If you send us a form or book a call, Google is told that it happened, along with a one-way hash of contact details you typed, such as your email, to match it to an ad click.</li>
      </ul>
      <p>
        Analytics and advertising scripts don’t run in the client portal or on private document links. You can change your mind
        any time: <CookieSettingsButton />. Details are in our <a href="/cookies">Cookie Policy</a>.
      </p>

      <h2>How we use it</h2>
      <ul>
        <li>To reply to you, follow up, and do the work you hire us for</li>
        <li>To send estimates, invoices, files, reminders, and project updates</li>
        <li>To take payments and keep business and tax records</li>
        <li>To send newsletters and marketing emails. Every one has an unsubscribe link</li>
        <li>To keep the site secure and understand what’s useful on it</li>
      </ul>

      <h2>Who we share it with</h2>
      <p>
        We don’t sell your personal information for money. If you agree to advertising cookies, Google receives information
        that some state laws call “sharing” or “selling” for targeted advertising. It’s off unless you turn it on.
      </p>
      <p>
        These companies process information to provide their services to us: Supabase (database, files, portal login), Vercel (hosting and
        analytics), Stripe (payments), Resend and Microsoft 365 (email and calendar), Twilio and Google Voice (calls and texts), Google (speed
        tests and, with your consent, advertising), and Opinly (blog and, with your consent, analytics). We may also share information when the law requires it, to
        protect our rights, or if the business is sold or merged.
      </p>

      <h2>Text messages</h2>
      <p>We only text you project updates if you opt in. Reply STOP to any of them to stop. See our <a href="/sms">Text Message Terms</a>.</p>
      <p className={s.callout}>
        No mobile information will be shared with third parties or affiliates for marketing or promotional
        purposes. Text messaging originator opt-in data and consent are not shared with any third parties.
      </p>

      <h2>Your rights</h2>
      <p>Wherever you live, you can ask us to:</p>
      <ul>
        <li>Tell you what we have about you and give you a copy</li>
        <li>Correct or delete it</li>
        <li>Stop using it for marketing, targeted advertising, or scoring</li>
      </ul>
      <p>
        Email {mail}. We’ll confirm it’s you and answer within 45 days. If we say no, we’ll tell you why, and you can reply
        to appeal. If we still disagree, you can contact your state’s attorney general (in Texas, texasattorneygeneral.gov). We won’t
        treat you differently for asking. Some records, like invoices and signed agreements, we have to keep.
      </p>
      <p>If your browser sends a Global Privacy Control signal, we treat it as a no to analytics and advertising.</p>

      <h2>How long we keep it</h2>
      <p>
        Client and project records: while we work together, and afterward as needed for tax, legal, and business records.
        Inquiries that don’t become projects: until they’re no longer needed, or you ask us to delete them.
      </p>

      <h2>Security</h2>
      <p>
        We use encrypted connections, restricted access, and encryption for stored passwords. No system is perfectly secure. If a
        breach affects you, we’ll notify you as the law requires.
      </p>

      <h2>Children</h2>
      <p>Our site and services are for businesses and adults. We don’t knowingly collect information online from children under 13. If you think we have, email us and we’ll delete it.</p>

      <h2>Where it’s kept</h2>
      <p>We’re in the United States, and the information we collect may be processed there and wherever our providers operate.</p>

      <h2>Changes</h2>
      <p>If we change this policy we’ll update the date at the top. If it’s a big change, we’ll say so on the site or by email.</p>
    </LegalPage>
  );
}
