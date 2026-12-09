// The automatic first look at a Website Check lead's site: Google PageSpeed
// (mobile) and what's in the homepage's HTML. Anything that fails is stored as
// an error and the rest carries on.
//
// The address comes from a public form, so every connection (redirects too)
// is checked as it's made: public addresses on the normal web ports only.

import 'server-only';
import http from 'node:http';
import https from 'node:https';
import { lookup as dnsLookup } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Check, SiteAudit } from './websiteCheck';

const MAX_BYTES = 1_500_000;

// ------------------------------------------------------------ safe fetching

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) blocked.addSubnet(net, bits, 'ipv4');
// Ordinary IPv6 is 2000::/3; these inside it can wrap an IPv4 address.
const v6 = new BlockList(); v6.addSubnet('2000::', 3, 'ipv6');
const v6Wrapped = new BlockList(); v6Wrapped.addSubnet('2001::', 32, 'ipv6'); v6Wrapped.addSubnet('2002::', 16, 'ipv6');

const isPublic = (ip: string) => isIP(ip) === 4 ? !blocked.check(ip, 'ipv4') : isIP(ip) === 6 && v6.check(ip, 'ipv6') && !v6Wrapped.check(ip, 'ipv6');

/** DNS that only ever answers with public addresses, so the check and the connection can't disagree. */
function publicLookup(host: string, opts: { all?: boolean; family?: number | string }, cb: (...args: unknown[]) => void) {
  dnsLookup(host, { all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((a) => !isPublic(a.address))) return cb(new Error('That address isn’t on the public web'));
    if (opts.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  });
}

/** "bloom.com" → "https://bloom.com/", or null when it isn't a website address. */
export function normalizeSiteUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    const host = u.hostname;
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
    if (isIP(host) || host.startsWith('[') || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host)) return null;
    if (/\.(local|localhost|internal|test|invalid|example|onion)$/i.test(host)) return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

