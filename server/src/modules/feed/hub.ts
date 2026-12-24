import type { IncomingMessage, Server } from 'node:http';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import { batterName, bowlerName, templateLine, type LiveBall, type LiveMessage } from '../../../../shared/cricket.ts';
import { db, feedDb } from '../../db.ts';
import { leaderboard } from '../predictions/leaderboard.ts';

// Sends balls to browsers. The database is the source of truth: every server reads new balls from it, and every
// socket has one position. A socket is only ever sent the ball after its position, so nothing is missed or repeated.
// shortcut: one match ('demo'), make one log per match when there are more.

const PAGE = 500;
const KEEP = 5_000; // newest balls held in memory, which covers live viewers and short reconnects
const POLL_MS = 200;
const MAX_PER_IP = 300;

async function readBalls(pool: typeof db, after: number, limit: number): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT b.*, l.line FROM balls b LEFT JOIN commentary_lines l ON l.id = b.line_id
     WHERE b.match_id = 'demo' AND b.seq > $1 ORDER BY b.seq LIMIT $2`,
    [after, limit],
  );
  return rows.map((b, i) => {
    if (b.seq !== after + 1 + i) throw new Error(`ball ${after + 1 + i} is missing`);
    return JSON.stringify({
      type: 'ball', seq: b.seq, match: b.loop, innings: b.innings, over: b.over, ball: b.ball,
      batter: batterName(b.innings, b.striker), bowler: bowlerName(b.innings, b.bowler),
      result: b.result, runs: b.runs, score: b.score, wickets: b.wickets,
      text: b.line ?? templateLine(b), ai: b.line !== null, at: b.bowled_at.getTime(),
    } satisfies LiveBall);
  });
}

let log: string[] = []; // each ball as the exact text that is sent
let last = 0; // seq of the newest ball in the log
const first = () => last - log.length + 1;

const pages = new Map<number, Promise<string[]>>();
/** Older balls, in fixed pages, so many people replaying together share one database read. */
function page(n: number) {
  const found = pages.get(n) ?? readBalls(db, n * PAGE, PAGE);
  pages.delete(n);
  pages.set(n, found); // most recently used goes last
  if (pages.size > 40) pages.delete(pages.keys().next().value!);
  found.catch(() => pages.delete(n));
  return found;
}

/** Up to one page of balls, starting exactly at `seq`. Balls in memory come back at once, without waiting. */
function ballsFrom(seq: number): string[] | Promise<string[]> {
  if (seq >= first()) return log.slice(seq - first(), seq - first() + PAGE);
  const n = Math.floor((seq - 1) / PAGE);
  return page(n).then((balls) => balls.slice(seq - 1 - n * PAGE));
}

/** For GET /balls: everything after `since`, up to the newest ball when the request arrived. */
export async function* history(since: number) {
  const end = last;
  for (let next = since + 1; next <= end; ) {
    const balls = (await ballsFrom(next)).slice(0, end - next + 1);
    yield balls;
    next += balls.length;
  }
}

type Viewer = { ws: WebSocket; next: number; busy: boolean; alive: boolean };
const viewers = new Set<Viewer>();

/** For everything that is not a ball. These have no `seq`: that belongs to balls alone. */
export function broadcast(message: Exclude<LiveMessage, LiveBall>) {
  const text = JSON.stringify(message);
  for (const { ws } of viewers) {
    // Someone this far behind would only fall further back. They reconnect and catch up.
    if (ws.bufferedAmount > 1_000_000) ws.terminate();
    else if (ws.readyState === ws.OPEN) ws.send(text);
  }
}

let shownBoard = '[]';
let scoring: Promise<void> | undefined;
/** Checked after every ball and sent only when it changed, so no way of ending an over can be missed. */
async function sendLeaderboard() {
  try {
    const board = await leaderboard('demo');
    const text = JSON.stringify(board.leaderboard);
    if (text !== shownBoard) broadcast({ type: 'leaderboard', ...board });
    shownBoard = text;
  } catch (e) {
    console.error('leaderboard not sent:', (e as Error).message);
  }
}

let turns: Promise<unknown> = Promise.resolve();
/** One viewer in each pass of the event loop. If all replays sent together, the next ball would wait for every one of them. */
const myTurn = () => (turns = turns.then(() => nextTurn()));

/** The only place balls are sent. Waits for each page to leave, so a slow viewer never fills our memory. */
async function pump(v: Viewer) {
  if (v.busy) return;
  v.busy = true;
  try {
    while (v.next <= last && v.ws.readyState === v.ws.OPEN) {
      const found = ballsFrom(v.next);
      const balls = Array.isArray(found) ? found : await found;
      v.next += balls.length;
      if (balls.length > 1) await myTurn(); // someone who is up to date gets one ball, and never queues
      await new Promise<void>((sent) => balls.forEach((b, i) => v.ws.send(b, i === balls.length - 1 ? () => sent() : undefined)));
    }
  } catch (e) {
    console.error('viewer closed:', (e as Error).message);
    v.ws.close(1011); // the client reconnects from its last ball
  } finally {
    v.busy = false;
  }
}

/** Reads new balls and sends them. Safe to call at any time: Redis (planned, G1) would only call this sooner. */
export const wake = () => (reading ??= readNew().finally(() => { reading = undefined; }));
let reading: Promise<void> | undefined;
let stopped = false;
async function readNew() {
  const before = last;
  for (let fresh; !stopped && (fresh = await readBalls(feedDb, last, PAGE)).length; ) {
    log.push(...fresh);
    last += fresh.length;
    if (log.length > KEEP + PAGE) log = log.slice(-KEEP);
    for (const v of viewers) void pump(v);
  }
  // If one is still being read, the next ball will do.
  if (last > before && viewers.size) scoring ??= sendLeaderboard().finally(() => { scoring = undefined; });
}

const upgrades = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
let timers: NodeJS.Timeout[] = [];

export async function startHub(server: Server) {
  const { rows } = await db.query(`SELECT last_seq FROM matches WHERE id = 'demo'`);
  last = Math.max(0, rows[0].last_seq - KEEP);
  await wake();
  timers = [
    setInterval(() => wake().catch((e: Error) => console.error('new balls not read, trying again:', e.message)), POLL_MS),
    setInterval(() => {
      for (const v of viewers) {
        if (!v.alive) v.ws.terminate();
        v.alive = false;
        v.ws.ping();
      }
    }, 30_000),
  ];

  const perIp = new Map<string, number>();
  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.on('error', () => socket.destroy());
    const url = URL.parse(req.url ?? '', 'http://localhost');
    if (url?.pathname !== '/ws' || url.searchParams.get('matchId') !== 'demo') return void refuse('404 Not Found');
    const since = parseSince(url.searchParams.get('since'));
    if (since === null) return void refuse('400 Bad Request');
    // The last address is the one Railway's proxy adds. Earlier ones can be faked.
    const ip = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim() || req.socket.remoteAddress || '';
    if ((perIp.get(ip) ?? 0) >= MAX_PER_IP) return void refuse('429 Too Many Requests');

    upgrades.handleUpgrade(req, socket, head, (ws) => {
      perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
      const v: Viewer = { ws, next: (since ?? last) + 1, busy: false, alive: true };
      viewers.add(v);
      ws.on('pong', () => { v.alive = true; });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => {
        viewers.delete(v);
        const left = perIp.get(ip)! - 1;
        if (left) perIp.set(ip, left); else perIp.delete(ip);
      });
      void pump(v);
    });
  });
}

/** Waits for reads in progress, so the database is not closed underneath it. */
export async function stopHub() {
  stopped = true;
  timers.forEach(clearInterval);
  await reading?.catch(() => {});
  await scoring;
  for (const v of viewers) v.ws.close(1001); // tells browsers to reconnect
}

/** undefined when not given, null when it is not a whole number from 0 up. */
export const parseSince = (value: unknown) =>
  value === undefined || value === null ? undefined : /^\d{1,9}$/.test(String(value)) ? Number(value) : null;
