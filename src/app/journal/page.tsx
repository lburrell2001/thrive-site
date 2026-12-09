import type { Metadata } from 'next';
import Shell from '../_site/Shell';
import CtaBand from '../_site/CtaBand';
import { buildPageMetadata } from '@/lib/seo';
import { formatPostDate, publishedPosts } from '@/lib/journalRepo';
import { storageThumb } from '@/lib/storage';
import s from './journal.module.css';

// Cached, and refreshed on demand whenever an article is published or edited.
export const revalidate = 3600;

export const metadata: Metadata = buildPageMetadata({
  title: 'Journal — Branding, Web Design & Development, and Marketing Advice',
  description:
    'Straight answers on branding, websites, social media and photography for small businesses, from Thrive Creative Studios in Dallas.',
  path: '/journal',
});

export default async function JournalIndex() {
  const posts = await publishedPosts();

  return (
    <Shell>
      <div className={s.page}>
        <h1 className={s.pageTitle}>Notes from<br />the Studio</h1>
        <p className={s.lede}>
          Straight answers on branding, websites, social media and photography — the questions clients ask us most.
        </p>

        {posts.length === 0 ? (
          <p className={s.empty}>The first articles are on their way.</p>
        ) : (
          <div className={s.grid}>
            {posts.map((post) => (
              <a key={post.id} href={`/journal/${post.slug}`} className={s.card}>
                <div className={s.cardImage}>
                  {post.cover_path && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={storageThumb(post.cover_path, 1000)} alt={post.cover_alt ?? ''} loading="lazy" />
                  )}
                </div>
                <div className={s.cardBody}>
                  <h2 className={s.cardTitle}>{post.title}</h2>
                  <p className={s.cardMeta}>{formatPostDate(post.published_at)} · {post.reading_minutes} min read</p>
                  {post.excerpt && <p className={s.cardExcerpt}>{post.excerpt}</p>}
                </div>
              </a>
            ))}
          </div>
        )}
      </div>
      <CtaBand />
    </Shell>
  );
}