function getOnce(url: string, deadline: number): Promise<{ status: number; location: string | null; body: string }> {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? https : http).get(url, {
      lookup: publicLookup as never,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WebsiteCheck/1.0)', Accept: 'text/html,*/*;q=0.5', 'Accept-Encoding': 'identity' },
    }, (res) => {
      const status = res.statusCode ?? 0;
      const location = status >= 300 && status < 400 ? res.headers.location ?? null : null;
      if (location) { clearTimeout(timer); res.destroy(); resolve({ status, location, body: '' }); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      const finish = () => { clearTimeout(timer); resolve({ status, location: null, body: Buffer.concat(chunks).toString('utf8') }); };
      res.on('data', (c: Buffer) => {
        chunks.push(c); size += c.length;
        // The top of the page is enough.
        if (size > MAX_BYTES) { finish(); res.destroy(); }
      });
      res.on('end', finish);
      res.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    const timer = setTimeout(() => req.destroy(new Error('The site took too long to answer')), Math.max(1, deadline - Date.now()));
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

async function get(url: string): Promise<{ url: string; status: number; body: string }> {
  const deadline = Date.now() + 15_000;
  let at = url;
  for (let hop = 0; hop < 6; hop++) {
    const r = await getOnce(at, deadline);
    if (!r.location) return { url: at, status: r.status, body: r.body };
    const next = normalizeSiteUrl(new URL(r.location, at).href);
    if (!next) throw new Error('The site redirects somewhere we can’t open');
    at = next;
  }
  throw new Error('The site redirects too many times');
}

// ------------------------------------------------------------ reading the page

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
};

function metaContent(html: string, key: 'name' | 'property', value: string): string {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if ((attr(tag, key) || attr(tag, key === 'name' ? 'property' : 'name')).toLowerCase() === value) return attr(tag, 'content');
  }
  return '';
}

const found = (text: string): Check => (text ? { ok: true, detail: text.replace(/&amp;/g, '&').replace(/&(#0?39|#x27|apos);/gi, '’').replace(/&quot;/g, '"').slice(0, 200) } : { ok: false });

/** A phone, email or booking link near the top: the markup up to about a screen of words. A good guess, not a screenshot. */
export function contactUpTop(html: string): Check {
  const body = (/<body\b[^>]*>([\s\S]*)/i.exec(html)?.[1] ?? html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, '');
  let words = 0, top = '';
  for (const [part] of body.matchAll(/<[^>]*>|[^<]+/g)) {
    top += part;
    if (!part.startsWith('<')) words += part.replace(/\s+/g, ' ').trim().length;
    if (words > 700) break;
  }
  const text = top.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  if (/href\s*=\s*["']?\s*tel:/i.test(top) || /(\(\d{3}\)\s?|\b\d{3}[-. ])\d{3}[-. ]\d{4}\b/.test(text)) return { ok: true, detail: 'Phone' };
  if (/href\s*=\s*["']?\s*mailto:/i.test(top) || /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i.test(text)) return { ok: true, detail: 'Email' };
  for (const m of top.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)) {
    const label = m[3].replace(/<[^>]*>/g, ' ');
    if (/\b(book(ing|ings)?( now| online| a| an| your| me)?|schedule|appointments?|reserv(e|ations?))\b/i.test(label) && !/\b(facebook|guestbook|books|notebook)\b/i.test(label)
      || /calendly|acuityscheduling|squareup\.com\/appointments|book\.squareup|vagaro|booksy|styleseat|glossgenius|fresha|opentable|resy\.com|setmore|mindbody/i.test(attr(` ${m[2]}`, 'href'))) return { ok: true, detail: 'Booking link' };
  }
  // Almost no words means the page is drawn by scripts, which this can't see.
  return words < 150 ? { ok: null } : { ok: false };
}

async function readPage(url: string): Promise<NonNullable<SiteAudit['page']>> {
  const [page, plain] = await Promise.all([
    get(url),
    get(`http://${new URL(url).hostname}/`).catch(() => null),
  ]);
  if (page.status >= 400) throw new Error(`The site answered with an error (${page.status})`);
  const html = page.body;
  const title = (/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  return {
    title: found(title),
    description: found(metaContent(html, 'name', 'description')),
    viewport: found(metaContent(html, 'name', 'viewport')),
    contact: contactUpTop(html),
    https: { ok: plain ? plain.url.startsWith('https:') : null },
    og_image: found(metaContent(html, 'property', 'og:image') || metaContent(html, 'property', 'og:image:url')),
  };
}

// ------------------------------------------------------------ PageSpeed

async function pageSpeed(url: string): Promise<NonNullable<SiteAudit['pagespeed']>> {
  const key = process.env.PAGESPEED_API_KEY?.trim();
  if (!key) throw new Error('Add PAGESPEED_API_KEY to turn on speed scores');
  const q = new URLSearchParams({ url, strategy: 'mobile', key });
  for (const c of ['performance', 'accessibility', 'seo', 'best-practices']) q.append('category', c);
  const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: AbortSignal.timeout(90_000), cache: 'no-store' })
    .catch(() => { throw new Error('Google PageSpeed took too long'); });
  const body = await res.json().catch(() => null) as {
    error?: { message?: string };
    lighthouseResult?: { categories?: Record<string, { score?: number | null }>; audits?: Record<string, { numericValue?: number }>; runtimeError?: { message?: string } };
  } | null;
  const lh = body?.lighthouseResult;
  if (!res.ok || !lh) throw new Error(`Google PageSpeed: ${(body?.error?.message ?? `error ${res.status}`).replaceAll(key, '…').slice(0, 200)}`);
  if (lh.runtimeError?.message) throw new Error(`Google PageSpeed: ${lh.runtimeError.message.slice(0, 200)}`);
  const score = (c: string) => { const s = lh.categories?.[c]?.score; return typeof s === 'number' ? Math.round(s * 100) : null; };
  const num = (a: string) => lh.audits?.[a]?.numericValue ?? null;
  const lcp = num('largest-contentful-paint'), cls = num('cumulative-layout-shift');
  return {
    performance: score('performance'), accessibility: score('accessibility'), seo: score('seo'), best_practices: score('best-practices'),
    lcp_ms: lcp === null ? null : Math.round(lcp), cls: cls === null ? null : Math.round(cls * 1000) / 1000,
  };
}

const reason = (e: unknown) => {
  const m = e instanceof Error ? e.message : '';
  const code = (e as { code?: string } | null)?.code ?? '';
  if (/ENOTFOUND|EAI_AGAIN/.test(code)) return 'That web address doesn’t exist';
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return 'The site’s security certificate has a problem';
  return (m || 'Couldn’t open the site').slice(0, 200);
};

/** Runs both looks and saves them on the inquiry. Never throws. */
export async function runSiteAudit(db: SupabaseClient, inquiryId: string, audit: SiteAudit): Promise<SiteAudit> {
  if (!audit.url) return audit;
  const [speed, page] = await Promise.allSettled([pageSpeed(audit.url), readPage(audit.url)]);
  const done: SiteAudit = {
    ...audit,
    status: 'done',
    at: new Date().toISOString(),
    pagespeed: speed.status === 'fulfilled' ? speed.value : null,
    pagespeed_error: speed.status === 'rejected' ? reason(speed.reason) : null,
    page: page.status === 'fulfilled' ? page.value : null,
    page_error: page.status === 'rejected' ? reason(page.reason) : null,
  };
  const { error } = await db.from('contact_inquiries').update({ site_audit: done }).eq('id', inquiryId);
  if (error) console.error('[site audit] not saved', error.message);
  return done;
}
