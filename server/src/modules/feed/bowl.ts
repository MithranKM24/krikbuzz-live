import { createHmac } from 'node:crypto';
import { bowl, newMatch, openOver, pickResult, pointsFor, BUCKETS, type State } from '../../../../shared/cricket.ts';
import { config } from '../../config.ts';
import { db, feedDb, tx, type Client } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { linesReady, nextLineId } from '../ai/lines.ts';

/** 0 to 1, fixed by the secret and the ball's position, so it cannot be guessed but tests can repeat it. */
export const roll = (secret: string, loop: number, delivery: number) =>
  createHmac('sha256', secret).update(`${loop}:${delivery}`).digest().readUInt32BE(0) / 2 ** 32;

export async function ensureDemoMatch() {
  const state = newMatch(1);
  const open = openOver(state);
  await db.query(
    `INSERT INTO matches (id, state, open_loop, open_innings, open_over) VALUES ('demo', $1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [state, open.loop, open.innings, open.over],
  );
}

/**
 * Bowls the next ball if one is due. Must run in a transaction: everything here commits together.
 * The row lock is the whole concurrency story. A second server waits for it, then finds
 * next_ball_at has moved and does nothing. A prediction waits for it, then finds the over closed.
 */
export async function bowlDue(c: Client, matchId: string, manual = false): Promise<number | null> {
  const { rows } = await c.query<{ last_seq: number; state: State }>(
    `SELECT last_seq, state FROM matches WHERE id = $1 AND ${manual ? "(last_ball_at IS NULL OR last_ball_at <= now() - interval '1 second')" : 'next_ball_at <= now()'}
     FOR NO KEY UPDATE`,
    [matchId],
  );
  if (!rows[0]) return null;
  const { state } = rows[0];
  const seq = rows[0].last_seq + 1;
  const { ball: b, next, finished, inningsOver } = bowl(state, pickResult(roll(config.MATCH_SECRET, state.loop, state.delivery)));

  await c.query(
    `INSERT INTO balls (match_id, seq, loop, innings, over, ball, striker, non_striker, bowler, result, runs, score, wickets, line_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [matchId, seq, b.loop, b.innings, b.over, b.ball, b.striker, b.nonStriker, b.bowler, b.result, b.runs, b.score, b.wickets, nextLineId(b)],
  );
  if (finished) {
    const points = BUCKETS.map((bucket) => pointsFor(bucket, finished.runs));
    await c.query(
      `UPDATE predictions SET status = 'scored', points = ($5::int[])[array_position($6::text[], bucket)]
       WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over = $4 AND status = 'pending'`,
      [matchId, finished.loop, finished.innings, finished.over, points, BUCKETS],
    );
  }
  if (inningsOver) {
    await c.query(
      `UPDATE predictions SET status = 'void' WHERE match_id = $1 AND loop = $2 AND innings = $3 AND over > $4 AND status = 'pending'`,
      [matchId, b.loop, b.innings, b.over],
    );
  }
  const open = openOver(next);
  await c.query(
    `UPDATE matches SET last_seq = $2, state = $3, open_loop = $4, open_innings = $5, open_over = $6,
       last_ball_at = clock_timestamp(), next_ball_at = clock_timestamp() + $7 * interval '1 millisecond' WHERE id = $1`,
    [matchId, seq, next, open.loop, open.innings, open.over, config.BALL_MS],
  );
  return seq;
}

// shortcut: counted in this process only, so a restart resets it. Fine while one admin exists.
let simulated = { day: '', count: 0 };
export async function simulate(matchId: string) {
  const day = new Date().toISOString().slice(0, 10);
  if (simulated.day !== day) simulated = { day, count: 0 };
  if (simulated.count >= 2_000) throw new HttpError(429, 'Daily limit reached');
  if (!linesReady()) throw new HttpError(409, 'The match has not started yet');
  const seq = await tx(db, (c) => bowlDue(c, matchId, true));
  if (seq === null) throw new HttpError(429, 'One ball a second at most');
  simulated.count++;
  return seq;
}

let timer: NodeJS.Timeout | undefined;
let running: Promise<unknown> = Promise.resolve();
let stopped = false;

export function startFeed() {
  const tick = async () => {
    try {
      if (linesReady()) await tx(feedDb, (c) => bowlDue(c, 'demo'));
    } catch (e) {
      console.error('ball not bowled, trying again:', (e as Error).message);
    }
    if (!stopped) timer = setTimeout(run, Math.min(200, config.BALL_MS));
  };
  const run = () => void (running = tick());
  run();
}
/** Waits for a ball in progress, so a deploy never cuts one off. */
export async function stopFeed() {
  stopped = true;
  clearTimeout(timer);
  await running;
}
