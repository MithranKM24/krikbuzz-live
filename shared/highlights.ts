// Three highlights of a finished innings, worked out from its stored balls alone. Pure functions, and no AI.

import { batterName, bowlerName, isWicket, type Ball } from './cricket.ts';
import { best, byFigures, isDot, maidens, oversFrom, scorecard } from './scorecard.ts';

export type Highlight = { title: string; text: string };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sum = <T>(list: T[], value: (x: T) => number) => list.reduce((total, x) => total + value(x), 0);

/**
 * Give it every ball of one finished innings, in order. No balls give no highlights. Equal players, pairs or overs are all named.
 * The first three that exist are taken. With a run there are always a partnership and an over, and without one there is
 * always a maiden, so the last two make sure that there are three.
 */
export function highlights(balls: Ball[]): Highlight[] {
  if (!balls.length) return [];
  const { innings } = balls[0]!;
  const card = scorecard(balls);
  const batter = (player: number) => batterName(innings, player);
  const bowler = (player: number) => bowlerName(innings, player);
  const overs = Object.values(Object.groupBy(balls, (b) => b.over)) as Ball[][];
  const most = (atLeast: number, value: (over: Ball[]) => number) => best(overs.filter((o) => value(o) >= atLeast), (a, b) => value(b) - value(a))
    .map((o) => `${value(o)} in over ${o[0]!.over} (${bowler(o[0]!.bowler)} bowling)`);

  const found: [title: string, texts: string[]][] = [
    ['Top score', best(card.batting.filter((b) => b.runs), (a, b) => b.runs - a.runs).map((b) => `${batter(b.player)} ${b.runs} off ${count(b.balls, 'ball')}`)],
    ['Best bowling', best(card.bowling.filter((b) => b.wickets), byFigures).map((b) => `${bowler(b.player)} ${b.wickets}/${b.runs} in ${oversFrom(b.legal)} ${b.legal === 6 ? 'over' : 'overs'}`)],
    ['Most wickets in an over', most(2, (o) => o.filter((b) => isWicket(b.result)).length)],
    ['Maiden overs', card.bowling.map((b) => ({ ...b, maidens: maidens(balls, b.player) })).filter((b) => b.maidens).map((b) => `${bowler(b.player)} ${b.maidens}`)],
    ['Biggest partnership', best(card.stands.filter((s) => s.runs), (a, b) => b.runs - a.runs).map((s) => `${s.batters.map(batter).join(' and ')}, ${count(s.runs, 'run')} off ${count(s.balls, 'ball')}`)],
    ['Most runs in an over', most(1, (o) => sum(o, (b) => b.runs))],
    ['Fours and sixes', [`${count(sum(card.batting, (b) => b.fours), 'four')} and ${count(sum(card.batting, (b) => b.sixes), 'six', 'sixes')}`]],
    ['Dot balls', [`${balls.filter(isDot).length} of ${count(card.legal, 'legal ball')}`]],
  ];
  return found.filter(([, texts]) => texts.length).slice(0, 3).map(([title, texts]) => ({ title, text: texts.join('; ') }));
}
