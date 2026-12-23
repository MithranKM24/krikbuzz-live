import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { batterName, bowlerName, RESULTS, TEAMS, type Result } from '../../../../shared/cricket.ts';
import { db, tx } from '../../db.ts';
import { problemWith } from './lines.ts';

// The AI commentary that ships with the app, so a new database starts with a line for every ball.
// `npm run commentary:export` writes the file and `npm run check:release` fails unless it is complete.

export const CATALOGUE = fileURLToPath(new URL('../../../data/commentary.json', import.meta.url));
/** The only model whose lines may ship (WRITER in lines.ts). A template can never get in. */
export const MODEL = 'openai/gpt-oss-120b';

/** innings, batter, bowler, result, line. Lines for the same ball are in the order they are shown. */
type Entry = [innings: 1 | 2, batter: number, bowler: number, result: Result, line: string];
export type Catalogue = { model: string; exportedAt: string; lines: Entry[] };

const ballTypes = ([1, 2] as const).flatMap((innings) =>
  TEAMS[0].players.flatMap((_, batter) => [0, 1, 2, 3, 4].flatMap((bowler) => RESULTS.map((result) => ({ innings, batter, bowler, result })))),
);
const known = new Set(ballTypes.map((t) => `${t.innings}|${t.batter}|${t.bowler}|${t.result}`));

const lineProblem = ([innings, striker, bowler, result, line]: Entry) =>
  known.has(`${innings}|${striker}|${bowler}|${result}`) ? problemWith(line, { innings, striker, bowler, result }) : 'unknown ball type';

/** Everything that would stop this catalogue from being released. An empty list means it is complete. */
export function catalogueProblems(c: Catalogue): string[] {
  const problems: string[] = [];
  if (c.model !== MODEL) problems.push(`lines must come from ${MODEL}, not ${c.model}`);
  const seen = new Set<string>();
  const covered = new Set<string>();
  for (const entry of c.lines) {
    const type = entry.slice(0, 4).join('|');
    const why = seen.has(`${type}|${entry[4]}`) ? 'repeated' : lineProblem(entry);
    if (why) problems.push(`${why}: ${JSON.stringify(entry)}`);
    else covered.add(type);
    seen.add(`${type}|${entry[4]}`);
  }
  for (const t of ballTypes) {
    if (!covered.has(`${t.innings}|${t.batter}|${t.bowler}|${t.result}`))
      problems.push(`no AI line: innings ${t.innings}, ${bowlerName(t.innings, t.bowler)} to ${batterName(t.innings, t.batter)}, ${t.result}`);
  }
  return problems;
}

/** Every saved line that passes today's checks. Reads only. */
export async function exportCatalogue(): Promise<Catalogue> {
  const { rows } = await db.query<{ innings: 1 | 2; batter: number; bowler: number; result: Result; line: string }>(
    `SELECT innings, batter, bowler, result, line FROM commentary_lines WHERE model = $1
     ORDER BY innings, batter, bowler, array_position($2::text[], result), version`, [MODEL, RESULTS]);
  const lines = rows.map((r): Entry => [r.innings, r.batter, r.bowler, r.result, r.line]).filter((entry) => !lineProblem(entry));
  return { model: MODEL, exportedAt: new Date().toISOString(), lines };
}

/** One line of text per entry, so a change is easy to review. */
export const asText = ({ lines, ...about }: Catalogue) =>
  `${JSON.stringify(about).slice(0, -1)},"lines":[\n${lines.map((l) => JSON.stringify(l)).join(',\n')}\n]}\n`;

/**
 * Adds the lines this database does not have yet. A line is recognised by its ball and its exact text, never by its
 * version, so running it again adds nothing, existing lines are never changed, and an old line that now fails
 * the checks cannot keep a good one out.
 */
export async function importCatalogue(file = CATALOGUE): Promise<number> {
  if (!existsSync(file)) {
    console.log('No commentary catalogue: balls without an AI line will show a labelled template');
    return 0;
  }
  const { model, lines } = JSON.parse(readFileSync(file, 'utf8')) as Catalogue;
  if (model !== MODEL) throw new Error(`commentary catalogue: unexpected model ${model}`);
  const usable = lines.filter((entry) => !lineProblem(entry));
  if (usable.length < lines.length) console.error(`commentary catalogue: ${lines.length - usable.length} lines fail the checks and were left out`);
  const column = (i: number) => usable.map((entry) => entry[i]);
  return tx(db, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(1)'); // two servers may start together
    const { rowCount } = await c.query(
      `INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model)
       SELECT n.innings, n.batter, n.bowler, n.result,
              coalesce((SELECT max(version) FROM commentary_lines o WHERE (o.innings, o.batter, o.bowler, o.result) = (n.innings, n.batter, n.bowler, n.result)), 0)
                + row_number() OVER (PARTITION BY n.innings, n.batter, n.bowler, n.result ORDER BY n.place),
              n.line, $6
       FROM unnest($1::smallint[], $2::smallint[], $3::smallint[], $4::text[], $5::text[]) WITH ORDINALITY AS n(innings, batter, bowler, result, line, place)
       WHERE NOT EXISTS (SELECT 1 FROM commentary_lines o WHERE (o.innings, o.batter, o.bowler, o.result, o.line) = (n.innings, n.batter, n.bowler, n.result, n.line))
       ON CONFLICT DO NOTHING`, // a line written at this very moment took the number: ours is added at the next start
      [column(0), column(1), column(2), column(3), column(4), model],
    );
    return rowCount!;
  });
}
