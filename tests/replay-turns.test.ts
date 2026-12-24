import { emptyDatabase } from './setup.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { ensureDemoMatch } from '../server/src/modules/feed/bowl.ts';
import { startHub, stopHub } from '../server/src/modules/feed/hub.ts';

after(async () => { await stopHub(); await Promise.all([db.end(), feedDb.end()]); });

test('people replaying take turns: the server never sends more than one page before it can do other work', async () => {
  await emptyDatabase();
  await applySchema();
  await ensureDemoMatch();
  const balls = 7_000; // the oldest come from the database, the newest 5,000 from memory
  await db.query(
    `INSERT INTO balls (match_id, seq, loop, innings, over, ball, striker, non_striker, bowler, result, runs, score, wickets)
     SELECT 'demo', n, 1, 1, 1, 1, 0, 1, 0, '1', 1, 1, 0 FROM generate_series(1, $1::int) n`, [balls]);
  await db.query('UPDATE matches SET last_seq = $1', [balls]);
  const server = createServer().listen(0);
  await startHub(server);

  // Counts sends between two passes of the event loop.
  let sent = 0, most = 0, counting = true;
  const real = WebSocket.prototype.send;
  WebSocket.prototype.send = function (this: WebSocket, ...a: unknown[]) { sent++; return (real as (...x: unknown[]) => void).apply(this, a); } as typeof real;
  const pass = () => { most = Math.max(most, sent); sent = 0; if (counting) setImmediate(pass); };
  pass();

  await Promise.all(Array.from({ length: 20 }, (_, i) => new Promise<void>((done, fail) => {
    let seq = i * 7; // not everyone starts at the start of a page
    const ws = new WebSocket(`ws://localhost:${(server.address() as AddressInfo).port}/ws?matchId=demo&since=${seq}`);
    ws.on('message', (d) => {
      const got = JSON.parse(String(d)).seq;
      if (got !== ++seq) fail(new Error(`expected ball ${seq}, got ${got}`));
      if (seq === balls) { ws.close(); done(); }
    });
    ws.on('error', fail);
  })));
  counting = false;
  WebSocket.prototype.send = real;
  server.close();
  console.log(`at most ${most} balls sent in one pass`);
  assert.ok(most <= 500, `${most} balls sent in one pass`);
});
