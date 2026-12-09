// Portfolio projects that weren't made for a client. They say "Concept"
// wherever they're named, so nobody takes them for client work.

const CONCEPTS = new Set(['brewhaus', 'curl-and-co', 'squeeze-shop', 'soulcheck', 'tckt']);

export const isConcept = (slug: string) => CONCEPTS.has(slug);

/** "BrewHaus · Concept"; a client project's title is left alone. */
export const workTitle = (slug: string, title: string) => (isConcept(slug) ? `${title} · Concept` : title);

export function conceptNote(slug: string): string {
  const note = 'This is a concept project. We made it to show what we can do, not for a client.';
  return slug === 'tckt' ? `${note} It isn’t connected to or endorsed by the theaters and ticket companies shown.` : note;
}
