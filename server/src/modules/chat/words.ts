// Words that are never fine here, refused at once and without using up an AI check. Anything that depends on
// how it is meant is left to the AI.
const WORDS = [
  'fuck', 'motherfuck', 'cunt', 'asshole', 'whore', 'slut', 'nigger', 'nigga', 'faggot', 'retard',
  'madarchod', 'behenchod', 'bhenchod', 'chutiya', 'bhosdi', 'gandu', 'thevidiya', 'thevdiya', 'naaye',
];
// Each letter may be repeated, and any ending is allowed. The start of a word must match, so "Scunthorpe" is fine.
const pattern = new RegExp(`\\b(?:${WORDS.map((w) => [...w].map((c) => `${c}+`).join('')).join('|')})`);
const LOOKALIKE: Record<string, string> = { '@': 'a', '4': 'a', '3': 'e', '1': 'i', '!': 'i', '0': 'o', $: 's', '5': 's' };

export const hasBlockedWord = (text: string) =>
  pattern.test(text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[@431!0$5]/g, (c) => LOOKALIKE[c]!));
