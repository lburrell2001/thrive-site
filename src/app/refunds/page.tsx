import type { Metadata } from 'next';
import LegalPage from '../components/LegalPage';
import { buildPageMetadata } from '@/lib/seo';
import { BUSINESS } from '@/lib/business';

export const metadata: Metadata = buildPageMetadata({
  title: 'Refund Policy',
  description: 'How deposits, cancellations, monthly plans, and refunds work at Thrive Creative Studios.',
  path: '/refunds',
});

// Keep in step with the client agreement (contract_templates, "Ending it").
export default function RefundsPage() {
  return (
    <LegalPage title="Refund Policy" updated="December 30, 2026">
      <p>Everything we make is custom, so most payments cover time already spent on your project. This page explains how that works. Your signed agreement and accepted estimate come first if they say something different.</p>

      <h2>Deposits</h2>
      <p>Deposits reserve your place and cover work already started, so they aren’t refundable. If we can’t start your project at all, we’ll refund your deposit.</p>

      <h2>Canceling a project</h2>
      <p>
        Either of us can end a project with 14 days’ written notice. Email <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a>. You pay for
        the work done up to then. If you’ve paid for more than your deposit and the work done, we refund the difference.
      </p>

      <h2>Finished work</h2>
      <p>Payments for work you’ve approved or received aren’t refundable. If something isn’t what your estimate promised, tell us and we’ll fix it. Your estimate lists the revision rounds included.</p>

      <h2>Monthly plans</h2>
      <p>Some monthly plans have a minimum term, which your plan or estimate lists. Once it’s over, cancel with 14 days’ written notice. Months already billed and worked aren’t refunded. If you pay automatically, you can turn that off any time on your Billing page; it stops the charges, not the plan itself, so a minimum term still applies.</p>

      <h2>Third-party costs</h2>
      <p>Domains, hosting, fonts, stock photos, printing, app fees, and ad spend follow the other company’s refund rules.</p>

      <h2>Mistakes</h2>
      <p>If we charged you twice or charged the wrong amount, tell us and we’ll refund the difference in full.</p>

      <h2>How to ask</h2>
      <p>Email us with your invoice number and what happened. We’ll reply within 5 business days. Approved refunds go back to the way you paid within 30 days; your bank may take longer. Please email us before disputing a charge with your bank so we can try to fix it.</p>
      <p>Nothing here takes away rights you have by law.</p>
    </LegalPage>
  );
}
