import type { NextConfig } from "next";
import { withOpinlyConfig } from "@opinly/next";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const withPWA = require("next-pwa")({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
});

const nextConfig: NextConfig = {
  reactStrictMode: true,
  turbopack: {
    root: __dirname,
  },
  // The proposal PDF starts headless Chrome from @sparticuz/chromium, which
  // reads its compressed browser from bin/ at run time. File tracing doesn't
  // follow that read, so without this the function ships without Chrome and
  // every PDF falls back to the print page.
  outputFileTracingIncludes: {
    // A glob: '[id]' would read as a character class.
    '/api/proposals/*/pdf': ['./node_modules/@sparticuz/chromium/bin/**'],
  },
  async redirects() {
    return [
      // The client content app (094): the short link to text clients.
      { source: "/send", destination: "/portal/app", permanent: false },
      { source: "/work/burrell-group", destination: "/work/the-burrell-group", permanent: true },
      { source: "/work/curl-co", destination: "/work/curl-and-co", permanent: true },
      { source: "/work/st-john", destination: "/portfolio", permanent: true },
      // One canonical host. Vercel's domain settings already 308 www to the
      // apex before requests reach the app; this is the backup if that is
      // ever removed. It only goes www → apex, so it can't loop.
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.thrivecreativestudios.org" }],
        destination: "https://thrivecreativestudios.org/:path*",
        permanent: true,
      },
      // Project pages live under /work; /portfolio is only the index.
      { source: "/portfolio/:slug", destination: "/work/:slug", permanent: true },
      // The old homepage address, and the Nov 2026 redesign's preview pages
      // (it's live now), go to the real pages.
      { source: "/newhomepage", destination: "/", permanent: true },
      // UX design is part of Web Design & Development now (2026-11-11).
      { source: "/services/ux-design", destination: "/services/digital-design", permanent: true },
      { source: "/redesign", destination: "/", permanent: true },
      { source: "/work", destination: "/portfolio", permanent: true },
      { source: "/redesign/work", destination: "/portfolio", permanent: true },
      { source: "/redesign/work/:slug", destination: "/work/:slug", permanent: true },
      { source: "/redesign/services/:slug", destination: "/services/:slug", permanent: true },
      { source: "/redesign/contact", destination: "/contact", permanent: true },
      // The agency's own site was taken out of the portfolio (2026-10-11).
      { source: "/work/thrive-site", destination: "/portfolio", permanent: true },
      // Clients joined Contacts as People (2026-12-16); ?client=<portal id> still opens them.
      { source: "/admin/clients", destination: "/admin/crm/contacts?view=client", permanent: false },
      { source: "/admin/crm/prospects", destination: "/admin/crm/contacts?view=prospect", permanent: false },
      { source: "/admin/questionnaires", destination: "/admin/projects?tab=questionnaires", permanent: false },
      // Work in progress became Projects, each project's one home (2026-12-16).
      { source: "/admin/work", destination: "/admin/projects", permanent: false },
      { source: "/admin/work/:id", destination: "/admin/projects/:id", permanent: false },
      // Newsletters and prospect emails became one Emails area in the CRM.
      { source: "/admin/crm/newsletters", destination: "/admin/crm/emails", permanent: false },
      { source: "/admin/crm/newsletters/:id", destination: "/admin/crm/emails/:id", permanent: false },
      { source: "/admin/crm/prospecting", destination: "/admin/crm/emails?tab=templates", permanent: false },
      { source: "/admin/crm/prospecting/:id", destination: "/admin/crm/emails/templates/:id", permanent: false },
      // The proposal builder moved into the CRM.
      { source: "/admin/proposals", destination: "/admin/crm/proposals", permanent: false },
      { source: "/admin/proposals/:path*", destination: "/admin/crm/proposals/:path*", permanent: false },
      // One admin (2026-11-04): CRM Today merged into Home, the two Calls pages
      // into one, Visitors into Analytics, and every setting into Settings.
      // The query string carries over, so ?contact=… links still open the panel.
      { source: "/admin/crm", destination: "/admin", permanent: false },
      { source: "/admin/calls", destination: "/admin/crm/calls", permanent: false },
      { source: "/admin/crm/visitors", destination: "/admin/analytics?tab=visitors", permanent: false },
      { source: "/admin/security", destination: "/admin/settings?tab=security", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        // Baseline security headers on every response. The CSP here only sets
        // the directives that can't break third-party scripts (GTM, Opinly,
        // Stripe, Vercel): no framing by other sites, no <base> hijacking, no
        // plugins. No upgrade-insecure-requests: Safari applies it to
        // http://localhost and the dev site loads without CSS; HSTS already
        // keeps the live site on https.
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), usb=(), browsing-topics=()" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          {
            key: "Content-Type",
            value: "application/manifest+json",
          },
        ],
      },
      {
        // Admin and the client portal carry a noindex meta tag from their
        // layouts; this covers crawlers that only read headers.
        source: "/:area(admin|portal)/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // Intern agreements are signed through a secret link (097): never
        // indexed, never cached, and the key never leaves in a Referer.
        source: "/intern-agreement/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, noimageindex" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
      {
        // Monthly plans (105) are approved through a secret link, the same way.
        source: "/plan/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive, noimageindex" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
      {
        // Proposals are private documents behind a secret link. The noindex
        // meta tag in app/p/layout.tsx covers crawlers that render; this
        // covers the ones that only read headers.
        source: "/p/:path*",
        headers: [
          {
            key: "X-Robots-Tag",
            value: "noindex, nofollow, noarchive, noimageindex",
          },
          {
            key: "Referrer-Policy",
            // Keeps the access token out of the Referer header on any
            // outbound click from inside the proposal.
            value: "no-referrer",
          },
        ],
      },
    ];
  },
};

// Opinly blog at /blog: sets the SDK's env vars (site URL and blog path are
// reported to Opinly from them) and rewrites /blog-images/* to the Opinly CDN
// (https://cdn.opinly.ai/qwgvML9pOi6gEoJeyhSXO).
const withOpinly = withOpinlyConfig({
  blogPath: "/blog",
  imagesPath: "/blog-images",
  companyName: "Thrive Creative Studios",
  cdnNamespace: "qwgvML9pOi6gEoJeyhSXO",
  siteUrl: "https://thrivecreativestudios.org",
});

export default process.env.NODE_ENV === "development"
  ? withOpinly(nextConfig)
  : withPWA(withOpinly(nextConfig));