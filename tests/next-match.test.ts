import { startServer } from './setup.ts';
import { bowlNow, newDatabaseWith, playMatches, saveBalls } from './seeded.ts';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { LiveBall } from '../shared/cricket.ts';
import { db, feedDb } from '../server/src/db.ts';
import { followMatch, type Feed } from '../web/src/feed.ts';
import { bothInnings, scoreboard } from '../web/src/view.ts';

// From the last ball of a match to the first ball of the next one, with a real server and the code of the page.

const NEVER = 3_600_000; // the match stands still until bowlNow()
const played = playMatches('next match', 3);
const ends = [1, 2, 3].map((loop) => played.findIndex((p) => p.ball.loop === loop && p.next.loop > loop) + 1) as [number, number, number];
const seqs = (balls: LiveBall[]) => [balls[0]?.seq, balls.at(-1)?.seq, balls.length];
const whole = (from: number, to: number) => [from + 1, to, to - from];

/** Follows the match and remembers every different set of balls that was on the screen. */
function watch(port: number | string) {
  const page = { feed: { balls: [], status: 'connecting' } as Feed, shown: [] as LiveBall[][], stop: () => {}, until: async (what: string, ok: () => boolean) => {
    for (const end = Date.now() + 15_000; !ok(); await sleep(10)) if (Date.now() > end) throw new Error(`never happened: ${what}. Last: ${page.feed.status}, balls ${seqs(page.feed.balls)}`);
  } };
  page.stop = followMatch(`http://localhost:${port}`, (feed) => {
    if (feed.balls !== page.shown.at(-1) && (feed.balls.length || page.shown.length)) page.shown.push(feed.balls);
    page.feed = feed;
    // Whatever is on the screen is one match, from its first ball, with no gap. A stale ball would break this.
    assert.deepEqual(feed.balls.map((b) => [b.seq, b.match]), feed.balls.map((_, i) => [feed.balls[0]!.seq + i, feed.balls[0]!.match]));
    if (feed.balls.length) assert.deepEqual([feed.balls[0]!.innings, feed.balls[0]!.over, feed.balls[0]!.ball <= 1], [1, 1, true]);
  });
  return page;
}
const newest = (page: { feed: Feed }) => page.feed.balls.at(-1)?.seq ?? 0;
/** The match on the screen is finished, and both the scoreboard and the scorecard say so. */
function finished(balls: LiveBall[], from: number, to: number) {
  assert.deepEqual(seqs(balls), whole(from, to));
  assert.match(scoreboard(balls).chase!, /win|tied/);
  assert.ok(bothInnings(balls).every((i) => i.over && i.balls.length));
  const { score, wickets } = played[to - 1]!.ball;
  assert.deepEqual([bothInnings(balls)[1]!.card.score, bothInnings(balls)[1]!.card.wickets], [score, wickets]);
}
/** The next match, and nothing in it from the one before. */
function justBegun(balls: LiveBall[], after: number) {
  assert.deepEqual(seqs(balls), whole(after, after + 1));
  const [first, second] = bothInnings(balls);
  assert.deepEqual([first!.card.score, first!.balls.length, second!.balls.length], [balls[0]!.score, 1, 0]);
  assert.equal(scoreboard(balls).firstInnings, undefined);
  assert.equal(scoreboard(balls).chase, null);
}
after(() => Promise.all([db.end(), feedDb.end()]));

test('watching: the finished match stays through the wait, and the first ball of the next one replaces all of it', { timeout: 30_000 }, async () => {
  await newDatabaseWith(played.slice(0, ends[1] - 1), NEVER);
  const server = await startServer({ BALL_MS: String(NEVER) });
  const page = watch(server.port);
  try {
    await page.until('the match without its last ball', () => newest(page) === ends[1] - 1);
    await saveBalls(played.slice(0, ends[1]), NEVER, ends[1] - 1);
    await page.until('the last ball', () => newest(page) === ends[1]);
    finished(page.feed.balls, ends[0], ends[1]);
    await sleep(2_300); // as long as the real wait
    finished(page.feed.balls, ends[0], ends[1]);
    await bowlNow();
    await page.until('the next match', () => newest(page) === ends[1] + 1);
    justBegun(page.feed.balls, ends[1]);
    assert.ok(page.shown.every((balls) => balls.length), 'the screen was empty');
    finished(page.shown.at(-2)!, ends[0], ends[1]); // nothing came between the two
  } finally {
    page.stop();
    await server.kill();
  }
});

