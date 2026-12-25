'use client';

// "Pick from portfolio" for a project in an email's project grid: choose a
// project, then one of its photos; the image, its description, the link to
// the project page, the title and caption are filled in (all still editable).

import { useEffect, useState } from 'react';
import p from '../proposals/proposals.module.css';
import d from './designer.module.css';
import { apiGet } from '../proposals/adminApi';
import { SITE_URL } from '@/lib/seo';
import type { Notify } from './fields';

export type PortfolioProject = {
  slug: string; title: string; caption: string; href: string;
  images: { src: string; thumb: string; alt: string }[];
};

let cache: Promise<PortfolioProject[]> | null = null;
const load = () => (cache ??= apiGet<PortfolioProject[]>('/api/emails/portfolio').catch((e) => { cache = null; throw e; }));

/** The email-safe JPEG for a case-study photo. */
export const emailImageUrl = (src: string) => `${SITE_URL}/email-image?src=${encodeURIComponent(src)}`;

export function PortfolioPicker({ onPick, notify }: {
  onPick: (item: { src: string; alt: string; href: string; title: string; caption: string }) => void;
  notify: Notify;
}) {
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<PortfolioProject[] | null>(null);
  const [slug, setSlug] = useState('');

  useEffect(() => {
    if (!open || projects) return;
    load().then(setProjects).catch((e) => { notify(e instanceof Error ? e.message : 'Could not load the portfolio', 'error'); setOpen(false); });
  }, [open, projects, notify]);

  if (!open) {
    return <button type="button" className={`${p.btn} ${p.btnSmall}`} onClick={() => setOpen(true)}>Pick from portfolio</button>;
  }
  const project = projects?.find((x) => x.slug === slug);
  return (
    <div className={d.picker}>
      <div className={d.pickerHead}>
        <span className={d.fieldLabel}>{project ? 'Pick a photo' : 'Pick a project'}</span>
        <button type="button" className={d.pickerClose} onClick={() => { setOpen(false); setSlug(''); }} aria-label="Close">✕</button>
      </div>
      {!projects ? <p className={d.hint}>Loading your portfolio…</p> : project ? (
        <>
          <button type="button" className={d.pickerBack} onClick={() => setSlug('')}>← All projects</button>
          <div className={d.pickerGrid}>
            {project.images.map((im) => (
              <button key={im.src} type="button" className={d.pickerTile} title={im.alt}
                onClick={() => { onPick({ src: emailImageUrl(im.src), alt: im.alt, href: project.href, title: project.title, caption: project.caption }); setOpen(false); setSlug(''); }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={im.thumb} alt={im.alt} loading="lazy" />
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className={d.pickerGrid}>
          {projects.map((x) => (
            <button key={x.slug} type="button" className={d.pickerTile} onClick={() => setSlug(x.slug)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.images[0]?.thumb} alt="" loading="lazy" />
              <span>{x.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
