// Puts matches that were already played into the test database, so a test can start at any moment of one.
import { emptyDatabase } from './setup.ts';
import { createHash } from 'node:crypto';
import { bowl, newMatch, pickResult, type Ball, type State } from '../shared/cricket.ts';
import { applySchema, db } from '../server/src/db.ts';
import { ensureDemoMatch } from '../server/src/modules/feed/bowl.ts';

export type Played = { ball: Ball; next: State };

/** Whole matches by the real rules. The same name always gives the same ones. */
export function playMatches(name: string, count = 1): Played[] {
  const played: Played[] = [];
  for (let state = newMatch(1), n = 0; state.loop <= count; state = played.at(-1)!.next) played.push(bowl(state, pickResult(createHash('sha256').update(`${name} ${n++}`).digest().readUInt32BE(0) / 2 ** 32)));
  return played;
}

/** Saves the balls after the first `have`, as if they had just been bowled. The next one is due after `nextIn` ms. */
export async function saveBalls(played: Played[], nextIn: number, have = 0) {
  for (const [i, { ball: b }] of played.entries()) {
    if (i < have) continue;
    await db.query(`INSERT INTO balls (match_id, seq, loop, innings, over, ball, striker, non_striker, bowler, result, runs, score, wickets) VALUES ('demo', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [i + 1, b.loop, b.innings, b.over, b.ball, b.striker, b.nonStriker, b.bowler, b.result, b.runs, b.score, b.wickets]);
  }
  await db.query(`UPDATE matches SET state = $1, last_seq = $2, next_ball_at = clock_timestamp() + $3 * interval '1 ms' WHERE id = 'demo'`, [played.at(-1)!.next, played.length, nextIn]);
}
export async function newDatabaseWith(played: Played[], nextIn: number) {
  await emptyDatabase();
  await applySchema();
  await ensureDemoMatch();
  await saveBalls(played, nextIn);
}
/** The server that is waiting bowls its next ball now. */
export const bowlNow = () => db.query('UPDATE matches SET next_ball_at = clock_timestamp()');
