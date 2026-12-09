'use client';

// The site's frame on every public page: the two pills and logo up top, the
// full-screen menu of coloured panels, and the footer. Pages not redesigned
// yet render through PublicLayout with `legacy`, which keeps their own type
// (system font, normal tracking) inside the new frame.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import NewsletterSignup from '../components/NewsletterSignup';
import { CookieSettingsButton } from '../components/CookieConsent';
import { BUSINESS } from '@/lib/business';
import { rd } from './links';
import s from './redesign.module.css';

export const MENU: { n: string; label: string; href: string; tone: string; wide?: boolean }[] = [
  { n: '01', label: 'Home', href: '/', tone: s.bBlack },
  { n: '02', label: 'Work', href: '/portfolio', tone: s.bOrange },
  // Double width, so seven pages fill the grid's eight places.
  { n: '03', label: 'True Color', href: '/true-color', tone: s.bMagenta, wide: true },
  { n: '04', label: 'Services', href: '/services', tone: s.bBlue },
  { n: '05', label: 'About', href: '/about', tone: s.bMint },
  { n: '06', label: 'Journal', href: '/journal', tone: s.bPurple },
  { n: '07', label: 'Contact', href: '/contact', tone: s.bOrange },
];

export default function Shell({ children, legacy = false }: { children: React.ReactNode; legacy?: boolean }) {
  const pathname = usePathname();
  const home = pathname === '/';
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const openBtn = useRef<HTMLButtonElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);

  // The homepage hero has the big logo, so the header's logo waits until it's
  // scrolled past; every other page shows it straight away.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > (home ? window.innerHeight * 0.5 : 20));
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [home]);

  // The menu owns the page while it's open, and closes on navigation.
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const opener = openBtn.current;
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); opener?.focus(); };
  }, [menuOpen]);

  const showLogo = scrolled || !home;
  const year = new Date().getFullYear();

  return (
    <div className={s.page}>
      <a href="#content" className={s.skip} inert={menuOpen}>Skip to content</a>
      {/* While the menu is open the rest of the page is inert, so Tab stays inside it. */}
      <header inert={menuOpen} className={`${s.header} ${scrolled ? s.headerScrolled : ''} ${showLogo ? s.headerWithLogo : ''}`}>
        <Link href={rd('/contact')} className={s.pill}>Let’s Start a Project</Link>
        <Link href={rd('/')} className={s.headerLogo} aria-label="Thrive Creative Studios home" tabIndex={showLogo ? 0 : -1}>
          <img src="/new-thrive/logo.svg" alt="" />
        </Link>
        <button ref={openBtn} type="button" className={s.pill} aria-expanded={menuOpen} aria-controls="rd-menu" onClick={() => setMenuOpen(true)}>Menu</button>
      </header>

      {/* ── Menu: the pages as brand-colour cards, like the rest of the site ── */}
      <div id="rd-menu" className={`${s.menu} ${menuOpen ? s.menuOpen : ''}`} role="dialog" aria-modal="true" aria-label="Menu" inert={!menuOpen}>
        <div className={s.menuTop}>
          <Link href={rd('/contact')} className={s.pill} onClick={() => setMenuOpen(false)}>Let’s Start a Project</Link>
          <Link href={rd('/')} className={s.menuLogo} aria-label="Thrive Creative Studios home" onClick={() => setMenuOpen(false)}>
            <img src="/new-thrive/logo.svg" alt="" />
          </Link>
          <button ref={closeBtn} type="button" className={s.pill} onClick={() => setMenuOpen(false)}>Close</button>
        </div>
        <nav className={s.menuGrid} aria-label="Site">
          {MENU.map((m, i) => (
            <Link key={m.href} href={rd(m.href)} className={`${s.menuCard} ${m.tone} ${m.wide ? s.menuWide : ''}`} style={{ '--i': i } as React.CSSProperties} onClick={() => setMenuOpen(false)}>
              <span className={s.menuNum} aria-hidden>{m.n}</span>
              <span className={s.menuLabel}>{m.label}</span>
              <span className={s.menuArrow} aria-hidden>→</span>
            </Link>
          ))}
        </nav>
        <div className={s.menuFoot}>
          <a href="mailto:hello@thrivecreativestudios.org">hello@thrivecreativestudios.org</a>
          <a href="https://www.instagram.com/thrivecreativestudio_/" target="_blank" rel="noopener">Instagram</a>
          <Link href="/book" onClick={() => setMenuOpen(false)}>Book a call</Link>
          <a href="/portal/login">Client portal</a>
        </div>
      </div>

      <main id="content" tabIndex={-1} inert={menuOpen} className={legacy ? s.legacyBody : s.main}>{children}</main>

      <footer className={s.footer} inert={menuOpen}>
        <img src="/new-thrive/logo-white.svg" alt="Thrive Creative Studios" className={s.footerLogo} />
        <div className={s.footerCols}>
          <nav aria-label="Footer">
            {MENU.map((m) => <Link key={m.href} href={rd(m.href)}>{m.label}</Link>)}
            <a href="/portal/login">Client portal</a>
          </nav>
          <div className={s.footerNews}>
            <p className={s.smallHead}>Join our community</p>
            <NewsletterSignup className={s.newsForm} />
          </div>
        </div>
        <div className={s.footerLegal}>
          <address>
            {BUSINESS.name}, {BUSINESS.mailing}<br />
            <a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a> · <a href={`tel:${BUSINESS.tel}`}>{BUSINESS.phone}</a>
          </address>
          <nav aria-label="Legal">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/cookies">Cookies</Link>
            <Link href="/refunds">Refunds</Link>
            <Link href="/accessibility">Accessibility</Link>
            <Link href="/sms">Text terms</Link>
            <CookieSettingsButton className={s.linkBtn} />
          </nav>
        </div>
        <div className={s.footerBottom}>
          <p className={s.footerSmall}>© {year} Thrive Creative Studios · Black-owned · Black-led · Dallas, TX · <Link href="/amarillo-web-design">Amarillo Web Design</Link></p>
          <a href="/admin" className={s.adminBtn}>Admin</a>
        </div>
      </footer>
    </div>
  );
}
