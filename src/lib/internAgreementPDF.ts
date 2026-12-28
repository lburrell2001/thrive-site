// An intern agreement as a PDF, made on the server: the logo and pink stripe
// like the invoices, the wording, then signature lines (blank to sign on paper,
// or filled in once it's signed online).

import 'server-only';
import { jsPDF } from 'jspdf';
import { SITE_URL } from './seo';
import { BUSINESS } from './business';

const PINK = '#e50586', INK = '#141414', MUTED = '#6b6b6b';
const W = 210, H = 297, M = 22, RIGHT = W - M - 7, TEXT_W = RIGHT - M;

export type AgreementForPDF = {
  title: string;
  body: string;
  internName: string;
  minor: boolean;
  guardianName: string | null;
  signature?: { name: string; at: string; hash: string } | null;
};

// The PDF's built-in font covers Western European letters. Others lose their
// accent (Nguyễn → Nguyen) rather than printing as the wrong character.
const EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const fits = (c: string) => c === '\n' || (c >= ' ' && c <= '~') || (c >= '\u00a0' && c <= '\u00ff') || EXTRA.includes(c);
export const pdfText = (s: string) => Array.from(s.normalize('NFC')).map((c) => {
  if (fits(c)) return c;
  if (c === '\t') return ' ';
  return Array.from(c.normalize('NFD')).filter(fits).join('') || (/\p{M}|\p{Cf}/u.test(c) ? '' : '?');
}).join('');

