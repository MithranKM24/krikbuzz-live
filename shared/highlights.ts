// Three highlights of a finished innings, worked out from its stored balls alone. Pure functions, and no AI.

import { batterName, bowlerName, isWicket, type Ball } from './cricket.ts';
import { best, byFigures, isDot, maidens, oversFrom, scorecard } from './scorecard.ts';

export type Facts = Record<string, string>;
/** `facts` are the same facts one by one, for sentences.ts. null when several are equal, because a sentence is about one. */
export type Highlight = { title: string; text: string; facts: Facts | null };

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
    .map((o) => ({ value: value(o), over: `over ${o[0]!.over}`, bowler: bowler(o[0]!.bowler) }));
  const inOver = (o: { value: number; over: string; bowler: string }) => `${o.value} in ${o.over} (${o.bowler} bowling)`;

  const found: [title: string, equal: [text: string, facts?: Facts][]][] = [
    ['Top score', best(card.batting.filter((b) => b.runs), (a, b) => b.runs - a.runs).map((b) => [`${batter(b.player)} ${b.runs} off ${count(b.balls, 'ball')}`, { batter: batter(b.player), runs: count(b.runs, 'run'), balls: count(b.balls, 'ball') }])],
    ['Best bowling', best(card.bowling.filter((b) => b.wickets), byFigures).map((b) => {
      const facts = { bowler: bowler(b.player), figures: `${b.wickets}/${b.runs}`, overs: `${oversFrom(b.legal)} ${b.legal === 6 ? 'over' : 'overs'}` };
      return [`${facts.bowler} ${facts.figures} in ${facts.overs}`, facts];
    })],
    ['Most wickets in an over', most(2, (o) => o.filter((b) => isWicket(b.result)).length).map((o) => [inOver(o), { wickets: count(o.value, 'wicket'), over: o.over, bowler: o.bowler }])],
    ['Maiden overs', card.bowling.map((b) => ({ ...b, maidens: maidens(balls, b.player) })).filter((b) => b.maidens).map((b) => [`${bowler(b.player)} ${b.maidens}`, { bowler: bowler(b.player), maidens: count(b.maidens, 'maiden') }])],
    ['Biggest partnership', best(card.stands.filter((s) => s.runs), (a, b) => b.runs - a.runs).map((s) => {
      const facts = { batters: s.batters.map(batter).join(' and '), runs: count(s.runs, 'run'), balls: count(s.balls, 'ball') };
      return [`${facts.batters}, ${facts.runs} off ${facts.balls}`, facts];
    })],
    ['Most runs in an over', most(1, (o) => sum(o, (b) => b.runs)).map((o) => [inOver(o), { runs: count(o.value, 'run'), over: o.over, bowler: o.bowler }])],
    ['Fours and sixes', [[`${count(sum(card.batting, (b) => b.fours), 'four')} and ${count(sum(card.batting, (b) => b.sixes), 'six', 'sixes')}`]]],
    ['Dot balls', [[`${balls.filter(isDot).length} of ${count(card.legal, 'legal ball')}`]]],
  ];
  return found.filter(([, equal]) => equal.length).slice(0, 3)
    .map(([title, equal]) => ({ title, text: equal.map(([text]) => text).join('; '), facts: equal.length === 1 ? equal[0]![1] ?? null : null }));
}
