// app/layout.tsx
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Bungee, Bai_Jamjuree, Poppins } from "next/font/google";
import { SiteTracker } from "./components/SiteTracker";
import { OpinlyPixel } from "./components/OpinlyPixel";
import { GoogleTags } from "./components/GoogleTags";
import { VercelAnalytics } from "./components/VercelAnalytics";
import { CookieConsent } from "./components/CookieConsent";
import "./globals.css";
import { BUSINESS_ID, DEFAULT_OG_IMAGE, SITE_NAME, SITE_URL, jsonLd } from "@/lib/seo";
import { DFW_AREAS, SERVICE_SEO } from "@/lib/serviceSeo";

// The site's type since the Nov 2026 redesign (src/app/_site): Poppins Bold for
// headings, Medium for text. Bungee and Bai Jamjuree stay for admin and the
// pages not redesigned yet.
const poppins = Poppins({
  weight: ["400", "500", "600", "700", "800"],
  subsets: ["latin"],
  variable: "--rd-sans",
  display: "swap",
});

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

const bungee = Bungee({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-bungee",
  display: "swap",
});

const baiJamjuree = Bai_Jamjuree({
  weight: ["400", "600", "700"],
  subsets: ["latin"],
  variable: "--font-bai",
  display: "swap",
});

// Update these to your exact brand colors
const BRAND = {
  theme: "#E50586", // deep near-black (tab/mobile chrome)
  bg: "#3943B7",
};

export const metadata: Metadata = {
  title: {
    default: `Affordable Web Design, Development & Branding in Dallas, TX | ${SITE_NAME}`,
    template: `%s | ${SITE_NAME}`,
  },
  description:
    "Affordable web development, branding and social media for small businesses in Dallas–Fort Worth and across the US, from Thrive Creative Studios, a Black-owned Dallas design studio.",
  applicationName: SITE_NAME,
  metadataBase: new URL(SITE_URL),
  keywords: [
    "Thrive Creative Studios",
    "Dallas branding agency",
    "Dallas creative studio",
    "brand design Dallas TX",
    "web design Dallas TX",
    "UX design studio Texas",
    "social media management Dallas TX",
    "photography Dallas TX",
    "remote branding agency",
    "remote creative studio",
    "Black-owned creative agency",
    "small business branding",
  ],
  authors: [{ name: "Lauren Burrell" }],
  creator: "Lauren Burrell",
  publisher: SITE_NAME,
  category: "design",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  icons: {
    icon: [
      { url: "/new-thrive/logomark.svg", type: "image/svg+xml" },
      { url: "/icon.png", sizes: "32x32", type: "image/png" },
      { url: "/icon.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: ["/new-thrive/logomark.svg"],
  },
  openGraph: {
    title: SITE_NAME,
    description:
      "Branding, web design & development, and social media management with graphics creation for growing brands.",
    url: SITE_URL,
    siteName: SITE_NAME,
    locale: "en_US",
    type: "website",
    images: [
      {
        url: DEFAULT_OG_IMAGE,
        width: 1200,
        height: 630,
        alt: `${SITE_NAME} design showcase`,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_NAME,
    description:
      "Branding, web design & development, social media management, and graphics creation.",
    images: [DEFAULT_OG_IMAGE],
  },
};

export const viewport: Viewport = {
  themeColor: BRAND.theme,
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const websiteJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: SITE_URL,
    inLanguage: "en-US",
  };

  // The business itself. Service pages point back here by @id, so Google
  // reads one Dallas studio offering five services, not five strangers.
  const organizationJsonLd = {
    "@context": "https://schema.org",
    "@type": "ProfessionalService",
    "@id": BUSINESS_ID,
    name: SITE_NAME,
    url: SITE_URL,
    logo: `${SITE_URL}/new-thrive/logomark.svg`,
    image: `${SITE_URL}${DEFAULT_OG_IMAGE}`,
    description:
      "Dallas creative studio for brand identity, web design & development (including app and website prototypes), social media management and brand photography — serving Dallas–Fort Worth in person and clients across the US remotely.",
    email: "hello@thrivecreativestudios.org",
    telephone: "+1-806-414-5241",
    founder: { "@type": "Person", name: "Lauren Burrell" },
    address: {
      "@type": "PostalAddress",
      addressLocality: "Dallas",
      addressRegion: "TX",
      addressCountry: "US",
    },
    areaServed: [
      ...DFW_AREAS.map((name) => ({ "@type": "City", name, containedInPlace: { "@type": "State", name: "Texas" } })),
      { "@type": "City", name: "Amarillo", containedInPlace: { "@type": "State", name: "Texas" } },
      { "@type": "Country", name: "United States" },
    ],
    knowsAbout: ["Brand identity design", "Logo design", "Web design", "Web development", "Custom website development", "UX design", "Social media management", "Brand photography"],
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Creative services",
      itemListElement: Object.values(SERVICE_SEO).map((service) => ({
        "@type": "Offer",
        itemOffered: { "@id": `${SITE_URL}${service.path}#service`, "@type": "Service", name: service.name },
      })),
    },
    sameAs: [
      "https://www.instagram.com/thrivecreativestudio_/",
      "https://www.linkedin.com/company/thrive-creative-studios/",
    ],
  };

  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${bungee.variable} ${baiJamjuree.variable} ${poppins.variable}`}>
      <body className="antialiased bg-[var(--bg)] text-[var(--fg)]">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(websiteJsonLd) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLd(organizationJsonLd) }}
        />
        {children}
        <VercelAnalytics />
        <SiteTracker />
        <OpinlyPixel />
        <GoogleTags />
        <CookieConsent />
      </body>
    </html>
  );
}
