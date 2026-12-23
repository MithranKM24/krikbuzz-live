import { emptyDatabase, post, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { applySchema, db, feedDb } from '../server/src/db.ts';

let a: Awaited<ReturnType<typeof startServer>>;
let b: typeof a;
before(async () => {
  await emptyDatabase();
  await applySchema();
  [a, b] = await Promise.all([startServer({ BALL_MS: '60' }), startServer({ BALL_MS: '60' })]); // two servers, one database
});
after(async () => { await Promise.all([a.kill('SIGTERM'), b.kill('SIGTERM'), db.end(), feedDb.end()]); });

const url = (s: typeof a, path: string) => `http://localhost:${s.port}/api${path}`;
const get = async (s: typeof a, path: string, token?: string): Promise<any> => (await fetch(url(s, path), token ? { headers: { authorization: `Bearer ${token}` } } : {})).json();
const join = async (name: string): Promise<any> => (await post(url(a, '/auth/signup'), { email: `${name}@example.com`, password: 'secret1', name })).json();

test('points reach the leaderboard live on every server, and balls keep their own numbers', { timeout: 30_000 }, async () => {
  assert.deepEqual((await get(a, '/matches/demo/leaderboard')).leaderboard, []);
  const fans = await Promise.all(['ann', 'bob', 'cat'].map(join));
  const buckets = ['0-5', '6-10', '11+'];

  const seen = [a, b].map((s) => {
    const ws = new WebSocket(`ws://localhost:${s.port}/ws?matchId=demo&since=0`);
    const got = { seqs: [] as number[], bowled: new Map<number, number>(), boards: [] as any[] };
    ws.on('message', (m) => {
      const x = JSON.parse(String(m));
      if (x.type === 'ball') { got.seqs.push(x.seq); got.bowled.set(x.seq, x.at); }
      else { assert.equal(x.type, 'leaderboard'); assert.ok(!('seq' in x)); got.boards.push({ ...x, came: Date.now() }); }
    });
    return got;
  });

  // Each fan always picks the same range, so every finished over gives somebody 10 points.
  for (const end = Date.now() + 9_000; Date.now() < end; await sleep(100)) {
    const { innings, over } = (await get(a, '/matches')).matches[0].predict;
    await Promise.all(fans.map((f, i) => post(url(i % 2 ? b : a, '/matches/demo/predictions'), { innings, over, bucket: buckets[i] }, f.token)));
  }
  await Promise.all([a.kill('SIGTERM'), b.kill('SIGTERM')]);

  // The truth after any ball, worked out from the balls themselves: only overs that had ended by then count.
  const truth = async (afterBall: number) => (await db.query(`
    SELECT u.name, sum(CASE WHEN g = r THEN 10 WHEN abs(g - r) = 1 THEN 3 ELSE 0 END)::int AS points, count(*) FILTER (WHERE g = r)::int AS correct
    FROM (SELECT p.user_id, array_position(ARRAY['0-5','6-10','11+'], p.bucket) AS g,
                 CASE WHEN o.runs <= 5 THEN 1 WHEN o.runs <= 10 THEN 2 ELSE 3 END AS r
          FROM predictions p JOIN (SELECT loop, innings, over, sum(runs) AS runs, max(seq) AS ended FROM balls GROUP BY 1, 2, 3) o USING (loop, innings, over)
          WHERE p.status = 'scored' AND o.ended <= $1) x JOIN users u ON u.id = x.user_id
    GROUP BY u.id HAVING sum(CASE WHEN g = r THEN 10 WHEN abs(g - r) = 1 THEN 3 ELSE 0 END) > 0 ORDER BY points DESC, correct DESC, u.id`, [afterBall])).rows;
  for (const s of seen) {
    assert.deepEqual(s.seqs, s.seqs.map((_, i) => i + 1));
    assert.ok(s.boards.length >= 5, `only ${s.boards.length} leaderboards`);
    for (const [i, board] of s.boards.entries()) {
      assert.ok(!i || board.afterBall > s.boards[i - 1].afterBall);
      const withPoints = board.leaderboard.filter((x: any) => x.points > 0).map(({ name, points, correct }: any) => ({ name, points, correct }));
      assert.deepEqual(withPoints, await truth(board.afterBall));
      if (s.bowled.has(board.afterBall)) assert.ok(board.came - s.bowled.get(board.afterBall)! < 1_000);
    }
    assert.deepEqual(Object.keys(s.boards.at(-1).leaderboard[0]).sort(), ['correct', 'name', 'points', 'rank', 'userId']); // never an email
  }
  assert.equal(a.errors() + b.errors(), '');
});

test('a fan sees their own predictions, ties share a rank, and unplayed overs do not count', { timeout: 20_000 }, async () => {
  await db.query('TRUNCATE predictions');
  const { rows: users } = await db.query('SELECT id FROM users WHERE role = \'fan\' ORDER BY name');
  await db.query(`UPDATE matches SET next_ball_at = now() + interval '1 hour'`); // no ball may land in between
  const { rows: [m] } = await db.query(`SELECT (state->>'loop')::int AS loop FROM matches`);
  const add = (user: number, loop: number, over: number, status: string, points: number) =>
    db.query(`INSERT INTO predictions (match_id, loop, innings, over, user_id, bucket, status, points) VALUES ('demo', $1, 1, $2, $3, '0-5', $4, $5)`, [loop, over, users[user].id, status, points]);
  await add(0, m.loop, 1, 'scored', 10);
  await add(1, m.loop, 1, 'scored', 10);
  await add(2, m.loop, 1, 'scored', 3);
  await add(2, m.loop, 20, 'void', 0);
  await add(0, m.loop + 1, 1, 'pending', 0);
  if (m.loop > 1) await add(0, m.loop - 1, 5, 'scored', 0);
  a = await startServer({ BALL_MS: '60000' });
  assert.deepEqual((await get(a, '/matches/demo/leaderboard')).leaderboard.map((x: any) => [x.rank, x.points]), [[1, 10], [1, 10], [3, 3]]);
  const { token } = (await (await post(url(a, '/auth/login'), { email: 'ann@example.com', password: 'secret1' })).json()) as any;
  assert.deepEqual((await get(a, '/matches/demo/predictions', token)).predictions.map((p: any) => [p.match - m.loop, p.status]), [[1, 'pending'], [0, 'scored']]);
  assert.equal((await fetch(url(a, '/matches/demo/predictions'))).status, 401);
  assert.equal((await fetch(url(a, '/matches/nope/leaderboard'))).status, 404);
});
