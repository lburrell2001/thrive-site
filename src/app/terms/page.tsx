import type { Metadata } from 'next';
import LegalPage from '../components/LegalPage';
import { buildPageMetadata } from '@/lib/seo';
import { BUSINESS } from '@/lib/business';

export const metadata: Metadata = buildPageMetadata({
  title: 'Terms and Conditions',
  description: 'The terms for using the Thrive Creative Studios website, free tools, and client portal.',
  path: '/terms',
});

export default function TermsPage() {
  return (
    <LegalPage title="Terms and Conditions" updated="December 8, 2026">
      <p>
        These terms are between you and {BUSINESS.officialName}, also known as {BUSINESS.name} (“Thrive”, “we”, “us”). They cover
        this website, our free tools, and the client portal. By using them you agree to these terms. If you don’t agree, please don’t use them.
      </p>

      <h2>If you hire us</h2>
      <p>
        Your accepted estimate or proposal and your signed agreement cover the work: scope, price, payment, ownership, and cancellation.
        If they say something different from this page or our <a href="/refunds">Refund Policy</a>, they win.
      </p>

      <h2>Prices and timelines</h2>
      <p>
        Prices, packages, and timelines on this site are general information, not an offer. They can change, and they don’t include taxes
        or third-party costs such as domains, hosting, fonts, or ad spend unless we say so. Nothing is final until you accept a written estimate.
        Timelines start once we have your first payment and content, and depend on your feedback.
      </p>

      <h2>No promised results</h2>
      <p>
        Past work and client results show what happened for that business. They aren’t a promise of what will happen for yours. We can’t guarantee
        sales, search rankings, or followers.
      </p>

      <h2>Free tools and articles</h2>
      <p>
        The Brand Color Check, Website Check, and articles are general information, not legal, financial, or accessibility-compliance
        advice. Only submit a website you own or have permission to have checked.
      </p>

      <h2>Your portal account</h2>
      <p>Keep access to your email secure, since that’s how you sign in. Tell us right away if you think someone else has got in. You’re responsible for who you share your private links with.</p>

      <h2>What you send us</h2>
      <p>You keep your rights in anything you upload or send. You confirm you have permission to share it, and you let us use it to reply to you and do your work.</p>

      <h2>Our content</h2>
      <p>
        The designs, text, photos, code, and logos on this site belong to Thrive, our clients, or others who’ve let us use them. Please don’t copy,
        sell, or use them, or use them to train AI models, without written permission. Sharing a link is always fine. Other companies’ names and logos belong to them.
      </p>

      <h2>Copyright concerns</h2>
      <p>
        If you think something here uses your work without permission, email <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a> with
        what it is, where it appears, how to reach you, and a statement that you own it or act for the owner. We’ll look into it promptly.
      </p>

      <h2>Please don’t</h2>
      <ul>
        <li>Break the law, or pretend to be someone else</li>
        <li>Send spam, malware, or bulk automated requests</li>
        <li>Try to get into accounts, files, or systems that aren’t yours</li>
        <li>Remove watermarks or use drafts you haven’t paid for</li>
      </ul>

      <h2>Links to other sites</h2>
      <p>We link to sites we don’t run and aren’t responsible for what’s on them.</p>

      <h2>No warranties</h2>
      <p>We work to keep this site accurate and running, but as far as the law allows it’s provided “as is”, without warranties of any kind, including merchantability, fitness for a particular purpose, and non-infringement.</p>

      <h2>Limit of liability</h2>
      <p>
        As far as the law allows, we aren’t liable for indirect, incidental, special, or consequential losses, or lost profits or data, from using this
        site. Our total liability for this site and its free tools is limited to $100. Nothing here limits liability that can’t be limited by law, or rights you have that can’t be waived. Paid work is covered by the limits in your agreement.
      </p>

      <h2>Texas law</h2>
      <p>Texas law applies. Please email us first so we can try to fix a problem together. If we can’t, it will be handled in the state or federal courts located in Texas, unless the law where you live says otherwise.</p>

      <h2>The rest</h2>
      <p>
        You need to be 18 or older to hire us. If part of these terms can’t be enforced, the rest still applies. We can update them by posting a new version
        with a new date; changes don’t affect work already agreed. See also our <a href="/privacy">Privacy Policy</a>, <a href="/cookies">Cookie Policy</a>, <a href="/sms">Text Message Terms</a>, and <a href="/accessibility">Accessibility</a> page.
      </p>
    </LegalPage>
  );
}
