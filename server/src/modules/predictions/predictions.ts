import { Router } from 'express';
import { z } from 'zod';
import { BUCKETS, OVERS } from '../../../../shared/cricket.ts';
import { db, tx } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { requireUser } from '../auth/auth.ts';

const body = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(OVERS),
  bucket: z.enum(BUCKETS),
});

export const predictions = Router();

predictions.post('/:id/predictions', requireUser, async (req, res) => {
  const { innings, over, bucket } = body.parse(req.body);
  const matchId = req.params.id;
  await tx(db, async (c) => {
    // The same lock the feed takes, so the over cannot start between this check and the insert.
    const { rows } = await c.query('SELECT open_loop, open_innings, open_over FROM matches WHERE id = $1 FOR NO KEY UPDATE', [matchId]);
    if (!rows[0]) throw new HttpError(404, 'No such match');
    const { open_loop, open_innings, open_over } = rows[0];
    if (innings !== open_innings || over !== open_over)
      throw new HttpError(409, `Only innings ${open_innings}, over ${open_over} is open for predictions`);
    const { rowCount } = await c.query(
      `INSERT INTO predictions (match_id, loop, innings, over, user_id, bucket) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [matchId, open_loop, innings, over, res.locals.userId, bucket],
    );
    if (!rowCount) throw new HttpError(409, 'You have already predicted this over');
  });
  res.status(201).json({ prediction: { innings, over, bucket, status: 'pending' } });
});
