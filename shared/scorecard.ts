// Batting, bowling and partnerships, worked out from stored balls alone. Pure functions.
// They follow this simulator, which is simpler than real cricket: every extra is exactly one run, a no-ball never has runs
// off the bat, and whoever is out is always the striker, also in a run out.

import { isLegal, isWicket, type Ball, type Result } from './cricket.ts';

/** Runs the batter hit. Wides, no-balls, byes and leg byes have a result of their own. */
export const isOffBat = (r: Result) => /^\d$/.test(r);
/** A legal ball with no run. A wicket is one too, because no run is ever scored with it here. */
export const isDot = (b: Pick<Ball, 'result' | 'runs'>) => isLegal(b.result) && b.runs === 0;
/** Byes and leg byes are not the bowler's fault. */
export const isAgainstBowler = (r: Result) => r !== 'bye' && r !== 'legbye';
/** A run out is not the bowler's wicket. */
export const isBowlersWicket = (r: Result) => isWicket(r) && r !== 'runout';
/** 7 legal balls are 1.1 overs. */
export const oversFrom = (legal: number) => (legal % 6 ? `${Math.floor(legal / 6)}.${legal % 6}` : String(legal / 6));

export type Batting = { player: number; runs: number; balls: number; fours: number; sixes: number; out: Ball | null };
export type Bowling = { player: number; legal: number; runs: number; wickets: number };
export type Stand = { batters: [number, number]; runs: number; balls: number; ended: boolean };
export type Scorecard = {
  score: number; wickets: number; legal: number; extras: number;
  batting: Batting[]; bowling: Bowling[]; // in the order they came
  falls: Ball[]; stands: Stand[];
};

/** Give it the balls of one innings, or some of them, in order. `score` and `wickets` are what these balls added. */
export function scorecard(balls: Ball[]): Scorecard {
  const card: Scorecard = { score: 0, wickets: 0, legal: 0, extras: 0, batting: [], bowling: [], falls: [], stands: [] };
  const find = <T extends { player: number }>(list: T[], fresh: T) => list.find((x) => x.player === fresh.player) ?? (list.push(fresh), fresh);
  const batter = (player: number) => find(card.batting, { player, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
  for (const b of balls) {
    const bat = batter(b.striker);
    batter(b.nonStriker);
    const bowl = find(card.bowling, { player: b.bowler, legal: 0, runs: 0, wickets: 0 });
    let stand = card.stands.at(-1);
    if (!stand || stand.ended) card.stands.push((stand = { batters: [b.striker, b.nonStriker], runs: 0, balls: 0, ended: false }));

    card.score += b.runs;
    stand.runs += b.runs; // extras count for the partnership
    if (b.result !== 'wide') {
      bat.balls++; // a no-ball is a ball faced, a wide is not
      stand.balls++;
    }
    if (isOffBat(b.result)) bat.runs += b.runs;
    else card.extras += b.runs;
    if (b.result === '4') bat.fours++;
    if (b.result === '6') bat.sixes++;
    if (isAgainstBowler(b.result)) bowl.runs += b.runs;
    if (isLegal(b.result)) {
      card.legal++;
      bowl.legal++;
    }
    if (isWicket(b.result)) {
      card.wickets++;
      card.falls.push(b);
      bat.out = b;
      stand.ended = true;
      if (isBowlersWicket(b.result)) bowl.wickets++;
    }
  }
  return card;
}

/** Runs from each kind of extra. */
export function extrasOf(balls: Ball[]) {
  const from = (r: Result) => balls.filter((b) => b.result === r).reduce((sum, b) => sum + b.runs, 0);
  return { wides: from('wide'), noballs: from('noball'), byes: from('bye'), legbyes: from('legbye') };
}
/** Whole overs of one bowler in one innings with nothing charged to that bowler. Byes and leg byes do not spoil one, a wide does. */
export function maidens(balls: Ball[], bowler: number) {
  const overs = Object.values(Object.groupBy(balls.filter((b) => b.bowler === bowler), (b) => b.over)) as Ball[][];
  return overs.filter((o) => o.at(-1)!.ball === 6 && !o.some((b) => b.runs && isAgainstBowler(b.result))).length;
}
/** Economy of a bowler, or run rate of a team. null before the first legal ball. */
export const perOver = (runs: number, legal: number) => (legal ? ((runs * 6) / legal).toFixed(2) : null);
/** null before the first ball faced. */
export const strikeRate = (runs: number, faced: number) => (faced ? ((runs * 100) / faced).toFixed(1) : null);

/** Everybody equal to the best, or the best `limit` and anyone equal to the last of those. */
export function best<T>(list: T[], compare: (a: T, b: T) => number, limit = 1): T[] {
  const sorted = list.toSorted(compare);
  const last = sorted[Math.min(limit, sorted.length) - 1];
  return last === undefined ? [] : sorted.filter((x) => compare(x, last) <= 0);
}
/** More wickets first, then fewer runs. */
export const byFigures = (a: Bowling, b: Bowling) => b.wickets - a.wickets || a.runs - b.runs;
