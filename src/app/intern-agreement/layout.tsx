import type { Metadata } from 'next';
import '@/styles/proposal-chrome.css';
import '../e/estimate-page.css';
import { proposalFontClass } from '@/lib/proposalFonts';

/** Intern agreements (097) are private, reached by a secret link: never indexed, and the title names nobody. */
export const metadata: Metadata = {
  title: 'Your agreement',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false, noimageindex: true } },
};

export default function InternAgreementLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`proposalChrome estimatePage ${proposalFontClass}`} style={{ minHeight: '100dvh' }}>
      {children}
    </div>
  );
}
