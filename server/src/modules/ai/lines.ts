import { setTimeout as sleep } from 'node:timers/promises';
import { batterName, bowlerName, describe, RESULTS, TEAMS, type Ball, type Result } from '../../../../shared/cricket.ts';
import { config } from '../../config.ts';
import { db } from '../../db.ts';
import { askGroq, GroqError } from './groq.ts';

// Commentary is written ahead of play, one set of ball facts at a time, so the feed never waits for AI.
// A line knows only the innings, batter, bowler and result, which is why it stays true each time it is reused.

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
const used = new Map<string, number>();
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

/** With a Groq key, the match waits until every possible ball has an AI line. Without one, it uses templates. */
export const linesReady = () => !config.GROQ_API_KEY || byFacts.size === FACT_SETS;
export const coverage = () => ({ ballTypes: FACT_SETS, ballTypesWithAiLine: byFacts.size, aiLines: [...byFacts.values()].flat().length });
export const lineById = (id: number | null) => (id === null ? undefined : byId.get(id));

/** Takes the versions in turn. NULL means there is no AI line for this ball. */
export function nextLineId(f: Facts): number | null {
  const lines = byFacts.get(key(f));
  if (!lines) return null;
  const n = used.get(key(f)) ?? 0;
  used.set(key(f), n + 1);
  return lines[n % lines.length]!.id;
}

const SAYS: Record<Result, RegExp> = {
  '0': /\b(no run|dot ball|scoreless)\b/, '1': /\b(single|one run)\b/, '2': /\b(two|couple|double)\b/, '3': /\bthree\b/,
  '4': /\b(four|boundary)\b/, '6': /\b(six|maximum)\b/, wide: /\bwide\b/, noball: /\bno[- ]ball\b/, bye: /(?<!leg[- ])\bbye\b/, legbye: /\bleg[- ]bye\b/,
  bowled: /\bbowled\b/, caught: /\b(caught|catch)\b/, lbw: /\b(lbw|leg before)\b/, runout: /\brun out\b/, stumped: /\bstumped\b/,
};
const OUT = /\b(out|wicket|dismissed|dismissal|departs|gone)\b/;
// Common things the facts do not contain, so a line that says them has made them up.
const INVENTED =
  /\d|\b(cover|covers|point|slips?|gully|square|deep|midwicket|mid-?(on|off|wicket)|long-?(on|off)|fine leg|third man|keeper|yorker|bouncer|full toss|spin|spinner|pace|seam|swing|crowd|fifty|hundred|century|over|overs|innings|score|scoreboard|target|chase|first|last|final|again|another|hat-?trick|partnership|today|umpires?|batsm[ae]n|driv(e|es|en|ing)|drove|flick\w*|edg(e|es|ed|ing)|pull(s|ed)?|cuts?|sweep\w*|swept|glanc\w*|hook(s|ed)?|loft\w*|throw\w*|stands|ropes?|fence|wicketkeeper|fans|leg side|down the ground|length|momentum|tally|free hit|slic(e|es|ed|ing)|carv\w*|scoop\w*|chip(s|ped)?|flight\w*|googly)\b/;
// Cricket that cannot be true for that result. The wicketkeeper makes a stumping, never the bowler, and a four has bounced.
const IMPOSSIBLE: Partial<Record<Result, RegExp>> = {
  '4': /\b(soar\w*|sky\w*|fl(y|ies|ying|ew)|air|clears)\b/, '6': /\b(rac(es?|ed|ing)|rolls?|ground)\b/,
  bye: /\bscor|for the batter/, legbye: /\bscor|for the batter/,
  runout: /\b(stumps|bails|direct|run out by)\b/, stumped: /\b(stumps|bails|stumped by \w+(?!['\w]))/,
};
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

/** Returns why a line cannot be used, or null if it agrees with the facts. */
export function problemWith(line: string, f: Facts): string | null {
  const text = line.toLowerCase().replace(/’/g, "'").replace(/[‐‑–—]/g, '-');
  if (line.length < 15 || line.length > 160 || line.includes('\n')) return 'length';
  // Brackets and the like mean the AI is talking to itself. The words are ones it has made up.
  if (/[^a-z ,.!?;:'-]/.test(text) || /\b(typo|correct|bowlerly|pillby|bow)\b/.test(text)) return 'not a clean line';
  if (INVENTED.test(text)) return 'invented detail';
  const named = [surname(batterName(f.innings, f.striker)), surname(bowlerName(f.innings, f.bowler))];
  const has = (n: string) => new RegExp(`\\b${n}\\b`).test(text);
  if (!named.every(has) || surnames.some((n) => !named.includes(n) && has(n))) return 'names';
  const capitals = line.match(/(?<!^|[.!?] )\b[A-Z][a-z]+/g) ?? [];
  if (capitals.some((w) => !named.includes(w.toLowerCase()))) return 'names';
  if (!SAYS[f.result].test(text)) return 'result missing';
  if (RESULTS.some((r) => r !== f.result && SAYS[r].test(text))) return 'another result';
  if (/\boverstep/.test(text) && f.result !== 'noball') return 'another result';
  if (OUT.test(text) && !/^(bowled|caught|lbw|runout|stumped)$/.test(f.result)) return 'false wicket';
  // Only an odd number of runs changes the strike.
  if (IMPOSSIBLE[f.result]?.test(text) || (/^[0246]$/.test(f.result) && /\brotat/.test(text)) || /\b(keep|retain)\w* (the )?strike(?! rotating)/.test(text)) return 'impossible';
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

/** Runs until every line exists, waiting whenever Groq's free limit is reached. */
export async function writeLines() {
  if (!config.GROQ_API_KEY) return console.log('No GROQ_API_KEY: commentary will be templates, not AI');
  for (;;) {
    // Balls with no line at all come first, because the match cannot start without them.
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