let logo: { data: string; ratio: number } | null = null;
async function loadLogo() {
  if (logo) return logo;
  try {
    // Files in public/ aren't inside the function on Vercel, so it's fetched.
    const res = await fetch(`${SITE_URL}/new-thrive/logo.png`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    logo = { data: `data:image/png;base64,${bytes.toString('base64')}`, ratio: bytes.readUInt32BE(20) / bytes.readUInt32BE(16) };
    return logo;
  } catch {
    return null;
  }
}

export async function agreementPDF(a: AgreementForPDF): Promise<Buffer> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: pdfText(a.title), author: BUSINESS.officialName });
  let y = M;
  const stripe = () => { doc.setFillColor(PINK); doc.rect(W - 7, 0, 7, H, 'F'); };
  const room = (need: number) => { if (y + need > H - M) { doc.addPage(); stripe(); y = M; } };
  stripe();

  const img = await loadLogo();
  if (img) { doc.addImage(img.data, 'PNG', M, y, 40, 40 * img.ratio); y += 40 * img.ratio + 16; }

  const heading = (text: string, size: number, color: string) => {
    doc.setFont('helvetica', 'bold').setFontSize(size);
    const lines = doc.splitTextToSize(pdfText(text), TEXT_W) as string[];
    const step = size * 0.45;
    room(lines.length * step + 12);
    doc.setTextColor(color);
    for (const l of lines) { doc.text(l, M, y); y += step; }
    y += 2;
  };

  // Letter by letter: measuring a whole word counts kerning the PDF doesn't draw,
  // which swallowed the space after words like "You".
  const widthOf = (word: string) => Array.from(word).reduce((t, c) => t + doc.getTextWidth(c), 0);

  /** Wrapped text with **bold**, word by word. */
  const flow = (text: string, indent = 0) => {
    doc.setFontSize(10.5).setTextColor(INK);
    const LINE = 5.2;
    let x = M + indent;
    room(LINE);
    let gap = false;
    for (const [i, part] of pdfText(text).split('**').entries()) {
      doc.setFont('helvetica', i % 2 ? 'bold' : 'normal');
      for (const token of part.split(/(\s+)/)) {
        if (!token) continue;
        if (/^\s+$/.test(token)) { gap = true; continue; }
        // A word longer than the line (a long address) is cut to fit.
        for (const word of doc.splitTextToSize(token, TEXT_W - indent) as string[]) {
          const space = gap && x > M + indent ? doc.getTextWidth(' ') : 0;
          const width = widthOf(word);
          if (x + space + width > RIGHT) { y += LINE; room(LINE); x = M + indent; }
          else x += space;
          doc.setFontSize(10.5).setTextColor(INK).text(word, x, y);
          x += width;
          gap = false;
        }
      }
    }
    y += LINE;
  };

  heading(a.title, 21, INK);
  y += 3;
  for (const chunk of a.body.replace(/\r/g, '').trim().split(/\n{2,}/)) {
    const lines = chunk.split('\n').filter((l) => l.trim());
    if (!lines.length) continue;
    if (lines.length === 1 && /^#{1,3}\s+/.test(lines[0])) { y += 2; heading(lines[0].replace(/^#{1,3}\s+/, ''), 12.5, PINK); continue; }
    for (const line of lines) {
      const item = /^\s*[-*]\s+/.test(line);
      if (item) { room(6); doc.setFont('helvetica', 'normal').setFontSize(10.5).setTextColor(INK).text('•', M + 1, y); }
      flow(item ? line.replace(/^\s*[-*]\s+/, '') : line, item ? 6 : 0);
    }
    y += 2.5;
  }

  // Signatures, kept together on one page.
  const signed = a.signature ?? null;
  const signedDay = signed ? new Date(signed.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }) : '';
  const rows: { label: string; value: string | null; date: string }[] = !a.minor
    ? [{ label: `Intern: ${a.internName}`, value: signed?.name ?? null, date: signedDay }]
    : signed
      // Online, the parent or guardian signs for them, so there's no empty intern line.
      ? [{ label: `Parent or legal guardian${a.guardianName ? `: ${a.guardianName}` : ''}, signing for ${a.internName} (under 18)`, value: signed.name, date: signedDay }]
      : [{ label: `Parent or legal guardian${a.guardianName ? `: ${a.guardianName}` : ''}`, value: null, date: '' }, { label: `Intern: ${a.internName}`, value: null, date: '' }];
  rows.push({ label: `For ${BUSINESS.officialName}: Lauren Burrell`, value: signed ? 'Lauren Burrell' : null, date: signedDay });

  room(16 + rows.length * 22 + (signed ? 18 : 0));
  y += 4;
  heading('Signatures', 12.5, PINK);
  for (const r of rows) {
    y += 9;
    if (r.value) doc.setFont('times', 'italic').setFontSize(17).setTextColor('#3943b7').text((doc.splitTextToSize(pdfText(r.value), 112) as string[])[0], M, y);
    if (r.date) doc.setFont('helvetica', 'normal').setFontSize(10.5).setTextColor(INK).text(r.date, M + 122, y);
    y += 2;
    doc.setDrawColor(INK).setLineWidth(0.3).line(M, y, M + 114, y).line(M + 122, y, RIGHT, y);
    y += 4;
    const label = doc.setFont('helvetica', 'normal').setFontSize(8.5).splitTextToSize(pdfText(r.label), 114) as string[];
    doc.setTextColor(MUTED).text(label, M, y).text('Date', M + 122, y);
    y += label.length * 3.8;
  }
  if (signed) {
    y += 6;
    const when = new Date(signed.at).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'long', timeStyle: 'short' });
    const note = `Signed online by ${signed.name} on ${when} (Central Time) by typing their full name and agreeing to this document. Fingerprint of the text, name and time (SHA-256): ${signed.hash}`;
    doc.setFontSize(8).setTextColor(MUTED).text(doc.splitTextToSize(pdfText(note), TEXT_W) as string[], M, y);
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i).setFont('helvetica', 'normal').setFontSize(8).setTextColor(MUTED);
    doc.text(`${BUSINESS.officialName} · ${BUSINESS.mailing}`, M, H - 10).text(`Page ${i} of ${pages}`, RIGHT, H - 10, { align: 'right' });
  }
  return Buffer.from(doc.output('arraybuffer'));
}
