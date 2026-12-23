import { pipeline } from 'node:stream/promises';
import { Router, type RequestHandler } from 'express';
import { TEAMS, type State } from '../../../../shared/cricket.ts';
import { db } from '../../db.ts';
import { HttpError } from '../../http.ts';
import { requireAdmin } from '../auth/auth.ts';
import { coverage, linesReady } from '../ai/lines.ts';
import { simulate } from '../feed/bowl.ts';
import { history, parseSince } from '../feed/hub.ts';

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
      status: linesReady() ? 'live' : m.last_seq ? 'paused' : 'upcoming', // no balls are bowled until every one can have an AI line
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

/** Streamed, because the full history grows to over a million balls. */
matches.get('/:id/balls', matchExists, async (req, res) => {
  const since = parseSince(req.query.since);
  if (since === null) throw new HttpError(400, 'since must be a whole number, 0 or more');
  async function* json() {
    yield '{"balls":[';
    let comma = '';
    for await (const balls of history(since ?? 0)) {
      yield comma + balls.join(',');
      comma = ',';
    }
    yield ']}';
  }
  res.type('json');
  await pipeline(json, res).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('ball history cut short:', e.message); // that code means the reader left
  });
});

/** How much of the commentary is really AI, in the current match and across every possible ball. */
matches.get('/:id/ai-coverage', matchExists, async (req, res) => {
  const { rows } = await db.query(
    `SELECT count(*)::int AS balls, count(line_id)::int AS "withAiLine" FROM balls b JOIN matches m ON m.id = b.match_id
     WHERE m.id = $1 AND b.seq > m.last_seq - (m.state->>'delivery')::int`,
    [req.params.id],
  );
  res.json({ currentMatch: rows[0], ...coverage() });
});

matches.post('/:id/simulate', requireAdmin, matchExists, async (req, res) => {
  res.json({ seq: await simulate(req.params.id) });
});
