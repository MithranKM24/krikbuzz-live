import { emptyDatabase, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocketServer, type WebSocket as Socket } from 'ws';
import { db, feedDb } from '../server/src/db.ts';
import { followMatch, type Feed } from '../web/src/feed.ts';

// These run the same code as the web page.

/** Follows a match and remembers every ball in the order it was shown, and every status. */
function follow(origin: string, silenceMs?: number) {
  const f = { feed: { balls: [], status: 'connecting' } as Feed, seqs: [] as number[], statuses: [] as string[], stop: () => {}, until: async (what: string, ok: () => boolean) => {
    for (const end = Date.now() + 10_000; !ok(); await sleep(10)) if (Date.now() > end) throw new Error(`never happened: ${what}. Last: ${f.feed.status}, ball ${f.seqs.at(-1)}`);
  } };
  let newest = 0;
  f.stop = followMatch(origin, (feed) => {
    f.feed = feed;
    if (f.statuses.at(-1) !== feed.status) f.statuses.push(feed.status);
    // The screen keeps only the current match, so collect what is new each time. A repeat would show up as a wrong order.
    const fresh = feed.balls.map((b) => b.seq).filter((n) => n > newest);
    f.seqs.push(...fresh);
    newest = Math.max(newest, ...fresh);
    assert.deepEqual(feed.balls.map((b) => b.seq), feed.balls.map((_, i) => feed.balls[0]!.seq + i), 'the screen has a gap or a repeat');
  }, silenceMs);
  return f;
}
const noGaps = (seqs: number[]) => assert.deepEqual(seqs, seqs.map((_, i) => seqs[0]! + i));

test('real server: killed twice while balls keep coming, and every missed ball is replayed once', { timeout: 40_000 }, async () => {
  await emptyDatabase();
  const ball = { BALL_MS: '100' };
  let main = await startServer(ball);
  const PORT = String(main.port);
  const other = await startServer(ball); // keeps the match going while the main server is down
  const page = follow(`http://localhost:${PORT}`);
  try {
    await page.until('live', () => page.feed.status === 'live' && page.seqs.length > 5);
    for (let i = 0; i < 2; i++) {
      await main.kill('SIGKILL');
      const before = page.seqs.at(-1)!;
      await page.until('reconnecting', () => page.feed.status === 'reconnecting');
      await sleep(800);
      const { rows } = await db.query('SELECT last_seq FROM matches');
      assert.ok(rows[0].last_seq >= before + 5, 'balls were missed while the server was down');
      main = await startServer({ ...ball, PORT });
      await page.until('live again', () => page.feed.status === 'live' && page.seqs.at(-1)! > rows[0].last_seq + 3);
    }
    assert.equal(page.seqs[0], 1);
    noGaps(page.seqs);
  } finally {
    page.stop();
    await Promise.all([main.kill(), other.kill()]);
    await Promise.all([db.end(), feedDb.end()]);
  }
});

/** A server that does exactly what each test tells it to. */
async function fakeServer(onConnect: (send: (...seqs: number[]) => void, since: number, visit: number, ws: Socket) => void) {
  const match = { status: 'live', firstSeq: 1, lastSeq: 0 };
  const since: number[] = [];
  const http = createServer((_req, res) => void res.setHeader('content-type', 'application/json').end(JSON.stringify({ matches: [match] })));
  const wss = new WebSocketServer({ server: http });
  wss.on('connection', (ws, req) => {
    const from = Number(new URL(req.url!, 'http://x').searchParams.get('since'));
    since.push(from);
    const send = (...seqs: number[]) => seqs.forEach((seq) => {
      match.lastSeq = Math.max(match.lastSeq, seq);
      ws.send(JSON.stringify({ type: 'ball', seq, match: 1, innings: 1, over: 1, ball: 1, result: '0', runs: 0 }));
    });
    onConnect(send, from, since.length, ws);
  });
  await new Promise<void>((r) => http.listen(0, r));
  return { match, since, origin: `http://localhost:${(http.address() as AddressInfo).port}`, close: () => { wss.clients.forEach((c) => c.terminate()); http.closeAllConnections(); http.close(); } };
}

test('a skipped, repeated or silent feed makes the page ask again from its last good ball', { timeout: 20_000 }, async () => {
  const server = await fakeServer((send, since, visit) => {
    if (visit === 1) send(1, 2, 4); // skips 3
    else if (visit === 2) send(since + 1, since + 1); // repeats
    else if (visit === 3) send(since + 1); // then goes silent, with the connection still open
    else send(since + 1, since + 2);
  });
  const page = follow(server.origin, 300);
  await page.until('ball 6', () => page.seqs.at(-1)! >= 6);
  page.stop();
  server.close();
  assert.deepEqual(server.since.slice(0, 4), [0, 2, 3, 4]);
  assert.deepEqual(page.seqs.slice(0, 6), [1, 2, 3, 4, 5, 6]);
});

test('before the match starts the page says so, and starts by itself', { timeout: 20_000 }, async () => {
  let bowlNow = (..._seqs: number[]) => {};
  const server = await fakeServer((send) => { bowlNow = send; });
  server.match.status = 'upcoming';
  const page = follow(server.origin, 200);
  await page.until('upcoming', () => page.feed.status === 'upcoming');
  await sleep(1_500); // long enough to look again, which must not be shown as a lost connection
  assert.ok(server.since.length > 1);
  assert.deepEqual(page.statuses, ['upcoming']);
  bowlNow(1);
  await page.until('live', () => page.feed.status === 'live');
  assert.deepEqual(page.seqs, [1]);
  page.stop();
  server.close();
});

test('a paused match shows its earlier balls, and a server that is down is reported as down', { timeout: 20_000 }, async () => {
  const server = await fakeServer((send, since) => { if (since === 0) send(1, 2, 3); });
  Object.assign(server.match, { status: 'paused', lastSeq: 3 });
  const page = follow(server.origin);
  await page.until('three balls', () => page.seqs.length === 3);
  assert.equal(page.feed.status, 'paused');
  server.close();
  await page.until('reconnecting', () => page.feed.status === 'reconnecting');
  assert.equal(page.feed.balls.length, 3); // the balls stay on the screen
  page.stop();

  const nobody = follow(server.origin);
  await nobody.until('reconnecting', () => nobody.feed.status === 'reconnecting');
  assert.equal(nobody.feed.balls.length, 0);
  nobody.stop();
});
