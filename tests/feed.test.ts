import { emptyDatabase, env, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { newMatch } from '../shared/cricket.ts';
import { applySchema, db, feedDb } from '../server/src/db.ts';

const OLD = 7_200; // more than the server keeps in memory, so replay has to read pages from the database
let a: Awaited<ReturnType<typeof startServer>>;
let b: typeof a;

before(async () => {
  await emptyDatabase();
  await applySchema();
  await db.query(`INSERT INTO matches (id, last_seq, state, open_loop, open_innings, open_over) VALUES ('demo', $1, $2, 2, 1, 1)`, [OLD, newMatch(2)]);
  await db.query(
    `INSERT INTO balls (match_id, seq, loop, innings, over, ball, striker, non_striker, bowler, result, runs, score, wickets, text)
     SELECT 'demo', n, 1, 1, 1, 1, 0, 1, 0, '1', 1, 1, 0, 'saved words ' || n FROM generate_series(1, $1::int) n`, [OLD]);
  [a, b] = await Promise.all([startServer(), startServer()]); // two servers, one database, no Redis
});
after(async () => {
  await Promise.all([a.kill('SIGTERM'), b.kill('SIGTERM')]);
  await Promise.all([db.end(), feedDb.end()]);
});

/** With `cutAt`, the connection drops the moment that ball arrives. */
function watch(port: number, query: string, cutAt = Infinity) {
  const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=demo${query}`);
  const seqs: number[] = [];
  const late: number[] = [];
  ws.on('message', (m) => {
    if (seqs.at(-1)! >= cutAt) return;
    const ball = JSON.parse(String(m));
    assert.equal(ball.type, 'ball');
    if (ball.seq <= OLD) assert.equal(ball.text, `saved words ${ball.seq}`);
    seqs.push(ball.seq);
    late.push(Date.now() - ball.at);
    if (ball.seq >= cutAt) ws.terminate();
  });
  return { ws, seqs, late, until: async (n: number) => {
    for (const end = Date.now() + 10_000; !(seqs.at(-1)! >= n); await sleep(10)) if (Date.now() > end) throw new Error(`ball ${n} never came, last was ${seqs.at(-1)}`);
  } };
}
const inOrderFrom = (seqs: number[], start: number) => assert.deepEqual(seqs, seqs.map((_, i) => start + i));
const newest = async () => (await db.query(`SELECT last_seq FROM matches`)).rows[0].last_seq as number;
const limit = { timeout: 20_000 };

test('since=0 replays every ball from the first, then carries on live', limit, async () => {
  const v = watch(a.port, '&since=0');
  await v.until(OLD + 50);
  inOrderFrom(v.seqs, 1);
  v.ws.close();
});

test('a viewer cut off several times gets every missed ball once, even from the other server', limit, async () => {
  const seqs: number[] = [];
  let since = OLD - 6_000; // starts in old pages and ends live
  for (let i = 0; i < 6; i++) {
    const cutAt = since + (i < 4 ? 1_490 : 60);
    const v = watch(i % 2 ? b.port : a.port, `&since=${since}`, cutAt);
    await v.until(cutAt);
    seqs.push(...v.seqs);
    since = seqs.at(-1)!;
    await sleep(60);
  }
  inOrderFrom(seqs, OLD - 6_000 + 1);
});

test('without since, a viewer gets only new balls, within a second on both servers', limit, async () => {
  const from = await newest();
  const both = [watch(a.port, ''), watch(b.port, '')];
  await Promise.all(both.map((v) => v.until(from + 80)));
  for (const v of both) {
    assert.ok(v.seqs[0]! > from - 50); // a server reads new balls five times a second, so it can be a few behind
    inOrderFrom(v.seqs, v.seqs[0]!);
    assert.ok(Math.max(...v.late) < 1_000, `slowest ball took ${Math.max(...v.late)} ms`);
    v.ws.close();
  }
});

test('a viewer that stops reading for a while still gets everything in order', limit, async () => {
  const v = watch(a.port, '&since=0');
  await once(v.ws, 'open');
  v.ws.pause();
  await sleep(500);
  v.ws.resume();
  await v.until(OLD + 1);
  inOrderFrom(v.seqs, 1);
  v.ws.close();
});

test('GET /balls returns every ball after since', limit, async () => {
  const get = async (q: string) => { const r = await fetch(`http://localhost:${a.port}/api/matches/demo/balls${q}`); return { status: r.status, body: await r.json() }; };
  const all = await get('?since=0');
  assert.ok(all.body.balls.length > OLD);
  inOrderFrom(all.body.balls.map((x: any) => x.seq), 1);
  assert.ok(all.body.balls.slice(0, OLD).every((x: any) => x.text === `saved words ${x.seq}` && !x.ai));
  assert.equal((await get('?since=7000')).body.balls[0].seq, 7001);
  assert.deepEqual(await get('?since=99999999'), { status: 200, body: { balls: [] } });
  for (const bad of ['?since=-1', '?since=abc', '?since=1.5', '?since=']) assert.equal((await get(bad)).status, 400, bad);
  assert.equal((await fetch(`http://localhost:${a.port}/api/matches/nope/balls`)).status, 404);
});

test('a reader who leaves in the middle of a download does no harm', limit, async () => {
  for (let i = 0; i < 5; i++) {
    const stop = new AbortController();
    const r = await fetch(`http://localhost:${a.port}/api/matches/demo/balls?since=0`, { signal: stop.signal });
    await r.body!.getReader().read();
    stop.abort();
  }
});

test('wrong WebSocket addresses are refused and the server carries on', limit, async () => {
  const status = async (path: string) => { const [, res] = await once(new WebSocket(`ws://localhost:${a.port}${path}`).on('error', () => {}), 'unexpected-response'); return res.statusCode; };
  assert.equal(await status('/ws?matchId=nope'), 404);
  assert.equal(await status('/other?matchId=demo'), 404);
  assert.equal(await status('/ws?matchId=demo&since=-1'), 400);
  const big = watch(a.port, '');
  await once(big.ws, 'open');
  big.ws.send('x'.repeat(2_000));
  assert.equal((await once(big.ws, 'close'))[0], 1009);
  assert.equal((await fetch(`http://localhost:${a.port}/api/health`)).status, 200);
  assert.equal(a.errors() + b.errors(), '');
  assert.equal(env.GROQ_API_KEY, '');
});
