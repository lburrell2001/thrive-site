// Signing an intern agreement (migration 097), from the link in its email. The
// intern signs, and for anyone under 18 so does a parent or guardian, each from
// their own link (098). Once they've signed, or it's cancelled or expired, the
// page shows none of the agreement.

import { proposalServiceClient, firstParam } from '@/lib/proposalAccess';
import { signingView } from '@/lib/internAgreements';
import { BUSINESS } from '@/lib/business';
import { SignForm } from './SignForm';

export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string | string[] }> };

export default async function InternAgreementPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const token = firstParam((await searchParams).t);
  const view = await signingView(proposalServiceClient(), id, token);

  if (view.state !== 'open') {
    return (
      <main className="agreement">
        <div className="agreementPaper">
          <h1 className="agreementTitle">{view.state === 'signed' ? (view.finished ? 'This Agreement Is Signed' : 'You’ve Signed This') : 'This Link Isn’t Working'}</h1>
          <p>{view.state === 'signed'
            ? view.finished
              ? 'Everyone has signed, so there’s nothing else to do here. If you need a copy, reply to the email it came in.'
              : 'Thank you! There’s nothing else to do. Once everyone has signed, I’ll email you the finished copy.'
            : 'It may have expired or been replaced. Reply to the email it came in and I’ll send you a new one.'}</p>
          <p>You can also reach me at <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a>.</p>
        </div>
      </main>
    );
  }
  return <SignForm id={id} token={token!} title={view.title} body={view.body} as={view.as} minor={view.minor} internName={view.internName} />;
}
