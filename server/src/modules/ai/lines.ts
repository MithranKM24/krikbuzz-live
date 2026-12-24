import { setTimeout as sleep } from 'node:timers/promises';
import { batterName, bowlerName, describe, RESULTS, TEAMS, type Ball, type Result } from '../../../../shared/cricket.ts';
import { config } from '../../config.ts';
import { db } from '../../db.ts';
import { askGroq, GroqError } from './groq.ts';

// The checks for commentary, and the writer that asked the AI for it. The app does not start the writer: it shows only
// the sentences a person approved, see catalogue.ts. A line knows only the innings, batter, bowler and result.

type Facts = Pick<Ball, 'innings' | 'striker' | 'bowler' | 'result'>;
type Line = { id: number; line: string; model: string };

/** Common balls get more versions, so a match does not repeat itself. */
const VERSIONS: Record<Result, number> = {
  '0': 6, '1': 6, '2': 3, '3': 1, '4': 4, '6': 3, wide: 1, noball: 1, bye: 1, legbye: 1, bowled: 2, caught: 2, lbw: 2, runout: 2, stumped: 2,
};
const pairs = ([1, 2] as const).flatMap((innings) =>
  TEAMS[0].players.flatMap((_, striker) => [0, 1, 2, 3, 4].map((bowler) => ({ innings, striker, bowler }))),
);
const FACT_SETS = pairs.length * RESULTS.length;

const byFacts = new Map<string, Line[]>();
const byId = new Map<number, Line>();
const lastVersion = new Map<string, number>();
const key = (f: Facts) => `${f.innings}|${f.striker}|${f.bowler}|${f.result}`;

function remember(f: Facts, line: Line, version: number) {
  byId.set(line.id, line);
  lastVersion.set(key(f), Math.max(version, lastVersion.get(key(f)) ?? 0));
  // A saved line that fails today's checks stays in the database but is not used again, so a new one gets written.
  if (problemWith(line.line, f)) return;
  byFacts.set(key(f), [...(byFacts.get(key(f)) ?? []), line]);
}

export async function loadLines() {
  const { rows } = await db.query('SELECT id, innings, batter AS striker, bowler, result, version, line, model FROM commentary_lines ORDER BY id');
  for (const r of rows) if (!byId.has(r.id)) remember(r, r, r.version);
}

const SAYS: Record<Result, RegExp> = {
  '0': /\b(no run|dot ball|scoreless)\b/, '1': /\b(single|one run)\b/, '2': /\b(two|couple|double)\b/, '3': /\bthree\b/,
  '4': /\b(four|boundary)\b/, '6': /\b(six|maximum)\b/, wide: /\bwide\b/, noball: /\bno[- ]ball\b/, bye: /(?<!leg[- ])\bbye\b/, legbye: /\bleg[- ]bye\b/,
  bowled: /(?<!\b(ball|delivery) (?=bowled by\b))\bbowled\b(?! an? )/, caught: /\b(caught|catch)\b/, lbw: /\b(lbw|leg before)\b/, runout: /\brun out\b/, stumped: /\bstumped\b/,
};
const OUT = /\b(out|wicket|dismissed|dismissal|departs|gone)\b/;
// Cricket detail that the facts never contain and that means nothing else.
const INVENTED =
  /\b(midwicket|mid-(on|off|wicket)|long-?(on|off)|fine leg|third man|gully|through (the )?covers?|leg side|off side|down the ground|yorker|bouncer|full toss|googly|spinner|in-?swing\w*|out-?swing\w*|driv(e|es|en|ing)|drove|flick\w*|sweep\w*|swept|glanc\w*|hook(s|ed)|loft\w*|crowd|fans|stadium|arena|fifty|hundred|century|innings|scoreboard|hat-?trick|partnership|free hit)\b/;
