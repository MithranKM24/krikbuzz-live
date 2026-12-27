import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { OVERS, TEAMS } from '../../../../shared/cricket.ts';

// Works out what a question can mean, without AI and without looking at the match. Every word must be one we know, every
// number, player and team must end up in the reading, and anything left over means a refusal. So a condition nobody
// understood ("against Australia", "in the powerplay") can never be dropped in silence. DESIGN.md lists what is supported.

const innings = z.union([z.literal(1), z.literal(2), z.literal('now')]).optional();
/** 'last' and 'this' are one over, 'last 3' the newest three with the one being bowled, '5' over 5, '5-10' a range. */
const overs = z.string().regex(/^(last|this|last \d{1,2}|\d{1,2}(-\d{1,2})?)$/);
const player = z.enum(TEAMS.flatMap((t) => [...t.players]));
export const WHAT = ['runs', 'fours', 'sixes', 'boundaries', 'dots', 'wickets', 'extras', 'wides', 'noballs', 'byes', 'legbyes'] as const;

/** The question types. The AI may only answer with one of these, and only with one that `understand` offered it. */
export const reading = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('score'), innings, after: z.number().int().optional() }),
  z.strictObject({ type: z.literal('at_crease'), innings }),
  z.strictObject({ type: z.literal('over'), innings, overs }),
  z.strictObject({ type: z.literal('ball'), innings, ball: z.string().regex(/^(last|\d{1,2}\.[0-6])$/) }),
  z.strictObject({ type: z.literal('wickets'), innings, which: z.enum(['last', 'all']) }),
  z.strictObject({ type: z.literal('top'), innings, overs: overs.optional(), limit: z.number().int().optional(), what: z.enum(['runs', 'fours', 'sixes', 'boundaries', 'wickets', 'figures']) }),
  z.strictObject({ type: z.literal('player'), players: z.array(player).min(1).max(2) }),
  z.strictObject({ type: z.literal('count'), innings, overs: overs.optional(), what: z.enum(WHAT), batter: player.optional(), bowler: player.optional() }),
  z.strictObject({ type: z.literal('partnership'), innings, which: z.enum(['current', 'best']) }),
  z.strictObject({ type: z.literal('summary'), innings }),
  z.strictObject({ type: z.literal('innings') }),
  z.strictObject({ type: z.literal('teams') }),
  z.strictObject({ type: z.literal('squads'), team: z.union([z.literal(1), z.literal(2)]).optional() }),
  z.strictObject({ type: z.literal('cannot_answer') }),
]);
export type Reading = z.infer<typeof reading>;
export type Real = Exclude<Reading, { type: 'cannot_answer' }>;
type What = (typeof WHAT)[number];

const REFUSALS = {
  elsewhere: "I can't answer that. I only know the match being played here, Coastal Kings v Highland Hawks, and nothing about other matches, teams, tournaments or years.",
  fielders: "I can't answer that. Fielders are not recorded in this match's data, only how a batter was out and who was bowling.",
  unrecorded: "I can't answer that. The data holds the result of each ball, not things like speed, shots, weather, the pitch or the people around the match.",
  price: "I can't answer that. This match's data has no prices or tickets.",
  channel: "I can't answer that. This match's data does not say which TV channel or app shows the match.",
  rules: "I can't answer that. I report on this match, and don't explain cricket or its rules.",
  why: "I can't answer that. The data records what happened, not why.",
  place: "I can't answer that. I report the score and what happened on each ball, not where or at what time the match is played.",
  award: "I can't answer that. This match's data has no awards. You can ask who has the most runs or the best bowling.",
  future: "I can't answer that. I only report what has happened and don't make predictions.",
  opinion: "I can't answer that. I give figures, not opinions. You can ask for a player's figures.",
  alone: 'I answer each question on its own, so please use the name of the player or team.',
  one: 'Please ask one thing at a time.',
  english: 'I can only read questions in English for now.',
  number: "I can't answer that. There is a number in your question that I can't use here.",
  player: "I can't answer that. I'm not sure which player you mean. Please use a full name, as it is written in the match.",
  clash: "I can't answer that. The player, team, innings or over in your question don't fit together in this match.",
  unclear: "I can't answer that. There is something in your question that I don't know or can't match to this match's data.",
} as const;
const HELP = ' You can ask: What is the score? Who is the top scorer? How many sixes has Kabir Stone hit? What happened in over 5?';

/** `readings` holds more than one when the words fit several meanings. `refusal` is also used to ask back what was meant. */
export type Understood = { refusal: string } | { readings: Real[] };
const refuse = (why: keyof typeof REFUSALS) => ({ refusal: REFUSALS[why] + (['elsewhere', 'price', 'channel', 'rules', 'english', 'unclear', 'number'].includes(why) ? HELP : '') });

