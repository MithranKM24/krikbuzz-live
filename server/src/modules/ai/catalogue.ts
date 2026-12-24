import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { batterName, bowlerName, CHANCE, RESULTS, TEAMS, templateLine, type Ball, type Result } from '../../../../shared/cricket.ts';
import { config } from '../../config.ts';
import { db, tx, type Client } from '../../db.ts';
import { problemWith, withRoles } from './lines.ts';

// The only commentary the app shows as AI. The AI wrote each sentence ahead of play, for one ball. A person approved it, and
// our code puts in the names of the ball being bowled. That keeps it true, because a sentence says only what the result means
// and who batted and bowled. It is not a new answer from the AI for each ball, and the README says so.

/** `npm run commentary:build` writes this file from the reviewer's list, and `npm run check:release` checks it. */
export const CATALOGUE = fileURLToPath(new URL('../../../data/commentary.json', import.meta.url));
/** The only model whose lines may ship (WRITER in lines.ts). */
export const MODEL = 'openai/gpt-oss-120b';
export const PROVIDER = 'Groq';
/** Lines that came out of the file, not from the writer. Kept apart, so a line put into the file by hand can never pass sourceProblems. */
const IMPORTED = `${MODEL}, from the catalogue`;

const entry = z.object({
  id: z.number().int(), // of the AI's line, in the database the writer filled
  result: z.enum(RESULTS),
  sentence: z.string(), // the AI's line with {batter} and {bowler} for the names, and plain apostrophes, dashes and spaces
  innings: z.union([z.literal(1), z.literal(2)]), // the ball the AI wrote it for
  batter: z.number().int().min(0).max(10),
  bowler: z.number().int().min(0).max(4),
  original: z.string(), // the AI's line exactly as it was saved, character for character
  reviewer: z.string(),
});
const catalogue = z.object({ provider: z.literal(PROVIDER), model: z.literal(MODEL), sha256: z.string(), lines: z.array(entry) });
export type Entry = z.infer<typeof entry>;
export type Catalogue = z.infer<typeof catalogue>;

/** Finds an accidental change to the file. It proves nothing about who wrote a line: anyone can calculate it again. */
export const seal = (lines: Entry[]): Catalogue =>
  ({ provider: PROVIDER, model: MODEL, sha256: createHash('sha256').update(JSON.stringify(lines)).digest('hex'), lines });

/** Enough that the same wording is about 100 balls (4 minutes) apart on average, and never fewer than 3. */
export const NEEDED = Object.fromEntries(RESULTS.map((r) => [r, Math.max(3, Math.round(CHANCE[r] * 100))])) as Record<Result, number>;

export const PAIRS = ([1, 2] as const).flatMap((innings) =>
  TEAMS[0].players.flatMap((_, striker) => [0, 1, 2, 3, 4].map((bowler) => ({ innings, striker, bowler }))),
);

type Names = Pick<Ball, 'innings' | 'striker' | 'bowler'>;
export const fill = (sentence: string, b: Names) =>
  sentence.replace(/\{(batter|bowler)\}/g, (_, role) => (role === 'batter' ? batterName(b.innings, b.striker) : bowlerName(b.innings, b.bowler)).split(' ')[1]!);

/** Wording a person found to be wrong or misleading in the AI's lines. Refused even if somebody marks it y by mistake. */
const NOT_ALWAYS_TRUE: [RegExp, Result?][] = [
  [/\brotat/i], // the batter keeps the strike when a single ends the over
  [/\bextra delivery\b/i], // not if the ball ends the innings
  [/\ba pair\b/i], // in cricket: out for 0 in both innings
  [/\beffort rewarded\b/i], // of a bowler who gave away a run
  [/\b(results in|leads to)\b/i, 'runout'], // a run out is not the bowler's wicket
];

