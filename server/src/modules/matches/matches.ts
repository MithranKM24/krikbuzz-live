import { Router, type RequestHandler } from 'express';
import { TEAMS, type State } from '../../../../shared/cricket.ts';
import { db } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { requireAdmin } from '../auth/auth.ts';
import { simulate } from '../feed/bowl.ts';

export const matchExists: RequestHandler<{ id: string }> = async (req, _res, next) => {
  const { rowCount } = await db.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
  if (!rowCount) throw new HttpError(404, 'No such match');
  next();
};

export const matches = Router();

matches.get('/', async (_req, res) => {
  const { rows } = await db.query<{ id: string; last_seq: number; state: State; open_innings: number; open_over: number }>(
    'SELECT id, last_seq, state, open_innings, open_over FROM matches ORDER BY id',
  );
  res.json({
    matches: rows.map((m) => ({
      id: m.id,
      name: `${TEAMS[0].name} v ${TEAMS[1].name}`,
      status: 'live',
      lastSeq: m.last_seq,
      firstSeq: m.last_seq - m.state.delivery + 1, // the current match's first ball
      innings: m.state.innings,
      score: m.state.score,
      wickets: m.state.wickets,
      overs: `${m.state.over - 1}.${m.state.ball}`,
      target: m.state.target,
      predict: { innings: m.open_innings, over: m.open_over },
    })),
  });
});

matches.post('/:id/simulate', requireAdmin, matchExists, async (req, res) => {
  res.json({ seq: await simulate(req.params.id) });
});
