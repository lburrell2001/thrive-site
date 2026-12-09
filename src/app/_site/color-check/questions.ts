// The Brand Color Check: six questions, two points each, and what the total says.

export const ANSWERS = ['Not yet', 'Kind of', 'Yes'] as const; // worth 0, 1, 2

export const QUESTIONS = [
  { name: 'Your look', ask: 'Does your brand look like you made it, and not like everyone else in your field?', tip: 'List three things people always say about you. If your brand doesn’t show them, start there.' },
  { name: 'Your colors', ask: 'Do you use the same colors everywhere people find you?', tip: 'Pick two or three colors and use them on everything: your site, your posts, your signs.' },
  { name: 'Your story', ask: 'Could someone new tell why you started?', tip: 'Put the reason you started near the top of your website and in a pinned post.' },
  { name: 'Your voice', ask: 'Do your website and captions sound like you talking?', tip: 'Read your homepage out loud. Rewrite anything you’d never say to a customer.' },
  { name: 'Your posts', ask: 'Would your customers know a post was yours without seeing your name?', tip: 'Choose one font, one color and one photo style, and keep them for your next nine posts.' },
  { name: 'Your website', ask: 'Are you proud to send people your link?', tip: 'Find the page you’d apologize for. Fix that one first.' },
];

export const MAX_SCORE = QUESTIONS.length * 2;

export function resultFor(score: number): { title: string; text: string } {
  if (score >= 10) return { title: 'You’re in full color.', text: 'Your brand looks and sounds like you. Keep it that way as you grow.' };
  if (score >= 5) return { title: 'Your color is fading.', text: 'Some of you is coming through, but people aren’t getting the whole picture.' };
  return { title: 'Your color is hiding.', text: 'What makes you different isn’t showing yet. The good news is you don’t have to invent it. You just have to let people see it.' };
}
