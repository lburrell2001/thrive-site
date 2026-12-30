import type { Metadata } from 'next';
import '@/styles/proposal-chrome.css';
import '../e/estimate-page.css';
import { proposalFontClass } from '@/lib/proposalFonts';

/** Monthly plans (105) are private, reached by a secret link: never indexed. */
export const metadata: Metadata = {
  title: 'Your monthly plan',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false, noimageindex: true } },
};

export default function PlanLayout({ children }: { children: React.ReactNode }) {
  return <div className={`proposalChrome estimatePage ${proposalFontClass}`} style={{ minHeight: '100dvh' }}>{children}</div>;
}
