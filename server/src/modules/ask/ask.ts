import { Router } from 'express';
import { z } from 'zod';
import type { Ball, State } from '../../../../shared/cricket.ts';
import { db } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { Limiter } from '../../limiter.ts';
import { visitorKey } from '../../visitor.ts';
import { userIfLoggedIn } from '../auth/auth.ts';
import { answer, partialAnswer, type Snapshot } from './answer.ts';
import { choose } from './choose.ts';
import { cannotAnswer, language, sameQuestion, understand, type Reading } from './question.ts';

const body = z.object({ question: z.string().max(200).refine((q) => sameQuestion(q) !== '', 'Ask a question') });

// Only against abuse, because an answer costs one short query. Many people can share an address, so it may ask more than one user may.
export const byAddress = new Limiter(300, 60_000);
export const byUser = new Limiter(60, 60_000);

/** One read of one moment. A match has at most about 260 balls, and 400 always reach back to its start. */
export async function snapshot(matchId: string): Promise<Snapshot & { seq: number }> {
  const { rows } = await db.query<{ state: State; seq: number | null } & Ball>(
    `SELECT m.state, b.* FROM matches m LEFT JOIN LATERAL (
       SELECT seq, loop, innings, over, ball, striker, non_striker AS "nonStriker", bowler, result, runs, score, wickets
       FROM balls WHERE match_id = m.id ORDER BY seq DESC LIMIT 400) b ON true
     WHERE m.id = $1 ORDER BY b.seq`,
    [matchId],
  );
  const last = rows.at(-1);
  if (!last) throw new HttpError(404, 'No such match');
  if (last.seq === null) return { state: last.state, balls: [], seq: 0 };
  return { state: last.state, balls: rows.filter((b) => b.loop === last.loop), seq: last.seq };
}

export const ask = Router();

/** No login needed. The AI only ever chooses between meanings our code found, and our code works out every figure. */
ask.post('/:id/ask', async (req, res) => {
  const [address, userId] = [visitorKey(req), userIfLoggedIn(req)];
  if (!byAddress.take(address) || (userId !== null && !byUser.take(String(userId)))) throw new HttpError(429, 'Too many questions. Try again in a minute');
  const { question } = body.parse(req.body);
  const match = await snapshot(req.params.id); // the connection is free again before the AI is asked
  const found = understand(question);
  if ('refusal' in found) return void res.json({ answer: found.refusal });
  const { readings } = found;
  let reading: Reading | null = readings.length === 1 ? readings[0]! : null;
  if (!reading && match.balls.length) {
    const key = JSON.stringify([req.params.id, match.seq, language(question), sameQuestion(question)]);
    reading = await choose(key, question, readings, { address, userId });
  }
  if (!reading) return void res.json({ answer: partialAnswer(readings, match) });
  res.json({ answer: reading.type === 'cannot_answer' ? cannotAnswer : answer(reading, match) });
});
