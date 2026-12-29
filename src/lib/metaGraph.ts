// Meta's Graph API for Thrive's own Page and Instagram (102). Server only.
// META_ACCESS_TOKEN is a system user, user or Page token; META_PAGE_ID is only
// needed if the token can manage more than one Page. The token never leaves
// the server, and is never logged or put in an error.

import 'server-only';
import type { Connection } from './socialPosts';

const GRAPH = 'https://graph.facebook.com/v27.0';

/** Meta answered with an error. */
export class MetaError extends Error {
  constructor(message: string, readonly code: number | null, /** It may have worked anyway. */ readonly unsure: boolean) { super(message); }
}
/** No answer at all, so nobody knows whether it worked. */
export class NoAnswer extends Error {}

function explain(code: number | null, message: string): string {
  if (code === 190) return 'Your Meta connection has expired or was removed. Make a new token and save it as META_ACCESS_TOKEN in Vercel.';
  if (code === 10 || (code !== null && code >= 200 && code < 300)) return `Meta says the connection doesn’t have permission for this (${message}).`;
  if (code === 4 || code === 17 || code === 32 || code === 613) return 'Meta is limiting how often we can post right now. Try again in an hour.';
  return message;
}

export async function graph<T>(method: 'GET' | 'POST', path: string, token: string, params: Record<string, string> = {}): Promise<T> {
  const body = new URLSearchParams({ ...params, access_token: token });
  let res: Response;
  let json: { error?: { message?: string; error_user_msg?: string; code?: number; is_transient?: boolean } } | null;
  try {
    res = await fetch(method === 'GET' ? `${GRAPH}/${path}?${body}` : `${GRAPH}/${path}`, {
      method, cache: 'no-store', signal: AbortSignal.timeout(90_000), ...(method === 'POST' ? { body } : {}),
    });
    json = await res.json();
  } catch { throw new NoAnswer('Meta didn’t answer.'); }
  if (res.ok && json && !json.error) return json as T;
  const e = json?.error;
  const code = e?.code ?? null;
  const said = (e?.error_user_msg || e?.message || `Meta refused it (${res.status})`).split(token).join('…').slice(0, 300);
  throw new MetaError(explain(code, said), code, res.status >= 500 || !!e?.is_transient);
}

export type Accounts = { page: { id: string; name: string; token: string }; instagram: { id: string; username: string } | null; expiresAt: string | null };
type PageRow = { id: string; name: string; access_token?: string; instagram_business_account?: { id: string; username?: string } };
const FIELDS = 'id,name,instagram_business_account{id,username}';

let kept: { at: number; accounts: Accounts } | null = null;

/** The Page and Instagram the token reaches. Throws a message Lauren can act on. */
export async function metaAccounts(): Promise<Accounts> {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  if (!token) throw new MetaError('Instagram and Facebook aren’t connected yet.', null, false);
  if (kept && Date.now() - kept.at < 5 * 60_000) return kept.accounts;

  const want = process.env.META_PAGE_ID?.trim();
  let page: PageRow | undefined;
  let failed: unknown = null;
  try {
    const { data } = await graph<{ data: PageRow[] }>('GET', 'me/accounts', token, { fields: `${FIELDS},access_token`, limit: '100' });
    if (want) page = data.find((x) => x.id === want);
    else if (data.length > 1) throw new MetaError(`The token manages ${data.length} Pages. Save the right one’s ID as META_PAGE_ID in Vercel: ${data.map((x) => `${x.name} (${x.id})`).join(', ')}.`, null, false);
    else page = data[0];
  } catch (e) {
    // A Page's own token can't list Pages: it is one.
    if (!(e instanceof MetaError) || e.code === null || e.code === 190) throw e;
    failed = e;
  }
  if (!page && failed) {
    const self = await graph<PageRow>('GET', 'me', token, { fields: FIELDS });
    if (!want || self.id === want) page = { ...self, access_token: token };
  }
  if (!page?.access_token) throw new MetaError('The Meta token doesn’t reach your Facebook Page. Give it access to the Page, then make a new token.', null, false);

  // When it runs out, if Meta will say.
  const about = await graph<{ data?: { expires_at?: number } }>('GET', 'debug_token', token, { input_token: token }).catch(() => null);
  const ends = about?.data?.expires_at;
  const ig = page.instagram_business_account;
  const accounts: Accounts = {
    page: { id: page.id, name: page.name, token: page.access_token },
    instagram: ig ? { id: ig.id, username: ig.username ?? 'Instagram' } : null,
    expiresAt: ends ? new Date(ends * 1000).toISOString() : null,
  };
  kept = { at: Date.now(), accounts };
  return accounts;
}

export async function metaConnection(): Promise<Connection> {
  const configured = !!process.env.META_ACCESS_TOKEN?.trim();
  try {
    const a = await metaAccounts();
    return { configured, problem: null, page: a.page.name, instagram: a.instagram?.username ?? null, expires_at: a.expiresAt };
  } catch (e) {
    const message = e instanceof MetaError || e instanceof NoAnswer ? e.message : 'Couldn’t check the Meta connection.';
    return { configured, problem: configured ? message : null, page: null, instagram: null, expires_at: null };
  }
}

/** For tests. */
export const forgetAccounts = () => { kept = null; };
