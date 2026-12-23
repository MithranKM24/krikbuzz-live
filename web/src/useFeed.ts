import { useEffect, useState } from 'react';
import type { LiveBall } from '../../shared/cricket.ts';
import { addBalls } from './view.ts';

export type Status = 'connecting' | 'live' | 'reconnecting';
const SILENCE_MS = 6_000; // a ball comes at least every 3 s, so this long without one means the connection is dead

/** Keeps the current match's balls up to date. After any break it asks for exactly the balls it missed. */
export function useFeed() {
  const [balls, setBalls] = useState<LiveBall[]>([]);
  const [status, setStatus] = useState<Status>('connecting');

  useEffect(() => {
    let stopped = false;
    let ws: WebSocket | undefined;
    let seq = -1; // the last ball we have
    let failures = 0;
    let retry = 0, silence = 0, flush = 0;
    let waiting: LiveBall[] = [];

    const again = () => {
      ws?.close();
      ws = undefined;
      clearTimeout(silence);
      clearTimeout(retry);
      if (stopped) return;
      setStatus((s) => (s === 'connecting' && failures === 0 ? s : 'reconnecting'));
      // Random, so that everyone does not come back in the same instant after a deploy.
      retry = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** failures++) * (0.5 + Math.random()));
    };

    const connect = async () => {
      try {
        const res = await fetch('/api/matches', { signal: AbortSignal.timeout(8_000) });
        if (!res.ok) throw new Error(String(res.status));
        const { firstSeq, lastSeq } = (await res.json()).matches[0];
        if (stopped) return;
        if (seq > lastSeq || seq < firstSeq - 1) { // first visit, or a new match began while we were away
          seq = firstSeq - 1;
          waiting = [];
          setBalls([]);
        }
      } catch {
        return again();
      }
      const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws?matchId=demo&since=${seq}`);
      ws = socket;
      const listen = () => { clearTimeout(silence); silence = window.setTimeout(again, SILENCE_MS); };
      listen();
      socket.onclose = () => { if (ws === socket) again(); };
      socket.onmessage = (e) => {
        if (ws !== socket) return;
        const ball: LiveBall = JSON.parse(e.data);
        if (ball.type !== 'ball') return;
        if (ball.seq !== seq + 1) return again();
        seq = ball.seq;
        failures = 0;
        listen();
        waiting.push(ball);
        // Missed balls arrive hundreds at a time, so they are drawn together.
        flush ||= window.setTimeout(() => {
          flush = 0;
          const fresh = waiting;
          waiting = [];
          if (fresh.length) setBalls((shown) => addBalls(shown, fresh));
          setStatus('live');
        }, 30);
      };
    };
    void connect();

    return () => {
      stopped = true;
      [retry, silence, flush].forEach(clearTimeout);
      ws?.close();
    };
  }, []);

  return { balls, status };
}
