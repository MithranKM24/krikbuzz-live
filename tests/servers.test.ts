import { emptyDatabase, env, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { bowl, newMatch, pickResult } from '../shared/cricket.ts';
import { roll } from '../server/src/modules/feed/bowl.ts';

const c = new pg.Client(env.DATABASE_URL);
before(async () => { await emptyDatabase(); await c.connect(); });
after(() => c.end());

/** Every seq from 1 to the last, and every ball exactly what the secret says it should be. */
async function assertPerfectHistory() {
  const { rows } = await c.query('SELECT seq, loop, innings, over, ball, result, score, wickets FROM balls ORDER BY seq');
  let s = newMatch(1);
  rows.forEach((row, i) => {
    const { ball: b, next } = bowl(s, pickResult(roll(env.MATCH_SECRET, s.loop, s.delivery)));
    const { loop, innings, over, ball, result, score, wickets } = b;
    assert.deepEqual(row, { seq: i + 1, loop, innings, over, ball, result, score, wickets });
    s = next;
  });
  const m = (await c.query('SELECT last_seq, state FROM matches')).rows[0];
  assert.equal(m.last_seq, rows.length);
  assert.deepEqual(m.state, s);
  return rows.length;
}

test('GATE 2: two servers on one database never repeat or skip a ball', async () => {
  const servers = await Promise.all([startServer(), startServer()]);
  await sleep(Number(process.env.TWO_SERVER_MS ?? 5_000));
  await Promise.all(servers.map((s) => s.kill('SIGTERM')));
  // The primary key alone would keep history correct, but only the row lock stops the two servers colliding.
  assert.deepEqual(servers.map((s) => s.errors()), ['', '']);
  const balls = await assertPerfectHistory();
  console.log(`two servers bowled ${balls} balls`);
  assert.ok(balls > 50);
});

test('GATE 3: killing the server 20 times mid-play leaves no gap', async () => {
  const count = async () => (await c.query('SELECT last_seq FROM matches')).rows[0].last_seq as number;
  for (let i = 0; i < 20; i++) {
    const from = await count();
    const s = await startServer();
    while ((await count()) < from + 3) await sleep(2);
    await sleep(Math.random() * 25); // land anywhere in the cycle, including inside a ball
    await s.kill();
  }
  console.log(`history is perfect after 20 kills: ${await assertPerfectHistory()} balls`);
});
