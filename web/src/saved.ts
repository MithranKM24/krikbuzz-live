import { useEffect, useRef } from 'react';
import { RESULTS, type LiveBall } from '../../shared/cricket.ts';
import type { Status } from './feed.ts';
import { figures, type Ended } from './view.ts';

// The newest scorecard, kept on this device for when there is no connection. One match, figures only, no balls and nothing personal.

const KEY = 'krikbuzz-scorecard';
/** Must change with the shape of `figures`, or with the players: a scorecard with another version is not shown. */
const VERSION = 1;
/** `match` is the number of the match, and `at` is when the last ball in it was bowled. */
export type Saved = { version: number; id: 'demo'; match: number; at: number } & ReturnType<typeof figures>;

const numbers = (o: any, ...names: string[]) => names.every((n) => Number.isFinite(o?.[n]));
const isBall = (b: any) => numbers(b, 'innings', 'over', 'ball', 'striker', 'bowler', 'score', 'wickets') && RESULTS.includes(b.result);
const isInnings = (i: any, n: number) => i?.innings === n + 1 && typeof i.over === 'boolean' && typeof i.started === 'boolean' && (i.target === null || numbers(i, 'target'))
  && numbers(i.extras, 'wides', 'noballs', 'byes', 'legbyes') && numbers(i.card, 'score', 'wickets', 'legal', 'extras')
  && i.card.batting.every((b: any) => numbers(b, 'player', 'runs', 'balls', 'fours', 'sixes') && (b.out === null || isBall(b.out)))
  && i.card.bowling.every((b: any) => numbers(b, 'player', 'legal', 'runs', 'wickets')) && i.card.falls.every(isBall)
  && i.card.stands.every((s: any) => numbers(s, 'runs', 'balls') && numbers(s.batters, '0', '1') && typeof s.ended === 'boolean')
  && i.maidens.length === i.card.bowling.length && i.maidens.every(Number.isFinite);

/** null when there is none, or when it is damaged or from another version. Then the next one replaces it. */
export function load(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY)!);
    const right = s?.version === VERSION && s.id === 'demo' && Number.isInteger(s.match) && s.at > 0 && numbers(s, 'at')
      && typeof s.finished === 'boolean' && (s.finished ? typeof s.result === 'string' : s.result === null) && s.innings.length === 2 && s.innings.every(isInnings);
    return right ? s : null;
  } catch {
    return null;
  }
}

export function save(balls: LiveBall[]) {
  const last = balls.at(-1);
  if (!last || (load()?.at ?? 0) >= last.at) return; // nothing new, or another tab had newer balls
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: VERSION, id: 'demo', match: last.match, at: last.at, ...figures(balls) } satisfies Saved));
  } catch { /* full or blocked: the one from before stays, with its own time */ }
}

const FINAL = 'krikbuzz-final';
/** The end of a match, for this tab only, so that a refresh shows just the time that is left. `until` is when its panel goes away, and 0 once it is gone. */
export type Final = Ended & { until: number };

/** null when there is none. One that is damaged, or has another shape, is removed: the page must never fail because of it. */
export function loadFinal(): Final | null {
  try {
    const f = JSON.parse(sessionStorage.getItem(FINAL)!);
    if (f?.innings === 2 && numbers(f, 'score', 'wickets', 'legal', 'at', 'until') && typeof f.result === 'string' && typeof f.ai === 'boolean'
      && f.highlights.length === 3 && f.highlights.every((h: any) => typeof h === 'string')) return f;
  } catch { /* not JSON, or no list of highlights, or storage is blocked */ }
  try { sessionStorage.removeItem(FINAL); } catch { /* blocked */ }
  return null;
}

export function saveFinal(f: Final) {
  try { sessionStorage.setItem(FINAL, JSON.stringify(f)); } catch { /* full or blocked: only a refresh is different then */ }
}

/** Saves after every finished over, when the connection is lost, and when the page is left. Not after every ball. */
export function useSaving(balls: LiveBall[], status: Status) {
  const newest = useRef(balls);
  useEffect(() => { newest.current = balls; }, [balls]);
  const b = balls.at(-1);
  const oversDone = b && `${b.match} ${b.innings} ${b.ball === 6 ? b.over : b.over - 1}`;
  useEffect(() => save(newest.current), [oversDone, status]);
  useEffect(() => {
    const now = () => save(newest.current);
    const hidden = () => { if (document.hidden) now(); }; // on a phone this can be the last thing a page is told
    addEventListener('offline', now);
    addEventListener('pagehide', now);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      removeEventListener('offline', now);
      removeEventListener('pagehide', now);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
}
