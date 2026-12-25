import type { Board, ChatMessage, LiveBall, LiveMessage } from '../../shared/cricket.ts';
import { addBalls, addChat } from './view.ts';

export type Status = 'connecting' | 'live' | 'reconnecting';
/** `board` and `chat` are undefined while they load and null when loading failed. */
export type Feed = { balls: LiveBall[]; status: Status; board?: Board | null; chat?: ChatMessage[] | null };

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
  let arrived: LiveBall[] = [];
  let fromFirst = false; // what arrives next replaces what is on the screen
  type Timer = ReturnType<typeof setTimeout>;
  let retry: Timer | undefined, reload: Timer | undefined, silence: Timer | undefined, draw: Timer | undefined;

  const drop = () => {
    const old = ws;
    ws = undefined; // first, so its close event is ignored
    old?.close();
    clearTimeout(silence);
    clearTimeout(retry);
    clearTimeout(reload);
  };

  const again = () => {
    drop();
    if (stopped) return;
    if (feed.status !== 'connecting' || failures > 0) show({ status: 'reconnecting' });
    // Random, so that everyone does not come back in the same instant after a deploy.
    retry = setTimeout(connect, Math.min(10_000, 500 * 2 ** failures++) * (0.5 + Math.random()));
  };

  const newBoard = (board: Board) => {
    if (!stopped && board.afterBall >= (feed.board?.afterBall ?? 0)) show({ board });
  };
  /** Asked for once the socket is open: what came before is in the answer and what comes after is sent to us, so nothing slips in between. */
  async function loadRest(socket: WebSocket) {
    try {
      const [board, chat] = await Promise.all(['leaderboard', 'chat'].map(async (part) => {
        const res = await fetch(`${origin}/api/matches/demo/${part}`, { signal: AbortSignal.timeout(8_000) });
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      }));
      if (stopped) return;
      newBoard(board);
      show({ chat: addChat(feed.chat ?? [], chat.messages, chat.messages[0]?.id) });
    } catch {
      if (ws !== socket) return;
      show({ board: feed.board ?? null, chat: feed.chat ?? null });
      reload = setTimeout(() => void loadRest(socket), 5_000);
    }
  }

  async function connect() {
    drop();
    const load = async (path: string) => {
      const res = await fetch(`${origin}/api/matches${path}`, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    };
    try {
      let { firstSeq: first, lastSeq: newest } = (await load('')).matches[0];
      // With its last ball a match is over for the server, but it is the one to show until the next one has a ball.
      // shortcut: 400 balls always reach back to its start, because a match has at most about 260. More overs would need more.
      if (newest && first > newest && seq < newest) {
        const { balls }: { balls: LiveBall[] } = await load(`/demo/balls?since=${Math.max(0, newest - 400)}`);
        first = balls.find((b) => b.match === balls.at(-1)!.match)!.seq;
      }
      if (stopped) return;
      if (seq > newest || seq < first - 1) { // first visit, or a new match began while we were away
        seq = first - 1;
        arrived = [];
        fromFirst = true;
      }
    } catch {
      return again();
    }

    const socket = new WebSocket(`${origin.replace(/^http/, 'ws')}/ws?matchId=demo&since=${seq}`);
    ws = socket;
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(again, silenceMs);
    };
    listen();
    socket.onopen = () => void loadRest(socket);
    socket.onclose = () => { if (ws === socket) again(); };
    socket.onmessage = (e) => {
      if (ws !== socket) return;
      const ball: LiveMessage = JSON.parse(e.data);
      if (ball.type === 'leaderboard') return newBoard(ball);
      if (ball.type === 'chat') return show({ chat: addChat(feed.chat ?? [], [ball]) });
      if (ball.type !== 'ball') return;
      if (ball.seq !== seq + 1) return again(); // never show a gap or a repeat, ask again from the last good ball
      seq = ball.seq;
      failures = 0;
      listen();
      arrived.push(ball);
      // Missed balls arrive hundreds at a time, so they are drawn together.
      draw ??= setTimeout(() => {
        draw = undefined;
        const fresh = arrived;
        arrived = [];
        if (!fresh.length) return;
        const shown = fromFirst ? [] : feed.balls;
        fromFirst = false;
        show({ balls: addBalls(shown, fresh), ...(ws && { status: 'live' }) });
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
