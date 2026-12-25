// The words of the innings summary. Our code puts the facts into a sentence that was written before the match, so a sentence can
// only say what is true of every innings: that this is the highest score, and never that it was a good one.

import type { Facts, Highlight } from './highlights.ts';
import { TEAMS } from './cricket.ts';

/**
 * The AI model that wrote SENTENCES. null if they were our own: then the page says "Template".
 * Change both together. A sentence must never be shown as the AI's when it is not.
 */
export const WRITER: string | null = 'openai/gpt-oss-120b';

/**
 * Written on 26 December 2026, before the matches, and approved one by one by a person. No AI runs when an innings ends. The person corrected three
 * of them, and the AI's own words are beside those. Without a sentence for a highlight, or when several players or overs are equal, our plain text is shown.
 */
export const SENTENCES: Record<string, string[]> = {
  'Top score': [
    'Top scorer {batter} made {runs} from {balls}.',
    '{batter} led the batting with {runs} from {balls}.',
    '{batter} topped the scores with {runs} from {balls}.',
    '{batter} contributed {runs} from {balls}, the most of any batter.',
    'With {runs} off {balls}, {batter} recorded the top score.',
    '{batter} recorded {runs} from {balls}, the highest tally.',
  ],
  'Best bowling': ['With {figures} in {overs}, {bowler} led the bowling.'], // With {figures} in {overs} {bowler} led the bowling.
  'Most wickets in an over': ['{wickets} fell in {over}, the most in any over, with {bowler} bowling.'], // {wickets} fell in {over} with {bowler} bowling, most in any over.
  'Maiden overs': ['{bowler} bowled {maidens}.', '{bowler} sent down {maidens}.', '{bowler} bowled {maidens} in the innings.'],
  'Biggest partnership': ['{batters} put on {runs} off {balls}, the top partnership.'],
  'Most runs in an over': ['The most runs in an over came in {over}: {runs}, bowled by {bowler}.'], // {runs} came in {over} bowled by {bowler}, most in any over.
};

const MAX_LENGTH = 80; // with the longest facts: two lines on most phones, three on a narrow one

const WORDS = 'the a an and of in off from by with for on was this innings came all';
/**
 * For each highlight: the facts that a sentence must use, the only words that it may use besides WORDS, and how it must say what it is about,
 * because no heading does. Allowed words, and not forbidden ones: a list of what is not true of every innings never ends.
 */
const KINDS: Record<string, { facts: string[]; words: string; says: RegExp; wrong?: RegExp }> = {
  'Top score': { facts: ['batter', 'runs', 'balls'], words: 'top top-scored top-scorer scorer scored score highest best most runs made hit led leading batter batters batting individual belonged to topped scores contributed any recorded tally',
    says: /top[- ]scor|topped the scores|highest|most runs|most of any batter|leading (scorer|batter)|best score|led the (batting|batters)/ },
  'Best bowling': { facts: ['bowler', 'figures', 'overs'], words: 'best bowling bowler bowlers figures had took returned recorded finished ended led leading attack pick belonged to',
    says: /best|leading|led the|led all|pick of/ },
  // A run out counts here, and it is not the bowler's wicket.
  'Most wickets in an over': { facts: ['wickets', 'over', 'bowler'], words: 'most more than no any other over bowling bowled fell went down brought saw had when while wickets',
    says: /most|any other over|no other over/, wrong: /\{bowler\},? (had|saw|brought|with|and)\b|bowled \{wickets|(?<!bowled )\b(for|from|by|off) \{bowler\}/ },
  'Maiden overs': { facts: ['bowler', 'maidens'], words: 'bowled bowling sent down delivered finished ended had bowler', says: /\{maidens\}/ },
  // Extras count here, so the two batters did not score all of the runs.
  'Biggest partnership': { facts: ['batters', 'runs', 'balls'], words: 'biggest largest highest best top stand partnership put added shared worth between together batting pair',
    says: /(biggest|largest|highest|best|top) (batting )?(stand|partnership)/ },
  // Byes count here, and they are not the bowler's fault.
  'Most runs in an over': { facts: ['runs', 'over', 'bowler'], words: 'most more than no any other over biggest highest-scoring bowling bowled brought saw had when while runs added',
    says: /most|any other over|no other over|(biggest|highest-scoring) over/, wrong: /\{bowler\},? (had|saw|brought|added|with|and)\b|bowled \{runs|(?<!bowled )\b(for|from|by|off) \{bowler\}/ },
};

/** Why a sentence cannot be used, or null. Null means no error that a program can prove: a person still reads every one. */
export function sentenceProblem(title: string, sentence: string): string | null {
  const kind = KINDS[title];
  if (!kind) return 'no such highlight';
  const used = [...sentence.matchAll(/\{(\w*)\}/g)].map((m) => m[1]!);
  if (used.toSorted().join() !== kind.facts.toSorted().join()) return 'facts missing, repeated or not known';
  if (!/^[A-Z{][a-z{},: -]*\.$/.test(sentence) || /\s\s|\s[,:.]|[,:][^ ]|(?<!\}):/.test(sentence)) return 'not one clean sentence';
  const text = sentence.toLowerCase(), allowed = `${WORDS} ${kind.words}`.split(' ');
  const word = text.replace(/\{\w+\}/g, ' ').match(/[a-z-]+/g)?.find((w) => !allowed.includes(w));
  if (word) return `a word that is not allowed: ${word}`;
  // The facts bring their own units and articles: "1 ball", "over 5", "Leo Anand".
  if (/\ban? \{|\bovers? \{over\}|\b(the|this) \{(over|batter|bowler)|\} (runs?|wickets?)\b/.test(text)) return 'does not fit the facts';
  if ((used.includes('balls') && !/\{runs\} (off|from) \{balls\}/.test(text)) || (used.includes('overs') && !/\{figures\} (in|from) \{overs\}/.test(text)) || /\b(off|in|from) \{(runs|wickets)\}/.test(text)) return 'facts in the wrong place';
  if (kind.wrong?.test(text)) return 'not what the facts mean';
  if (!kind.says.test(text)) return 'does not say what it is';
  const player = TEAMS.flatMap((t) => [...t.players]).reduce((a, b) => (b.length > a.length ? b : a));
  const longest = { batter: player, bowler: player, batters: `${player} and ${player}`, runs: '199 runs', balls: '120 balls', figures: '10/99', overs: '3.5 overs', over: 'over 20', wickets: '10 wickets', maidens: '4 maidens' };
  if (fill(sentence, longest).length > MAX_LENGTH) return 'too long';
  return null;
}

function fill(sentence: string, facts: Facts) {
  const text = sentence.replace(/\{(\w+)\}/g, (_, name) => facts[name]!);
  return text[0]!.toUpperCase() + text.slice(1);
}

/**
 * One sentence for each highlight of an innings. The match and the innings choose which, so everybody reads the same words, also after a refresh,
 * and the next innings has others. `ai` only when the AI wrote every one of them.
 */
export function inWords(list: Highlight[], match: number, innings: 1 | 2, sentences = SENTENCES, writer = WRITER): { highlights: string[]; ai: boolean } {
  const chosen = list.map(({ title, facts }) => {
    const written = sentences[title] ?? [];
    return facts && written.length ? fill(written[(match * 2 + innings) % written.length]!, facts) : null;
  });
  return { highlights: chosen.map((s, i) => s ?? `${list[i]!.title}: ${list[i]!.text}.`), ai: writer !== null && chosen.every((s) => s !== null) };
}