// In these rules BAT and BOWL stand for the two surnames, so a rule can tell who is said to have done what.
// Only what cannot be true for that result. The laws are the MCC Laws of Cricket, 2026.
const EXTRA_CREDIT = /\bscor|for the batter|both teams|BOWL's miss\b|BOWL\b(?!')[^.!,]*\b(concedes|yields|allows|offers|gives away)\b[^.!,]*\bbye|\b(bye|awarded|added|recorded|charged|counted|taken) against BOWL\b|\bbye( is| was)?( awarded| granted| given| credited)? (to|for) BAT\b(?!'| and)|\bcredited with\b/; // 18.10, 23
const IMPOSSIBLE: Partial<Record<Result, RegExp>> = {
  '4': /\b(soar\w*|sail\w*|sky\w*|fl(y|ies|ying|ew)|air|clears)\b/, '6': /\b(rac(es?|ed|ing)|rolls?|ground)\b/, // 19.7
  legbye: /BAT (steers|guides)\b/, lbw: /\b(hits|clips|nails|rattles|breaks|shatters) (the |his |BAT's )?stumps\b|\bno appeal\b/, // 23.2, 36.1, 31.1
  runout: /\brun out by BOWL\b(?!')/, stumped: /\bstumped by BOWL\b(?!')|BOWL\b(?!')[^.!,]*\b(stumps|bails)\b/, // 38.6, 39.1
};
const WRONG_ROLE = /(BOWL|BAT)'s bowler\b|BOWL's (\w+ )?shot\b|\bshot from BOWL|(BAT and BOWL|BOWL and BAT) (combine|collaborate)|BAT bowls\b|BOWL bats\b|BOWL (is|gets) (out|run out|bowled|caught|stumped|lbw|dismissed)\b|\b(bowled|caught|stumped|lbw) by BAT\b(?!')/;
const BOWLER_HITS = /BOWL (hits|smashes|slams|launches|blasts|scores)\b/;
/** Shown to the AI as correct, and never accepted back: a copied example would be our line, not the AI's. */
const EXAMPLES: Record<Result, string> = {
  '0': 'Jones keeps Smith honest and there is no run from it.',
  '1': 'Smith is happy to take a single against Jones and rotate the strike.',
  '2': 'Good running from Smith, who picks up two against Jones.',
  '3': 'Smith keeps running hard and gets three from that ball by Jones.',
  '4': 'Smith gets hold of that one from Jones and it races away for four!',
  '6': 'That is enormous from Smith, a mighty six against Jones!',
  wide: 'Jones loses his radar and Smith is happy to let a wide go by.',
  noball: 'Jones has overstepped, so Smith is given a no-ball.',
  bye: 'Smith misses, Jones can only watch, and they scamper through for a bye.',
  legbye: 'It comes off the body and Smith gets a leg bye against Jones.',
  bowled: 'Jones goes straight through Smith, who is bowled!',
  caught: 'Jones has his man, as Smith is caught and has to walk back.',
  lbw: 'Smith is trapped in front by Jones and given out lbw!',
  runout: 'Disaster for Smith, run out off the bowling of Jones!',
  stumped: 'Smith is lured out of his ground by Jones and stumped!',
};
/** True if the line shares five words in a row with the example, whoever the players are. */
function isCopy(line: string, result: Result, names: string[]) {
  const phrases = (text: string, players: string[]) => {
    const w = (text.toLowerCase().match(/[a-z]+/g) ?? []).map((x) => (players.includes(x) ? '*' : x));
    return w.slice(4).map((_, k) => w.slice(k, k + 5).join(' '));
  };
  const example = phrases(EXAMPLES[result], ['smith', 'jones']);
  return phrases(line, names).some((p) => example.includes(p));
}

const surname = (name: string) => name.split(' ')[1]!.toLowerCase();
const surnames = TEAMS.flatMap((t) => t.players.map(surname));
const firstNames = TEAMS.flatMap((t) => t.players.map((p) => p.split(' ')[0]!));

/** The line with the names replaced by what the players do, and one kind of apostrophe and dash. */
export function withRoles(line: string, f: Facts, bat = 'BAT', bowl = 'BOWL') {
  const swap = (text: string, name: string, role: string) => text.replace(new RegExp(`\\b(${name.split(' ')[0]} )?${name.split(' ')[1]}\\b`, 'gi'), role);
  const text = line.replace(/’/g, "'").replace(/[‐‑–—]/g, '-').replace(/\s+/g, ' ').trim();
  return swap(swap(text, batterName(f.innings, f.striker), bat), bowlerName(f.innings, f.bowler), bowl);
}

/**
 * Returns the error a program can prove, or null. Null does not mean the line is true: it can still state something the
 * ball data does not hold, which is why a person reads every sentence before it is shown.
 */
export function problemWith(line: string, f: Facts): string | null {
  const text = line.toLowerCase().replace(/’/g, "'").replace(/[‐‑–—]/g, '-');
  if (line.length < 15 || line.length > 160 || line.includes('\n')) return 'length';
  // Brackets and the like mean the AI is talking to itself. The words are ones it has made up.
  if (/[^a-z ,.!?;:'-]|,\s*,/.test(text) || /\b(typo|correct|bowlerly|pillby|bow)\b|\? no\b|\b(?!that |had )(\w+) \2\b/.test(text)) return 'not a clean line';
  if (INVENTED.test(text)) return 'invented detail';
  const named = [surname(batterName(f.innings, f.striker)), surname(bowlerName(f.innings, f.bowler))];
  const has = (n: string) => new RegExp(`\\b${n}\\b`).test(text);
  if (!named.every(has) || surnames.some((n) => !named.includes(n) && has(n))) return 'names';
  // The AI sometimes writes a name as an ordinary word, or gives a surname to the wrong first name.
  if (named.some((n) => new RegExp(`\\b${n}\\b`).test(line)) || firstNames.some((n) => withRoles(line, f).includes(`${n} B`))) return 'names';
  const capitals = line.match(/(?<!^|[.!?] )\b[A-Z][a-z]+/g) ?? [];
  if (capitals.some((w) => !named.includes(w.toLowerCase()))) return 'names';
  if (!SAYS[f.result].test(text)) return 'result missing';
  if (RESULTS.some((r) => r !== f.result && SAYS[r].test(text))) return 'another result';
  if (/\boverstep/.test(text) && f.result !== 'noball') return 'another result';
  if (OUT.test(text) && !/^(bowled|caught|lbw|runout|stumped)$/.test(f.result)) return 'false wicket';
  // Only an odd number of runs changes the strike.
  const roles = withRoles(text, f);
  if (/^(bye|legbye)$/.test(f.result) && EXTRA_CREDIT.test(roles)) return 'wrong scoring';
  if (WRONG_ROLE.test(roles) || (/^[12346]$/.test(f.result) && BOWLER_HITS.test(roles))) return 'wrong role';
  if (IMPOSSIBLE[f.result]?.test(roles) || (/^[12346]$/.test(f.result) && /\bpast BAT\b/.test(roles)) || (/^[0246]$/.test(f.result) && /\brotat/.test(text)) || /\b(keep|retain)\w* (the )?strike(?! rotating)/.test(text)) return 'impossible';
  if (isCopy(text, f.result, named)) return 'copied example';
  return null;
}

const RULES = `You write lively one-line cricket commentary from three facts: the batter, the bowler and the result of one ball.
Every line must:
- contain BOTH surnames, the batter's and the bowler's
- contain the exact words given for its result
- be one natural, grammatical sentence of 8 to 16 words that a TV commentator would say
Say only what happened between batter and bowler. Never mention where the ball went or pitched, fielders, who took a catch or made a throw, umpires, the kind of shot or delivery, score, over, match situation, crowd, earlier or later balls, digits, or any other result. Use "out" only for wickets. A four runs along the ground, only one or three runs rotate the strike, and the wicketkeeper, not the bowler, makes a stumping.
Correct examples for batter Smith and bowler Jones. Be as accurate as these, but NEVER reuse their phrases. Copies are thrown away:
${RESULTS.map((r) => `${r}: ${EXAMPLES[r]}`).join('\n')}
Reply with JSON only, using the result keys exactly as given: {"lines":[{"result":"<key>","line":"<text>"}]}`;
const WORDS: Partial<Record<Result, string>> = { '0': '"no run", "dot ball" or "scoreless"', '1': '"single" or "one run"', '2': '"two" or "couple"', '4': '"four" or "boundary"', '6': '"six" or "maximum"', bye: '"bye"', legbye: '"leg bye"' };

type Pair = (typeof pairs)[number];
const have = (p: Pair, result: Result) => byFacts.get(key({ ...p, result }))?.length ?? 0;
const uncovered = (p: Pair) => RESULTS.filter((r) => !have(p, r)).length;
const missing = (p: Pair) => RESULTS.filter((r) => have(p, r) < VERSIONS[r]);

export const progress = { requests: 0, tokens: 0, accepted: 0, rejected: 0 };

export async function writePair(p: Pair, model: string) {
  // One spare each, because some lines are rejected.
  const wanted = new Map(missing(p).map((r) => [r, VERSIONS[r] - have(p, r) + 1]));
  const list = [...wanted].map(([r, n]) => `${r}: ${n} different lines, say ${WORDS[r] ?? `"${describe(r).replace('out, ', '')}"`}`);
  const { json, tokens } = await askGroq(model, RULES, `Batter: ${batterName(p.innings, p.striker)}\nBowler: ${bowlerName(p.innings, p.bowler)}\nResults:\n${list.join('\n')}`);
  progress.requests++;
  progress.tokens += tokens;
  const lines = (json as { lines?: unknown }).lines;
  for (const item of Array.isArray(lines) ? lines : []) {
    const result = String(item?.result) as Result;
    const line = String(item?.line).trim();
    const facts = { ...p, result };
    const left = wanted.get(result) ?? 0;
    const version = (lastVersion.get(key(facts)) ?? 0) + 1;
    const known = byFacts.get(key(facts)) ?? [];
    if (left < 1 || problemWith(line, facts) || known.some((l) => l.line === line)) {
      progress.rejected++;
      continue;
    }
    const { rows } = await db.query(
      `INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING RETURNING id`,
      [p.innings, p.striker, p.bowler, result, version, line, model],
    );
    if (!rows[0]) {
      await loadLines(); // another server wrote this one
      continue;
    }
    remember(facts, { id: rows[0].id, line, model }, version);
    wanted.set(result, left - 1);
    progress.accepted++;
  }
}

// The smaller free model was tried on 23 Dec and wrote clumsier, less accurate lines.
const WRITER = 'openai/gpt-oss-120b';

/** How the lines in the database were made. Runs until every line exists, waiting whenever Groq's free limit is reached. */
export async function writeLines() {
  if (!config.GROQ_API_KEY) return console.log('No GROQ_API_KEY: commentary will be templates, not AI');
  for (;;) {
    // Balls with no line at all come first, because until then they are shown with a template.
    const p = pairs.filter((x) => missing(x).length).sort((a, b) => uncovered(b) - uncovered(a))[0];
    if (!p) return console.log('commentary: every line is written');
    try {
      await writePair(p, WRITER);
      console.log(`commentary: ${byFacts.size}/${FACT_SETS} ball types covered, ${byId.size} lines`, progress);
    } catch (e) {
      const wait = (e as GroqError).retryAfter ?? 30;
      console.error(`commentary: ${(e as Error).message}, next try in ${Math.ceil(wait)} s`);
      await sleep(wait * 1000, undefined, { ref: false });
    }
  }
}