export const cannotAnswer = refuse('unclear').refusal;

/** The same question typed again. Punctuation stays, because "over 1.2" is not "over 12". */
export const sameQuestion = (q: string) => q.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
/** Only Latin letters can be English. */
export const language = (q: string) => (/[^\P{L}\p{Script=Latin}]/u.test(q) ? 'other' : 'en');

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
const N = `(\\d+|${UNITS.slice(1).toReversed().join('|')})`;
const TH = `(\\d+(?:st|nd|rd|th)|${ORDINALS.slice(1).toReversed().join('|')})`;
const value = (w: string) => (/^\d/.test(w) ? parseInt(w) : Math.max(UNITS.indexOf(w), ORDINALS.indexOf(w)));

const PLAYERS = TEAMS.flatMap((t, team) => t.players.map((name, at) => ({ name, team, bowls: at >= 6, parts: name.toLowerCase().split(' ') as [string, string] })));
/** 0 for the same word, 1 for one letter added, lost or changed, 2 for more. */
function apart(a: string, b: string) {
  if (a === b) return 0;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return [[1, 1], [1, 0], [0, 1]].some(([x, y]) => a.slice(i + x!) === b.slice(i + y!)) ? 1 : 2;
}
const swapped = (a: string, b: string) => a.length === b.length && [...a].some((_, i) => a.slice(0, i) + a.slice(i, i + 2).split('').reverse().join('') + a.slice(i + 2) === b);
const consonants = (w: string) => w.replace(/[aeiouy]/g, '');
/** A likely spelling mistake: one letter wrong, two letters swapped, or only the vowels differ, as in "vail" for "vale". */
const similar = (a: string, b: string) => apart(a, b) === 1 || swapped(a, b) || (a.length > 3 && Math.abs(a.length - b.length) < 2 && consonants(a) === consonants(b));
const NAMES = new Set(PLAYERS.flatMap((p) => p.parts as string[]));
const JOINS = ['and', 'or', 'also', 'then'];
/** Strong enough to correct without asking, and only used next to a name that is exactly right. In a name of three letters one
 *  letter is too much, so "Dave Marlow" is asked back. */
const meant = (w: string, name: string) => name.length > 3 && w[0] === name[0] && !WORDS.has(w) && !NAMES.has(w) && !JOINS.includes(w) && similar(w, name);

// What each word allows the question to be about. The words of the first two lists say nothing by themselves.
const FIGURES = ['score', 'at_crease', 'over', 'ball', 'wickets', 'top', 'player', 'count', 'partnership', 'summary'] as const;
const ALL = [...FIGURES, 'teams', 'squads'] as const;
const WORDS = new Map<string, readonly Real['type'][]>();
const allow = (types: readonly Real['type'][], words: string) => { for (const w of words.split(' ')) WORDS.set(w, types); };
allow(ALL, 'a an the is are was were of in for from now currently current what whats who whos which all this match game team teams side sides player players there');
allow(FIGURES, 'has have had been be being do does did done on at by with so far live how many much number total any me about going doing performing performed well still yet already just it innings happening everyone');
allow(['teams', 'squads'], 'name names list');
allow(['squads'], 'squad squads lineup');
allow(['teams', 'squads', 'player'], 'playing plays');
allow(['score', 'count', 'top', 'player', 'partnership'], 'score scored scoring scores make made');
allow(['top'], 'scorer scorers taker takers');
allow(['top', 'partnership'], 'top most highest best biggest largest');
allow(['top', 'score'], 'leading');
allow(['at_crease', 'top', 'player', 'count'], 'batter batters batsman batsmen bat bats batting');
allow(['at_crease', 'top', 'player', 'count', 'over', 'score'], 'bowler bowlers bowl bowls bowling bowled');
allow(['score'], 'need needs needed require required target chase chasing win winning won winner lose losing lost ahead tied result left remaining status rate more over');
allow(['score', 'player'], 'overs');
allow(['score', 'player'], 'ball balls');
allow(['at_crease', 'player'], 'notout');
allow(['wickets', 'count', 'top', 'player', 'score'], 'wicket wickets');
allow(['wickets', 'count', 'player'], 'out dismissed dismissal dismissals fell fallen fall get got');
allow(['wickets', 'count', 'score'], 'lost');
allow(['wickets', 'player'], 'when');
allow(['at_crease'], 'crease facing strike striker middle');
allow(['partnership'], 'partnership partnerships stand together pair');
allow(['player'], 'strikerate economy compare comparison');
allow(['player', 'top'], 'figures');
allow(['player', 'summary'], 'stats statistics');
allow(['count', 'top', 'player', 'over'], 'faced played hit hits smashed conceded concede gave given leaked');
allow(['count', 'top', 'player', 'over', 'wickets'], 'taken took take takes');
allow(['count', 'player'], 'against off');
allow(['summary', 'over', 'ball'], 'happened summary summarise summarize recap overview');
allow(['count', 'top', 'score', 'player', 'over', 'partnership', 'summary'], 'run runs');
allow(['count', 'top'], 'four fours six sixes boundary boundaries');
allow(['count'], 'dots extra extras wides noballs byes legbyes');

