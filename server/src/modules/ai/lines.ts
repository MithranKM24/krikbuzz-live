import { setTimeout as sleep } from 'node:timers/promises';
import { batterName, bowlerName, describe, RESULTS, TEAMS, type Ball, type Result } from '../../../../shared/cricket.ts';
import { config } from '../../config.ts';
import { db } from '../../db.ts';
import { askGroq, GroqError, MODELS } from './groq.ts';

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
const key = (f: Facts) => `${f.innings}|${f.striker}|${f.bowler}|${f.result}`;

function remember(f: Facts, line: Line) {
  byFacts.set(key(f), [...(byFacts.get(key(f)) ?? []), line]);
  byId.set(line.id, line);
}

export async function loadLines() {
  const { rows } = await db.query('SELECT id, innings, batter AS striker, bowler, result, line, model FROM commentary_lines ORDER BY id');
  for (const r of rows) if (!byId.has(r.id)) remember(r, r);
}

/** With a Groq key, the match waits until every possible ball has an AI line. Without one, it uses templates. */
export const linesReady = () => !config.GROQ_API_KEY || byFacts.size === FACT_SETS;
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
// Things the facts do not contain, so a line that says them has made them up.
const INVENTED =
  /\d|\b(cover|covers|point|slips?|gully|square|deep|midwicket|mid-?(on|off|wicket)|long-?(on|off)|fine leg|third man|keeper|yorker|bouncer|full toss|spin|spinner|pace|seam|swing|crowd|fifty|hundred|century|over|overs|innings|score|scoreboard|target|chase|first|last|final|again|another|hat-?trick|partnership)\b/;
const surname = (name: string) => name.split(' ')[1]!.toLowerCase();
const surnames = TEAMS.flatMap((t) => t.players.map(surname));

/** Returns why a line cannot be used, or null if it agrees with the facts. */
export function problemWith(line: string, f: Facts): string | null {
  const text = line.toLowerCase();
  if (line.length < 15 || line.length > 160 || line.includes('\n')) return 'length';
  if (INVENTED.test(text)) return 'invented detail';
  const named = [surname(batterName(f.innings, f.striker)), surname(bowlerName(f.innings, f.bowler))];
  const has = (n: string) => new RegExp(`\\b${n}\\b`).test(text);
  if (!named.every(has) || surnames.some((n) => !named.includes(n) && has(n))) return 'names';
  if (!SAYS[f.result].test(text)) return 'result missing';
  if (RESULTS.some((r) => r !== f.result && SAYS[r].test(text))) return 'another result';
  if (OUT.test(text) && !/^(bowled|caught|lbw|runout|stumped)$/.test(f.result)) return 'false wicket';
  return null;
}

const RULES = `You write one-line cricket commentary. You are given a batter, a bowler and the result of a ball. Use only those facts.
Every line must: name both players by surname, state the result using the given words, be one sentence of 6 to 16 words.
Never mention: where the ball went or pitched, fielders, type of delivery, the score, the over, the match situation, the crowd, earlier or later balls, or any digits.
Vary the wording. Use the word "out" only for wickets.
Reply with JSON only: {"lines":[{"result":"<key>","line":"<text>"}]}`;
const WORDS: Partial<Record<Result, string>> = { '0': '"no run", "dot ball" or "scoreless"', '1': '"single" or "one run"', '2': '"two" or "couple"', '4': '"four" or "boundary"', '6': '"six" or "maximum"' };

type Pair = (typeof pairs)[number];
/** How many lines are still missing for each result. The first pass covers every ball once. */
const missing = (p: Pair, firstPass: boolean) =>
  RESULTS.map((result) => [result, (firstPass ? 1 : VERSIONS[result]) - (byFacts.get(key({ ...p, result }))?.length ?? 0)] as const).filter(([, n]) => n > 0);

export const progress = { requests: 0, tokens: 0, accepted: 0, rejected: 0 };

export async function writePair(p: Pair, model: string, firstPass: boolean) {
  const wanted = new Map(missing(p, firstPass));
  if (!wanted.size) return;
  const list = [...wanted].map(([r, n]) => `${r}: ${n} line${n > 1 ? 's' : ''}, say ${WORDS[r] ?? `"${describe(r).replace('out, ', '')}"`}`);
  const { json, tokens } = await askGroq(model, RULES, `Batter: ${batterName(p.innings, p.striker)}\nBowler: ${bowlerName(p.innings, p.bowler)}\nResults:\n${list.join('\n')}`);
  progress.requests++;
  progress.tokens += tokens;
  const lines = (json as { lines?: unknown }).lines;
  for (const item of Array.isArray(lines) ? lines : []) {
    const result = String(item?.result) as Result;
    const line = String(item?.line).trim();
    const facts = { ...p, result };
    const left = wanted.get(result) ?? 0;
    const have = byFacts.get(key(facts)) ?? [];
    if (left < 1 || problemWith(line, facts) || have.some((l) => l.line === line)) {
      progress.rejected++;
      continue;
    }
    const { rows } = await db.query(
      `INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING RETURNING id`,
      [p.innings, p.striker, p.bowler, result, have.length + 1, line, model],
    );
    if (!rows[0]) {
      await loadLines(); // another server wrote this one
      continue;
    }
    remember(facts, { id: rows[0].id, line, model });
    wanted.set(result, left - 1);
    progress.accepted++;
  }
}

/** Runs until every line exists. One worker per model, because Groq's free limits are per model. */
export async function writeLines() {
  if (!config.GROQ_API_KEY) return console.log('No GROQ_API_KEY: commentary will be templates, not AI');
  for (const firstPass of [true, false]) {
    for (;;) {
      const queue = pairs.filter((p) => missing(p, firstPass).length);
      if (!queue.length) break;
      await Promise.all(
        MODELS.map(async (model) => {
          for (let p = queue.shift(); p; p = queue.shift()) {
            try {
              await writePair(p, model, firstPass);
            } catch (e) {
              if (e instanceof GroqError && e.retryAfter) queue.push(p);
              console.error(`commentary (${model}):`, (e as Error).message);
              await sleep(((e as GroqError).retryAfter ?? 30) * 1000, undefined, { ref: false });
            }
          }
        }),
      );
      console.log(`commentary: ${byFacts.size}/${FACT_SETS} ball types covered, ${byId.size} lines`, progress);
      await sleep(1000, undefined, { ref: false });
    }
  }
}
