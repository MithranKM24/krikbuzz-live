import type { LiveBall } from '../../shared/cricket.ts';
import { addBalls } from './view.ts';

// upcoming and paused come from the server: it is working, but no balls are being bowled yet.
export type Status = 'connecting' | 'upcoming' | 'paused' | 'live' | 'reconnecting';
export type Feed = { balls: LiveBall[]; status: Status };

/**
 * Keeps the current match's balls up to date. After any break it asks for exactly the balls it missed.
 * A ball comes at least every 3 s, so `silenceMs` without one means the connection is dead. Returns a function that stops it.
 */
export function followMatch(origin: string, onChange: (feed: Feed) => void, silenceMs = 6_000) {
  let feed: Feed = { balls: [], status: 'connecting' };
  const show = (change: Partial<Feed>) => onChange((feed = { ...feed, ...change }));

  let stopped = false;
  let ws: WebSocket | undefined;
  let seq = -1; // the last ball we have
  let failures = 0;
  let playing = false;
  let arrived: LiveBall[] = [];
  type Timer = ReturnType<typeof setTimeout>;
  let retry: Timer | undefined, silence: Timer | undefined, draw: Timer | undefined;

  const drop = () => {
    const old = ws;
    ws = undefined; // first, so its close event is ignored
    old?.close();
    clearTimeout(silence);
    clearTimeout(retry);
  };

  const again = () => {
    drop();
    if (stopped) return;
    if (feed.status !== 'connecting' || failures > 0) show({ status: 'reconnecting' });
    // Random, so that everyone does not come back in the same instant after a deploy.
    retry = setTimeout(connect, Math.min(10_000, 500 * 2 ** failures++) * (0.5 + Math.random()));
  };

  async function connect() {
    drop();
    let newest: number;
    try {
      const res = await fetch(`${origin}/api/matches`, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) throw new Error(String(res.status));
      const match = (await res.json()).matches[0];
      if (stopped) return;
      newest = match.lastSeq;
      playing = match.status === 'live';
      if (seq > newest || seq < match.firstSeq - 1) { // first visit, or a new match began while we were away
        seq = match.firstSeq - 1;
        arrived = [];
        if (feed.balls.length) show({ balls: [] });
      }
      if (!playing) {
        failures = 0;
        show({ status: match.status });
      }
    } catch {
      return again();
    }

    const socket = new WebSocket(`${origin.replace(/^http/, 'ws')}/ws?matchId=demo&since=${seq}`);
    ws = socket;
    const listen = () => {
      clearTimeout(silence);
      // With no play there is nothing to hear, so only look again now and then, without calling it a lost connection.
      silence = playing ? setTimeout(again, silenceMs) : setTimeout(connect, silenceMs * 5);
    };
    listen();
    socket.onclose = () => { if (ws === socket) again(); };
    socket.onmessage = (e) => {
      if (ws !== socket) return;
      const ball: LiveBall = JSON.parse(e.data);
      if (ball.type !== 'ball') return;
      if (ball.seq !== seq + 1) return again(); // never show a gap or a repeat, ask again from the last good ball
      seq = ball.seq;
      failures = 0;
      if (seq > newest) playing = true; // bowled since we connected
      listen();
      arrived.push(ball);
      // Missed balls arrive hundreds at a time, so they are drawn together.
      draw ??= setTimeout(() => {
        draw = undefined;
        const fresh = arrived;
        arrived = [];
        if (fresh.length) show({ balls: addBalls(feed.balls, fresh), ...(playing && ws && { status: 'live' }) });
      }, 30);
    };
  }
  void connect();

  return () => {
    stopped = true;
    drop();
    clearTimeout(draw);
  };
}