const METRICS: Record<string, What> = {
  run: 'runs', runs: 'runs', four: 'fours', fours: 'fours', six: 'sixes', sixes: 'sixes', boundary: 'boundaries', boundaries: 'boundaries', dots: 'dots',
  wicket: 'wickets', wickets: 'wickets', extra: 'extras', extras: 'extras', wides: 'wides', noballs: 'noballs', byes: 'byes', legbyes: 'legbyes',
};

const AN_OVER = `(?= (?:the )?(?:(?:last|latest|previous|past|this|current|first) )?(?:(?:${N}|${TH}) )?overs?(?![\\p{L}]))`;
const AT_THE_END = '(?=(?: now| currently| in (?:the|this) (?:match|game))*[ |]*$)';
/** Other ways to say what the rest of this file already reads. Whole phrases only, because a single word could hide a condition. */
const SAME: [string, string][] = [
  ['(needs?|needed|required?) to (?:win|chase)', '$1'],
  ['runs to (?:win|chase)', 'runs needed'],
  [`(?:(?:came|come) )?(?:off|from)${AN_OVER}|(?:came|come) in${AN_OVER}`, 'in'],
  ['off(?= (?:the )?(?:last|latest|previous) (?:ball|delivery))', 'in'],
  [`(?:at|by) the end of${AN_OVER}`, 'after'],
  ['(wickets?)( have| has| are| is)?(?: gone)? down', '$1$2 fallen'],
  ['how many (?:batters|batsmen|players) (?:are|were|have been|got|have got) (?:out|dismissed)(?= (?:now|so|yet|already|currently|in|for|\\|) | $)', 'how many wickets fallen'],
  ['list(?: of)?(?: all)?(?: the)? wickets', 'dismissals'],
  ['(?:out|dismissed) last(?=[ |]*$)', 'last wicket'],
  ['(?:quick|brief|short|full) (summary|recap|overview|score|update)', '$1'],
  ['how long (is|was)(?= (?:the |this )?(?:current |biggest |highest |best |largest )?(?:partnership|stand)(?![\\p{L}]))', 'what $1'],
  ['economy rates?', 'economy'],
  ['score updates?', 'score'],
  ['^[ |]*(?:any |an |the )?(?:match |game )?updates?(?: me)?(?: on (?:the )?(?:match|game))?(?=[ |]*$)', 'how is the match going'],
  ['how (?:is it looking|are things(?: looking| going)?)', 'how is it going'],
  ['whos?(?: is| has been)? playing (?:the )?(well|best)', 'who is doing $1'],
  ['star player', 'best player'],
  [`(whos?|which (?:team|side))(?: is)? on top${AT_THE_END}`, '$1 is ahead'],
];
/** What a team is called: its place, its name, and what stands for the team alone. */
const TEAM_WORDS = [['coastal', 'kings?|kingz', 'coastals?|kings?|kingz|ck'], ['highland', 'hawks?|hawkes', 'highlands?|hawks?|hawkes|hh']] as const;