/** Why a sentence cannot be shown, or null. Null means no error a program can prove, for any pair of players. */
export function entryProblem(e: Entry): string | null {
  if (!e.reviewer.trim()) return 'not approved by a person';
  if (withRoles(e.original, { ...e, striker: e.batter }, '{batter}', '{bowler}') !== e.sentence) return 'not the words of the AI';
  if (/\ban? \{/i.test(e.sentence)) return 'a or an before a name';
  if (/\b(he|she|him|her|his|hers|himself|herself)\b/i.test(e.sentence)) return 'the data does not hold gender';
  if (NOT_ALWAYS_TRUE.some(([rx, only]) => (!only || only === e.result) && rx.test(e.sentence))) return 'not always true';
  for (const p of PAIRS) {
    const why = problemWith(fill(e.sentence, p), { ...p, result: e.result });
    if (why) return why;
  }
  return null;
}

/** Everything in the file that would stop a release. An empty list does not prove that an AI wrote it: see sourceProblems. */
export function catalogueProblems(file: unknown): string[] {
  const { data: c, error } = catalogue.safeParse(file);
  if (!c) return [`not a commentary catalogue: ${z.prettifyError(error)}`];
  const problems = c.sha256 === seal(c.lines).sha256 ? [] : ['the file was changed after it was built'];
  const seen = new Set<string>();
  const good = new Map<Result, number>();
  for (const e of c.lines) {
    const why = seen.has(`${e.result}|${e.sentence}`) ? 'repeated' : entryProblem(e);
    if (why) problems.push(`${why}: ${e.result}, ${e.sentence}`);
    else good.set(e.result, (good.get(e.result) ?? 0) + 1);
    seen.add(`${e.result}|${e.sentence}`);
  }
  for (const r of RESULTS) if ((good.get(r) ?? 0) < NEEDED[r]) problems.push(`${r}: ${good.get(r) ?? 0} sentences, ${NEEDED[r]} needed`);
  return problems;
}

/**
 * Lines that are not in the database the writer filled, under the same id and word for word. The best evidence there is that the
 * AI wrote them, because Groq does not sign its answers. Someone who can write to that database could still add their own.
 */
export async function sourceProblems(lines: Entry[]): Promise<string[]> {
  const { rows } = await db.query('SELECT id, innings, batter, bowler, result, line FROM commentary_lines WHERE model = $1', [MODEL]);
  const saved = new Set(rows.map((r) => JSON.stringify([r.id, r.innings, r.batter, r.bowler, r.result, r.line])));
  return lines.filter((e) => !saved.has(JSON.stringify([e.id, e.innings, e.batter, e.bowler, e.result, e.original]))).map((e) => `not a saved AI line: ${e.id}, ${e.original}`);
}

const approved = new Map<number, Entry>(); // by the id of the line in this database
const idsFor = new Map<Result, number[]>(); // in the order of the file

export const coverage = () => ({ ballTypes: PAIRS.length * RESULTS.length, ballTypesWithAiLine: PAIRS.length * idsFor.size, aiSentences: approved.size });

/** Reads the file and adds its original lines to this database if they are missing. Without a usable file, every ball shows a template. */
export async function loadCatalogue(file = config.COMMENTARY_FILE ?? CATALOGUE) {
  approved.clear();
  idsFor.clear();
  if (!existsSync(file)) return console.log('No approved commentary: every ball shows a labelled template');
  let lines: Entry[];
  try {
    const c = catalogue.parse(JSON.parse(readFileSync(file, 'utf8')));
    if (c.sha256 !== seal(c.lines).sha256) throw new Error('it was changed after it was built');
    lines = c.lines.filter((e) => {
      const why = entryProblem(e);
      if (why) console.error(`commentary left out, ${why}: ${e.sentence}`);
      return !why;
    });
  } catch (e) {
    return console.error(`commentary not used, every ball shows a labelled template: ${(e as Error).message}`);
  }
  const columns = [lines.map((e) => e.innings), lines.map((e) => e.batter), lines.map((e) => e.bowler), lines.map((e) => e.result), lines.map((e) => e.original)];
  const from = 'unnest($1::smallint[], $2::smallint[], $3::smallint[], $4::text[], $5::text[]) WITH ORDINALITY AS n(innings, batter, bowler, result, line, place)';
  const { rows } = await tx(db, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(1)'); // two servers may start together
    // A line is recognised by its ball and its exact text, so nothing is added twice and nothing saved is ever changed.
    await c.query(
      `INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model)
       SELECT n.innings, n.batter, n.bowler, n.result,
              coalesce((SELECT max(version) FROM commentary_lines o WHERE (o.innings, o.batter, o.bowler, o.result) = (n.innings, n.batter, n.bowler, n.result)), 0)
                + row_number() OVER (PARTITION BY n.innings, n.batter, n.bowler, n.result ORDER BY n.place),
              n.line, $6
       FROM ${from}
       WHERE NOT EXISTS (SELECT 1 FROM commentary_lines o WHERE (o.innings, o.batter, o.bowler, o.result, o.line) = (n.innings, n.batter, n.bowler, n.result, n.line) AND o.model = ANY($7))`,
      [...columns, IMPORTED, [MODEL, IMPORTED]],
    );
    return c.query<{ id: number; place: string }>(
      `SELECT min(l.id) AS id, n.place FROM ${from} JOIN commentary_lines l USING (innings, batter, bowler, result, line)
       WHERE l.model = ANY($6) GROUP BY n.place ORDER BY n.place`, [...columns, [MODEL, IMPORTED]]);
  });
  for (const { id, place } of rows) {
    const e = lines[Number(place) - 1]!;
    approved.set(id, e);
    idsFor.set(e.result, [...(idsFor.get(e.result) ?? []), id]);
  }
}

/**
 * The words for a ball, to be saved with it: the approved sentence after the one last used for this result, or a template.
 * The place in the order comes from the database, so two servers and a restart carry on where the last ball was.
 */
export async function commentaryFor(c: Client, matchId: string, seq: number, b: Ball): Promise<{ sentenceId: number | null; text: string }> {
  const ids = idsFor.get(b.result);
  if (!ids) return { sentenceId: null, text: templateLine(b) };
  const { rows } = await c.query<{ sentence_id: number }>(
    `SELECT sentence_id FROM balls WHERE match_id = $1 AND seq < $2 AND seq > $2 - 5000 AND result = $3 AND sentence_id IS NOT NULL ORDER BY seq DESC LIMIT 1`,
    [matchId, seq, b.result],
  );
  const sentenceId = ids[(ids.indexOf(rows[0]?.sentence_id ?? -1) + 1) % ids.length]!;
  return { sentenceId, text: fill(approved.get(sentenceId)!.sentence, b) };
}

/** One entry on each line of the file, so a change is easy to see. */
export const asText = ({ lines, ...about }: Catalogue) =>
  `${JSON.stringify(about).slice(0, -1)},"lines":[\n${lines.map((l) => JSON.stringify(l)).join(',\n')}\n]}\n`;
