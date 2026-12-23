import { Router } from 'express';
import { z } from 'zod';
import type { ChatMessage } from '../../../../shared/cricket.ts';
import { db } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { moderate } from '../ai/moderate.ts';
import { requireUser } from '../auth/auth.ts';
import { broadcast } from '../feed/hub.ts';
import { matchExists } from '../matches/matches.ts';
import { hasBlockedWord } from './words.ts';

const body = z.object({ text: z.string().trim().min(1).max(300) });

const DAY = 24 * 60 * 60_000;
// shortcut: counted in this process only, move to Postgres if the app ever runs as several servers.
const sent = new Map<number, number[]>();
/** Counted when a message arrives, so a slow AI check cannot let more through. Returns a way to give the turn back. */
function takeTurn(userId: number) {
  const now = Date.now();
  const times = (sent.get(userId) ?? []).filter((t) => t > now - DAY);
  if (times.filter((t) => t > now - 10_000).length >= 5) throw new HttpError(429, 'Slow down. You can send 5 messages every 10 seconds');
  // The free AI plan checks about 300 messages a day in all, so one fan cannot use them up.
  if (times.length >= 60) throw new HttpError(429, 'You have sent 60 messages today, which is the limit');
  sent.set(userId, [...times, now]);
  return () => sent.get(userId)!.splice(sent.get(userId)!.indexOf(now), 1);
}

const COLUMNS = `c.id, c.user_id AS "userId", u.name, c.text, floor(extract(epoch FROM c.created_at) * 1000)::float8 AS at`;

export const chat = Router();

/** The latest messages, oldest first. */
chat.get('/:id/chat', matchExists, async (req, res) => {
  const { rows } = await db.query<ChatMessage>(
    `SELECT ${COLUMNS} FROM chat_messages c JOIN users u ON u.id = c.user_id WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT 50`,
    [req.params.id],
  );
  res.json({ messages: rows.reverse() });
});

const ABUSE = 'Not posted: this message looks abusive';
chat.post('/:id/chat', requireUser, matchExists, async (req, res) => {
  const { text } = body.parse(req.body);
  if (hasBlockedWord(text)) throw new HttpError(422, ABUSE);
  const giveBack = takeTurn(res.locals.userId);
  const checked = await moderate(text);
  if (!checked) {
    giveBack();
    throw new HttpError(503, 'Messages cannot be checked right now, so yours was not posted. Try again soon');
  }
  if (checked.verdict === 'block') throw new HttpError(422, ABUSE);
  const { rows } = await db.query<ChatMessage>(
    `WITH c AS (INSERT INTO chat_messages (match_id, user_id, text, moderated_by) SELECT $1, id, $3, $4 FROM users WHERE id = $2 RETURNING *)
     SELECT ${COLUMNS} FROM c JOIN users u ON u.id = c.user_id`,
    [req.params.id, res.locals.userId, text, checked.model],
  );
  if (!rows[0]) throw new HttpError(401, 'Log in again');
  // Only after it is saved. Asking for "messages after id N" instead would lose one of two sent at the same moment,
  // because the higher id can be saved first. shortcut: reaches this server's viewers only, Redis (planned, G1) would tell the others.
  broadcast({ type: 'chat', ...rows[0] });
  res.status(201).json({ message: rows[0] });
});
