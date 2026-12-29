'use client';

// Photos for a post from one portfolio project, in the order they're tapped.

import { useEffect, useState } from 'react';
import p from '../proposals/proposals.module.css';
import w from '../crm/workspace.module.css';
import s from './social.module.css';
import { apiGet } from '../proposals/adminApi';
import { Dialog } from '../interns/Dialog';

type Project = { slug: string; title: string; images: { src: string; thumb: string; alt: string }[] };

export function PortfolioPhotos({ max, onClose, onAdd }: { max: number; onClose: () => void; onAdd: (srcs: string[]) => Promise<void> }) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [slug, setSlug] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let off = false;
    apiGet<Project[]>('/api/emails/portfolio').then((x) => { if (!off) setProjects(x); }).catch((e) => { if (!off) setError(e instanceof Error ? e.message : 'Could not load the portfolio'); });
    return () => { off = true; };
  }, []);
  const project = projects?.find((x) => x.slug === slug);
  const toggle = (src: string) => setPicked((c) => (c.includes(src) ? c.filter((x) => x !== src) : c.length < max ? [...c, src] : c));

  async function add() {
    setBusy(true); setError('');
    try { await onAdd(picked); } catch (e) { setError(e instanceof Error ? e.message : 'Could not add them'); setBusy(false); }
  }

  return (
    <Dialog title={project ? project.title : 'Pick A Project'} onClose={() => { if (!busy) onClose(); }}>
      {project && <button type="button" className={`${p.btn} ${p.btnSmall}`} disabled={busy} onClick={() => setSlug('')}>← All projects</button>}
      {!projects && !error && <p className={w.muted}>Loading your portfolio…</p>}
      <div className={s.picker}>
        {project ? project.images.map((im) => (
          <button key={im.src} type="button" className={`${s.tile} ${picked.includes(im.src) ? s.on : ''}`} data-n={picked.indexOf(im.src) + 1} aria-pressed={picked.includes(im.src)} disabled={busy} onClick={() => toggle(im.src)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={im.thumb} alt={im.alt} loading="lazy" />
          </button>
        )) : projects?.map((x) => (
          <button key={x.slug} type="button" className={s.tile} onClick={() => setSlug(x.slug)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={x.images[0]?.thumb} alt="" loading="lazy" /><span>{x.title}</span>
          </button>
        ))}
      </div>
      {error && <p className={s.bad} role="alert">{error}</p>}
      <div className={s.actions}>
        <button type="button" className={`${p.btn} ${p.btnPrimary}`} disabled={busy || !picked.length} onClick={() => void add()}>{busy ? 'Adding…' : picked.length ? `Add ${picked.length} ${picked.length === 1 ? 'photo' : 'photos'}` : 'Add photos'}</button>
        <button type="button" className={p.btn} disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}
