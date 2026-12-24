// Test data for the commentary catalogue. None of it is AI: it stands in for what the AI wrote.
import { RESULTS, type Result } from '../shared/cricket.ts';
import { fill, NEEDED, seal, type Catalogue, type Entry } from '../server/src/modules/ai/catalogue.ts';

const SAY: Record<Result, string> = {
  '0': 'produces a dot ball', '1': 'concedes a single', '2': 'concedes two runs', '3': 'concedes three runs', '4': 'is hit for four', '6': 'is hit for six',
  wide: 'bowls a wide', noball: 'bowls a no-ball', bye: 'sees them run a bye', legbye: 'sees them run a leg bye',
  bowled: 'has a wicket, bowled', caught: 'has a wicket, caught', lbw: 'has a wicket, lbw', runout: 'sees a run out', stumped: 'sees a wicket, stumped',
};
const ORDINAL = ['calm', 'plain', 'bold', 'warm', 'brave', 'fresh'];
/** One made-up sentence. `n` makes it different from the others of the same result. */
export const entry = (id: number, result: Result, n: number): Entry => {
  const sentence = `A ${ORDINAL[n % 6]} and ${ORDINAL[Math.floor(n / 6)]} moment, facing {batter}, {bowler} ${SAY[result]}.`;
  const ball = { innings: (1 + (id % 2)) as 1 | 2, batter: id % 11, bowler: id % 5 };
  return { id, result, sentence, ...ball, original: fill(sentence, { ...ball, striker: ball.batter }), reviewer: 'test reviewer' };
};
/** Exactly as many sentences as a release needs. */
export const complete = (): Catalogue => {
  let id = 0;
  return seal(RESULTS.flatMap((r) => Array.from({ length: NEEDED[r] }, (_, n) => entry(++id, r, n))));
};
/** Saves the lines as the writer would have, under the ids the entries have. */
export const asWritten = (lines: Entry[], model: string) =>
  [`INSERT INTO commentary_lines (id, innings, batter, bowler, result, version, line, model) OVERRIDING SYSTEM VALUE
    SELECT id, innings, batter, bowler, result, 100 + id, original, $2 FROM jsonb_to_recordset($1) AS e(id int, innings smallint, batter smallint, bowler smallint, result text, original text)`,
  [JSON.stringify(lines), model]] as const;