const REASONS: [RegExp, keyof typeof REFUSALS][] = [
  [/^(?!.*\b(runs?|overs?|wickets?|bowl\w*)\b).*\b(prices?|priced|pricing|costs?|fees?|tickets?|pay|paying|payment|buy|book|booking|rupees?|rs|inr|dollars?)\b/, 'price'],
  [/\b(tv|television|channels?|stream\w*|broadcast\w*|telecast\w*|hotstar|youtube|radio|watch)\b|\bwhere\b.*\bon\b/, 'channel'],
  [/\b(why|reasons?|because|how come)\b/, 'why'],
  [/\b(will|would|wont|predict\w*|predictions?|chances?|probability|probably|likely|going to|gonna|odds|bet|should|can|could|might|next|tomorrow|projected|projections?)\b/, 'future'],
  [/\b(better|worse|good|bad|great|greatest|favou?rite|think|opinions?|deserves?|goat|legend)\b/, 'opinion'],
  [/\b(caught|catch|catches|catcher|fielders?|fielding|fielded|wicket ?keepers?|keepers?|stumped|stumping|threw|dropped)\b/, 'fielders'],
  [/\b(speed|fast|faster|fastest|pace|spin|spinners?|swing|length|yorkers?|shots?|pitch|weather|rain|toss|venue|stadium|captains?|umpires?|coach|reviews?|crowd|injur\w*|age|old)\b/, 'unrecorded'],
  [/\b(1[89]|20)\d\d\b|\b(world ?cup|ipl|psl|bbl|wpl|ashes|t20i?s?|odis?|tests?|tournaments?|leagues?|cups?|trophy|series|seasons?|career|history|ever|all time|records?|yesterday|today|year|years|month|week|(last|previous|other|another|earlier|past) (match|game|matches|games|time))\b/, 'elsewhere'],
  [/\b(india|indian?s?|australia|england|pakistan|bangladesh|sri lanka|afghanistan|new zealand|south africa|west indies|ireland|zimbabwe|nepal|scotland|netherlands|chennai|mumbai|bangalore|bengaluru|kolkata|delhi|punjab|rajasthan|hyderabad|gujarat|lucknow|csk|rcb|kkr|srh)\b/, 'elsewhere'],
  [/^(?!.*\bhow much\b).*\b(whats?|is|are|was|does|in) an? /, 'rules'], // "a six" is any six, and this match has "the last six" or "a six by Vale"
  [/\b(he|she|him|her|his|they|them|their|that|those|these)\b/, 'alone'],
  [/\bwhere\b|\b(what|start|starting|finish) time\b|\bwhen (did|does|is|was) (the |this )?(match|game|play|it) (start|begin|end|finish)\w*\b/, 'place'],
  [/(?<!\b(best|top|star) )\b(man|player) of the (match|game)\b|\bawards?\b/, 'award'],
];
const ASKS = /^\W*(?:and |also |then )?(?:what|who|how|which|when|where|why|is|are|was|were|did|has|have)(?:'?s)?\b/;

export function understand(question: string): Understood {
  if (language(question) !== 'en') return refuse('english');
  // Several questions in one get an answer only if one answer covers them all. Otherwise one would be left out in silence.
  const several = sameQuestion(question).split(/[?!;]\s*|[.,]\s+/).filter((q) => ASKS.test(q));
  if (several.length > 1) {
    const read = several.map(understand);
    if (read.every((u) => isDeepStrictEqual(u, read[0]))) return read[0]!;
    const players = read.map((u) => ('readings' in u && u.readings.length === 1 && u.readings[0]!.type === 'player' ? u.readings[0]!.players : []));
    return players.length === 2 && players.every((p) => p.length === 1) ? { readings: [{ type: 'player', players: players.flat() }] } : refuse('one');
  }
  let text = ` ${sameQuestion(question)} `
    .replace(/[@_]/g, ' @symbol ') // these mark what was found below, so nobody may type them
    .replace(/[’‘`]/g, "'").replace(/'s\b/g, '').replace(/s' /g, 's ').replace(/'/g, '')
    .replace(/(\d+)\.(\d+)/g, ' @ball$1_$2 ').replace(/(\d)\s*[-–]\s*(\d)/g, '$1 to $2').replace(/&/g, ' and ')
    .replace(/[,;:/()"“”]/g, ' | ').replace(/[?!.…\-–—]|\p{Extended_Pictographic}/gu, ' ').replace(/[^\p{L}\p{M}\p{N}\s@|_]/gu, ' @symbol ').replace(/\s+/g, ' ');
  /** Takes a phrase out, so that only what is not understood is left at the end. `use` may put words back. */
  const take = (rx: string, use: (...found: string[]) => string | void = () => {}) => {
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_@])(?:${rx})(?![\\p{L}\\p{N}_])`, 'gu'), (_, ...found) => ` ${use(...found) ?? '|'} `).replace(/\s+/g, ' ');
  };
  take('(?:can|could|would|will) (?:you|i|we) (?:please )?(?:tell|show|give|say|know|get|see|have)(?: me| us)?|(?:please )?(?:tell|show|give) (?:me|us)|let me know|do you know|i want to know|please|thanks|thank you|hi|hello|hey');
  for (const [rx, why] of REASONS) if (rx.test(text)) return refuse(why);

  // Only as the whole question, so that no other question with "innings" in it is read differently.
  if (/^ (?:(?:which|what) innings is (?:it|this)|how many innings are there)(?: right now| now| in (?:the|this) match)? $/.test(text)) return { readings: [{ type: 'innings' }] };
  take('right now', () => 'now');
  for (const [rx, same] of SAME) take(rx, (...found) => same.replace(/\$(\d)/g, (_, i) => found[i - 1] ?? ''));
  take('(?:playing|starting) (?:11|xi|eleven)|line up|lineups', () => 'lineup');
  take('(?:the )?(?:two|2) (teams|sides)', (w) => w);
  // "Who is still in" is about the crease, and "who is still in the squad" is not.
  take('(whos?|which (?:players|batters|batsmen))(?: is| are)? (?:still )?in(?=(?: now| currently| for (?:the )?(?:coastal |highland )?(?:kings|hawks))*[ |]*$)', () => 'who notout');

  // Players. A first name with another player's surname is nobody. "Max" alone is an ordinary word.
  for (const [i, p] of PLAYERS.entries()) take(p.parts.join(' '), () => `@p${i}_`);
  // One name is right and the other nearly, as in "Arjun Vail". The right one says who it is, because no two players share a name.
  for (const [i, { parts: [a, b] }] of PLAYERS.entries()) {
    take(`${a} (\\p{L}+)|(\\p{L}+) ${b}`, (after, before) => ((after ? meant(after, b) : meant(before!, a)) ? `@p${i}_` : after ? `${a} ${after}` : `${before} ${b}`));
  }
  for (const [i, p] of PLAYERS.entries()) take(p.parts[0] === 'max' ? p.parts[1] : p.parts.join('|'), () => `@p${i}_`);
  if (/@p\d+_ @p\d+_/.test(text)) return refuse('player');
  take('([a-z]) @p(\\d+)_', (letter, i) => `${letter === PLAYERS[Number(i)]!.parts[0][0] ? '' : `${letter} `}@p${i}_`); // "E. Sharda"
  take('(balls|dots) (did|does|has) (@p\\d+_) face', (what, did, p) => `${what} ${did} ${p} faced`);
  take('(@p\\d+_) (?:and|or|v|vs|versus|with) (@p\\d+_)', (a, b) => `${a} | ${b}`);
  take('between(?= @p)');
  take('(?:against|off|from) (@p\\d+_)', (p) => `against ${p.replace('@p', '@o')}`);

  // Teams. "Against the Kings" means the other side's figures.
  for (const [i, [place, name, alone]] of TEAM_WORDS.entries()) {
    take(`(\\p{L}+) (?:${name})`, (w) => `${w === place || meant(w!, place) ? '' : `${w} `}@t${i}_`);
    take(alone, () => `@t${i}_`);
  }
  let both = false;
  take('@t\\d_ (?:v|vs|versus|and) (?:the )?@t\\d_|(?:both|each)(?: the)? (?:teams?|sides?|innings)|both', () => { both = true; });
  take('(?:against|v|vs|versus|off) (?:the )?@t(\\d)_', (t) => `@t${1 - Number(t)}_`);
  let role: 'bat' | 'bowl' | undefined;
  take('(batting|bowling) (?:team|side)', (r) => { role = r === 'batting' ? 'bat' : 'bowl'; });

  // Numbers, with what they count.
  let when: 1 | 2 | 'now' | undefined;
  let over: string | undefined;
  let ball: string | undefined;
  let after: number | undefined;
  let limit: number | undefined;
  let last = false;
  let clash = false;
  const one = <T>(old: T | undefined, fresh: T) => { if (old !== undefined && old !== fresh) clash = true; return fresh; };
  const count = (w: string, max: number) => { const n = value(w); if (n < 1 || n > max) clash = true; return n; };
  take(`(?:(first|1st|second|2nd) innings|innings (1|2|one|two))`, (a, b) => { when = one(when, value((a ?? b)!) as 1 | 2); });
  take('(?:this|current|the current) innings', () => { when = one(when, 'now'); });
  take('(?:(?:on|at) )?(?:the )?(?:ball |delivery )?@ball(\\d+)_(\\d+)', (o, b) => { count(String(Number(o) + 1), OVERS); if (Number(b) > 6) clash = true; ball = one(ball, `${Number(o)}.${b}`); });
  take('(?:the )?(?:last|latest|previous) (?:ball|delivery)', () => { ball = one(ball, 'last'); });
  take(`(?:between |from )?overs? ${N} (?:to|and|until) (?:overs? )?${N}`, (a, b) => { const [x, y] = [count(a!, OVERS), count(b!, OVERS)]; if (x >= y) clash = true; over = one(over, `${x}-${y}`); });
  take(`(?:last|past|previous|latest) ${N} overs?`, (n) => { const c = count(n!, OVERS); over = one(over, c === 1 ? 'last' : `last ${c}`); });
  take(`first ${N} overs?`, (n) => { const c = count(n!, OVERS); over = one(over, c === 1 ? '1' : `1-${c}`); });
  take(`after (?:over ${N}|${N} overs?|the ${TH} over)`, (a, b, c) => { after = one(after, count((a ?? b ?? c)!, OVERS)); });
  take(`overs? (?:number )?${N}|${TH} over`, (a, b) => { over = one(over, String(count((a ?? b)!, OVERS))); });
  take('(?:last|latest|previous) over', () => { over = one(over, 'last'); });
  take('(?:this|current) over', () => { over = one(over, 'this'); });
  take(`top ${N}`, (n) => { limit = one(limit, count(n!, 5)); return 'top'; });
  take('(?:last|latest|most recent) (wicket|dismissal|man out|batter out|batsman out|player out)', () => { last = true; return 'wicket'; });
  // Two words that mean one thing.
  for (const [rx, w] of Object.entries({ 'strike rates?': 'strikerate', 'dot balls?|dots?': 'dots', 'no balls?|noballs?': 'noballs', 'leg byes?|legbyes?': 'legbyes', byes: 'byes', bye: 'byes', 'wides?|wide balls?': 'wides', 'non striker': 'striker', 'not out': 'notout' })) take(rx, () => w);

  const words = text.split(' ').filter((w) => w && w !== '|' && !/^@[pot]\d+_$/.test(w));
  const unknown = words.filter((w) => !WORDS.has(w));
  if (unknown.length) {
    const near = PLAYERS.filter((p) => unknown.some((w) => !JOINS.includes(w) && (p.parts.some((part) => (w.length > 4 && similar(w, part)) || (w === 'max' && part === w))
      || (p.parts.some((part) => similar(w, part)) && [`${w} @p${PLAYERS.indexOf(p)}_`, `@p${PLAYERS.indexOf(p)}_ ${w} `].some((pair) => text.includes(` ${pair}`))))));
    if (near.length) return { refusal: `I can't answer that, because I don't know that name. Did you mean ${near.map((p) => p.name).join(' or ')}?` };
    if (unknown.some((w) => /\d/.test(w) || UNITS.includes(w) || ORDINALS.includes(w))) return refuse('number');
    return refuse(unknown.some((w) => JOINS.includes(w)) ? 'one' : 'unclear');
  }
  if (clash) return refuse('clash');
  // These count people or overs, or say when. We count only balls, runs and wickets.
  if (/ (many|number of|number) (the )?(bowlers?|batters?|batsm[ae]n|players?|teams?|sides?) /.test(text)) return refuse('unclear');

  const ids = (mark: string) => [...new Set([...text.matchAll(new RegExp(`@${mark}(\\d+)_`, 'g'))].map((m) => Number(m[1])))];
  const [named, opponents, teams] = [ids('p').map((i) => PLAYERS[i]!), ids('o').map((i) => PLAYERS[i]!), ids('t')];
  if (teams.length === 2) both = true;
  if (both && (teams.length === 1 || when)) return refuse('clash');
  const team = both ? undefined : teams[0];
  const has = (list: string) => list.split(' ').some((w) => words.includes(w));
  if (has('when') && !has('out dismissed dismissal fell fall fallen wicket get got')) return refuse('unclear');
  const metrics = [...new Set(words.flatMap((w) => METRICS[w] ?? []))];
  if (metrics.length > 1) return refuse('one');
  const metric = metrics[0];
  const allowed = ALL.filter((t) => words.every((w) => WORDS.get(w)!.includes(t)));
  const saysNothing = (w: string) => FIGURES.every((t) => WORDS.get(w)!.includes(t));

  /** The innings in which this team bats, or bowls. undefined when the question does not say. Sets `clash` when it cannot be. */
  const inningsFor = (side: 'bat' | 'bowl', who = team) => {
    let found = when;
    if (role) found = role === side ? one(found, 'now') : (clash = true, found);
    if (who !== undefined) found = one(found, (side === 'bat' ? who + 1 : 2 - who) as 1 | 2);
    return found;
  };
  const make = (r: Real): Real[] => (clash ? [] : [JSON.parse(JSON.stringify(r)) as Real]); // without the undefined ones
  const people = named.length + opponents.length;
  /** Nothing was recognised that this type has no place for. */
  const only = (...used: string[]) => Object.entries({ people: people > 0, over: over !== undefined, ball: ball !== undefined, after: after !== undefined, limit: limit !== undefined, last, both }).every(([k, there]) => !there || used.includes(k));

  // Common words alone can ask anything, such as what a ticket costs. So a question must show that it is about how things
  // stand in the match. It is never enough that no word speaks against it.
  const asksHowItStands = !has('who whos many much') && (has('how doing going performing performed happening') || / about (?:the |this )?(?:match|game|it|innings|\||@t)/.test(text));
  if (!people && only('both') && (both || team === undefined) && words.every((w) => saysNothing(w) || ['ball', 'balls', 'bat', 'bats'].includes(w))) {
    if (/ how much /.test(text)) return refuse('price');
    if (/^(what|whats|which) .*\bon( now| currently| live)*$/.test(words.join(' ')) && !asksHowItStands && !has('innings')) return refuse('channel');
  }

  const counts = (what: What): Real[] => {
    if (!only('people', 'over') || people > 2 || named.length > 2) return [];
    const base = { type: 'count', what, overs: over } as const;
    const at = (i: typeof when) => i ?? (over ? 'now' : undefined);
    const gives = has('conceded concede gave given leaked bowled bowl bowls bowling');
    if (!people) {
      if (has('off') || (what === 'wickets' && has('bowled'))) return []; // how a wicket fell is not counted
      if (team === undefined && !role) return make({ ...base, innings: at(when) });
      const sides: ('bat' | 'bowl')[] =
        ['runs', 'fours', 'sixes', 'boundaries'].includes(what) ? [gives ? 'bowl' : 'bat']
        : what === 'wickets' ? (has('lost fell fallen fall') ? ['bat'] : has('taken took take takes get got') ? ['bowl'] : ['bowl', 'bat'])
        : has('faced played') ? ['bat'] : gives ? ['bowl'] : ['bowl', 'bat'];
      return sides.flatMap((s) => make({ ...base, innings: inningsFor(s) }));
    }
    // Who bats and who bowls. The one asked about does what the words say, the other is the opponent.
    const [subject, other] = named.length ? [named[0]!, opponents[0]] : [undefined, opponents[0]];
    if (named.length === 2) return [];
    let asked: ('bat' | 'bowl')[];
    if (['runs', 'fours', 'sixes', 'boundaries'].includes(what)) asked = [subject && !gives ? 'bat' : 'bowl'];
    else if (what === 'wickets') asked = subject ? ['bowl'] : [];
    else if (what === 'wides' || what === 'noballs') asked = ['bowl'];
    else if (what === 'dots') asked = has('faced played') ? ['bat'] : gives ? ['bowl'] : subject && !subject.bowls ? ['bat'] : ['bowl', 'bat'];
    else return []; // byes and leg byes are in nobody's figures
    if (!subject && what !== 'wickets' && what !== 'dots') asked = ['bowl'];
    return asked.flatMap((does) => {
      const first = subject ?? other!;
      const [batter, bowler] = does === 'bat' ? [first, subject && other] : [subject && other, first];
      if ((bowler && !bowler.bowls) || (batter && bowler && batter.team === bowler.team)) return [];
      if (team !== undefined && team !== first.team) return [];
      const i = inningsFor('bat', batter ? batter.team : 1 - bowler!.team);
      return make({ ...base, innings: i, batter: batter?.name as never, bowler: bowler?.name as never });
    });
  };

  const tops = (): Real[] => {
    if (!only('over', 'limit') || (has('total') && !metric)) return [];
    // "Which bowler conceded the most runs" is not about the top scorer.
    const [batters, bowlers] = [has('batter batters batsman batsmen bat bats batting scorer scorers faced'), has('bowler bowlers bowl bowls bowling bowled conceded concede gave given leaked figures')];
    if (batters && bowlers) return [];
    const kind = (what: Extract<Reading, { type: 'top' }>['what']) => {
      const i = inningsFor(what === 'wickets' || what === 'figures' ? 'bowl' : 'bat');
      return make({ type: 'top', what, overs: over, limit, innings: i ?? (over ? 'now' : undefined) });
    };
    if (metric) return (metric === 'wickets' ? !batters : !bowlers && ['runs', 'fours', 'sixes', 'boundaries'].includes(metric)) ? kind(metric as 'runs') : [];
    if (bowlers) return kind('figures');
    if (batters || has('score scored scores')) return kind('runs');
    return has('who whos player players') ? [...kind('runs'), ...kind('figures')] : []; // "the biggest game" is no player
  };

  // Some cricket words have an everyday meaning too: who "made" the game, who "left", which "bat" to buy, when a match is "out".
  const who = has('who whos');
  const aboutTheScore = who ? has('need needs needed require required chase chasing win winning won winner lose losing lost ahead leading tied')
    : has('score scored scoring scores make made need needs needed require required target chase chasing win winning won winner lose losing lost ahead tied result left remaining status rate leading over overs') || (has('ball balls') && has('many number which')) || / is (?:the |this )?(?:match|game|it) (?:still )?(?:on|live)(?: now| currently)* *$/.test(text);
  const aboutWickets = has('wicket wickets dismissed dismissal dismissals fell fallen') || (has('out') && (who || has('get got') || team !== undefined));
  if (has('bat bats') && has('what whats which')) return refuse('unclear');

  // The first that fits, in this order. `counts` and `tops` can give two, when the words leave it open.
  const asks = has('who whos which when') || (has('what whats') && metric === 'wickets' && !has('number total'));
  const options: [(typeof ALL)[number], () => Real[] | false][] = [
    ['squads', () => !when && !role && only('both') && (has('players squad squads lineup') || / whos? (?:is |are |now |currently |all )*(?:playing|plays)(?! (?:the )?@t)/.test(text) || / whos? .*\bin (?:the |this )?(?:@t\d_|team|side)/.test(text)) && make({ type: 'squads', team: team === undefined ? undefined : ((team + 1) as 1 | 2) })],
    ['teams', () => !when && !role && only('both') && team === undefined && (has('teams sides') || (has('team') && has('name names'))) && make({ type: 'teams' })],
    ['ball', () => ball !== undefined && only('ball') && !metric && make({ type: 'ball', ball, innings: inningsFor('bat') ?? 'now' })],
    ['top', () => (has('top most highest best biggest largest leading scorer scorers taker takers') || (has('who whos') && has('well') && has('doing performing'))) && !has('partnership partnerships stand pair winning team teams side sides') && tops()],
    ['partnership', () => has('partnership partnerships stand together pair') && only() && make({ type: 'partnership', which: has('top highest best biggest largest most') ? 'best' : 'current', innings: inningsFor('bat') ?? (has('top highest best biggest largest most') ? undefined : 'now') })],
    ['count', () => metric !== undefined && !asks && counts(metric)],
    ['wickets', () => (last || aboutWickets) && !has('many much number') && only('last') && make({ type: 'wickets', which: last ? 'last' : 'all', innings: inningsFor(has('taken took take takes') ? 'bowl' : 'bat') ?? 'now' })],
    ['at_crease', () => has('crease facing strike striker middle notout batter batters batsman batsmen bat bats batting bowler bowlers bowl bowls bowling') && !metric && only() && make({ type: 'at_crease', innings: inningsFor(has('bowler bowlers bowl bowls bowling') ? 'bowl' : 'bat') })],
    ['over', () => over !== undefined && only('over') && make({ type: 'over', overs: over, innings: inningsFor('bat') ?? 'now' })],
    ['player', () => named.length > 0 && !opponents.length && named.length <= 2 && only('people') && !when && !role && (team === undefined || named.every((p) => p.team === team)) && (!metric || metric === 'runs' || metric === 'wickets') && make({ type: 'player', players: named.map((p) => p.name) })],
    ['score', () => (after !== undefined || aboutTheScore) && only('after', 'both') && (!metric || metric === 'runs' || metric === 'wickets') && make({ type: 'score', after, innings: inningsFor('bat') ?? (after ? 'now' : undefined) })],
    ['summary', () => (has('happened summary summarise summarize recap overview stats statistics')) && only('both') && make({ type: 'summary', innings: inningsFor('bat') })],
  ];
  for (const [type, options_] of options) {
    if (!allowed.includes(type)) continue;
    const found = options_();
    if (clash) return refuse('clash');
    if (found && found.length > 1 && metric && type === 'count') {
      // Two counts of the same thing, as in "wickets for Hawks". Only the person asking knows which, so nobody guesses, not even the AI.
      const who = (named[0] ?? opponents[0] ?? TEAMS[team!])!.name;
      const thing = { dots: 'dot balls', noballs: 'no-balls', legbyes: 'leg byes' }[metric as string] ?? metric;
      const [one, two] = metric === 'wickets' ? ['taken', 'lost'] : ['bowled', 'faced'];
      return { refusal: `Do you mean ${thing} ${one} by ${who}, or ${thing} ${two} by ${who}? Please ask again with the word "${one}" or "${two}".` };
    }
    if (found && found.length) return { readings: found };
  }
  // Such as "how are the Hawks doing": it could be any of these.
  if (asksHowItStands && words.every(saysNothing) && words.length >= 2 && only('both') && !role) {
    const scope = both ? undefined : inningsFor('bat');
    const list = [make({ type: 'score', innings: scope }), make({ type: 'summary', innings: scope }), make({ type: 'top', what: 'runs', innings: scope })];
    if (!when) list.push(make({ type: 'top', what: 'figures', innings: both ? undefined : inningsFor('bowl') }));
    if (!clash) return { readings: list.flat() };
  }
  return refuse(people && metric ? 'clash' : 'unclear');
}