test('opened or refreshed between two matches: the finished one is there, then the next one replaces it', { timeout: 30_000 }, async () => {
  await newDatabaseWith(played.slice(0, ends[1]), NEVER);
  const server = await startServer({ BALL_MS: String(NEVER) });
  const page = watch(server.port);
  try {
    await page.until('the finished match', () => page.feed.status === 'live' && newest(page) === ends[1]);
    finished(page.feed.balls, ends[0], ends[1]);
    await bowlNow();
    await page.until('the next match', () => newest(page) === ends[1] + 1);
    justBegun(page.feed.balls, ends[1]);
    assert.ok(page.shown.every((balls) => balls.length && balls[0]!.match >= 2), 'the screen was empty, or showed the match before');
  } finally {
    page.stop();
    await server.kill();
  }
});

test('reconnecting between two matches: the last balls that were missed are filled in, and the screen is never empty', { timeout: 30_000 }, async () => {
  await newDatabaseWith(played.slice(0, ends[1] - 5), NEVER);
  let server = await startServer({ BALL_MS: String(NEVER) });
  const page = watch(server.port);
  try {
    await page.until('the match without its last five balls', () => newest(page) === ends[1] - 5);
    await server.kill();
    await page.until('reconnecting', () => page.feed.status === 'reconnecting');
    await saveBalls(played.slice(0, ends[1]), NEVER, ends[1] - 5);
    server = await startServer({ BALL_MS: String(NEVER), PORT: String(server.port) });
    await page.until('the finished match', () => page.feed.status === 'live' && newest(page) === ends[1]);
    finished(page.feed.balls, ends[0], ends[1]);
    await bowlNow();
    await page.until('the next match', () => newest(page) === ends[1] + 1);
    justBegun(page.feed.balls, ends[1]);
    assert.ok(page.shown.every((balls) => balls.length), 'the screen was empty');
  } finally {
    page.stop();
    await server.kill();
  }
});

test('reconnecting after the next match began: the old one stays until the new one is there, and nothing of it is left', { timeout: 30_000 }, async () => {
  await newDatabaseWith(played.slice(0, ends[1] - 5), NEVER);
  let server = await startServer({ BALL_MS: String(NEVER) });
  const page = watch(server.port);
  try {
    await page.until('the match without its last five balls', () => newest(page) === ends[1] - 5);
    await server.kill();
    await page.until('reconnecting', () => page.feed.status === 'reconnecting');
    await saveBalls(played.slice(0, ends[1] + 1), NEVER, ends[1] - 5);
    server = await startServer({ BALL_MS: String(NEVER), PORT: String(server.port) });
    await page.until('the next match', () => page.feed.status === 'live' && newest(page) === ends[1] + 1);
    justBegun(page.feed.balls, ends[1]);
    assert.ok(page.shown.every((balls) => balls.length), 'the screen was empty');
  } finally {
    page.stop();
    await server.kill();
  }
});

test('a server that started over with an empty database: its first match does not mix with the one on the screen', { timeout: 30_000 }, async () => {
  await newDatabaseWith(played.slice(0, 100), NEVER);
  let server = await startServer({ BALL_MS: String(NEVER) });
  const page = watch(server.port);
  try {
    await page.until('100 balls', () => newest(page) === 100);
    await server.kill();
    await newDatabaseWith(playMatches('another').slice(0, 5), NEVER);
    server = await startServer({ BALL_MS: String(NEVER), PORT: String(server.port) });
    await page.until('five balls', () => page.feed.status === 'live' && newest(page) === 5);
    assert.deepEqual(seqs(page.feed.balls), [1, 5, 5]);
  } finally {
    page.stop();
    await server.kill();
  }
});
