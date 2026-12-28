// Signing an intern agreement (migration 097), from the link in its email. The
// parent or guardian signs for anyone under 18. Once it's signed, cancelled or
// expired, the page shows none of the agreement.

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
          <h1 className="agreementTitle">{view.state === 'signed' ? 'This Agreement Is Signed' : 'This Link Isn’t Working'}</h1>
          <p>{view.state === 'signed'
            ? 'Thank you! There’s nothing else to do here. If you need a copy, reply to the email it came in.'
            : 'It may have expired or been replaced. Reply to the email it came in and I’ll send you a new one.'}</p>
          <p>You can also reach me at <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a>.</p>
        </div>
      </main>
    );
  }
  return <SignForm id={id} token={token!} title={view.title} body={view.body} minor={view.minor} internName={view.internName} />;
}
