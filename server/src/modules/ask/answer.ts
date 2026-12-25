import { batterName, bowlerName, describe, isBoundary, isWicket, OVERS, TEAMS, type Ball, type State } from '../../../../shared/cricket.ts';
import { best, byFigures, isAgainstBowler, isBowlersWicket, isDot, isOffBat, oversFrom, scorecard, type Batting, type Bowling } from '../../../../shared/scorecard.ts';
import type { Real } from './question.ts';

// Writes every answer. All figures come from the stored balls of one match, read at one moment, and none from an AI.

/** `balls` are those of the match shown now, in order. After its last ball, `state` already belongs to the next match. */
export type Snapshot = { state: State; balls: Ball[] };
type Innings = 1 | 2;
type Of<T extends Real['type']> = Extract<Real, { type: T }>;

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const list = (items: string[]) => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const team = (i: Innings) => TEAMS[i - 1]!.name;
const other = (i: Innings) => (3 - i) as Innings;
const batted = (b: Batting) => `${b.runs} off ${n(b.balls, 'ball')}`;
const figures = (b: Bowling) => `${b.wickets}/${b.runs} in ${oversFrom(b.legal)} ${b.legal === 6 ? 'over' : 'overs'}`;
const howOut = (i: Innings, b: Ball) => (b.result === 'runout' ? 'run out' : `${b.result} (bowler ${bowlerName(i, b.bowler)})`);

export function answer(r: Real, { state, balls }: Snapshot): string {
  // Who plays is fixed before the first ball, so these need no balls.
  if (r.type === 'teams') return `The teams are ${list(TEAMS.map((t) => t.name))}.`;
  if (r.type === 'squads') return TEAMS.filter((_, i) => !r.team || r.team === i + 1).map((t) => `${t.name}: ${list([...t.players])}.`).join(' ');
  const latest = balls.at(-1);
  if (!latest && r.type === 'innings') return 'A match has two innings, one for each team. It has not started yet.';
  if (!latest) return 'The match has not started yet, so there are no figures.';
  const of = (i: Innings) => balls.filter((b) => b.innings === i);
  const finished = state.loop !== latest.loop;
  const isOver = (i: Innings) => finished || state.innings > i;
  const started = (i: Innings) => i <= latest.innings;
  const pick = (i: Innings | 'now' | undefined): Innings[] => (i === 'now' ? [latest.innings] : i ? [i] : ([1, 2] as const).filter(started));
  const notYet = (i: Innings) => `${team(i)} have not batted yet.`;

  /** The overs a question names, in one innings. A string says why there are none. */
  function overs(i: Innings, asked: string): { balls: Ball[]; text: string } | string {
    const all = of(i);
    const last = all.at(-1)!;
    const done = last.ball === 6 || isOver(i);
    let from: number;
    let to: number;
    if (asked === 'last' || asked === 'this') {
      from = to = asked === 'last' && !done ? last.over - 1 : last.over;
      if (!to) return `The first over of ${team(i)}' innings is not finished yet.`;
    } else if (asked.startsWith('last ')) {
      to = last.over;
      from = Math.max(1, to - Number(asked.slice(5)) + 1);
    } else {
      const [a, b] = asked.split('-').map(Number) as [number, number?];
      [from, to] = [a, b ?? a];
      if (from > last.over) return `Over ${from} of ${team(i)}' innings ${isOver(i) ? `was never bowled. The innings ended in over ${last.over}` : 'has not been bowled yet'}.`;
    }
    const reached = Math.min(to, last.over);
    const notes = [reached < to && `only ${n(last.over, 'over')} ${last.over === 1 ? 'has' : 'have'} started`, asked.startsWith('last ') && reached - from + 1 < Number(asked.slice(5)) && `only ${n(last.over, 'over')} ${last.over === 1 ? 'has' : 'have'} started`, reached === last.over && !done && `${from === reached ? '' : `over ${reached} is `}still being bowled`].filter(Boolean);
    return {
      balls: all.filter((b) => b.over >= from && b.over <= reached),
      text: `${from === reached ? `over ${from}` : `overs ${from} to ${reached}`} of ${team(i)}' innings${notes.length ? ` (${notes.join(', ')})` : ''}`,
    };
  }

  const scoreOf = (i: Innings) => {
    const { score, wickets, legal } = scorecard(of(i));
    const rate = legal ? `, run rate ${((score * 6) / legal).toFixed(2)}` : '';
    return `${team(i)} ${isOver(i) ? 'made' : 'are'} ${score}/${wickets} ${isOver(i) ? 'in' : 'after'} ${oversFrom(legal)} overs${rate}.`;
  };
  function status(): string {
    const first = scorecard(of(1));
    const target = first.score + 1;
    if (!isOver(1)) return '';
    if (latest!.innings === 1) return `${team(2)} need ${target} to win.`;
    const second = scorecard(of(2));
    if (!isOver(2)) {
      const left = OVERS * 6 - second.legal;
      return `${team(2)} need ${n(target - second.score, 'run')} from ${n(left, 'ball')} to win, a required rate of ${(((target - second.score) * 6) / left).toFixed(2)}.`;
    }
    if (second.score >= target) return `${team(2)} won by ${n(10 - second.wickets, 'wicket')}.`;
    return second.score === first.score ? 'The match was tied.' : `${team(1)} won by ${n(first.score - second.score, 'run')}.`;
  }
  const score = (r: Of<'score'>): string => {
    if (r.after !== undefined) {
      const i = pick(r.innings)[0]!;
      if (!started(i)) return notYet(i);
      const last = of(i).filter((b) => b.over <= r.after!).at(-1)!;
      if (last.over === r.after && (last.ball === 6 || isOver(i))) return `${team(i)} were ${last.score}/${last.wickets} after ${last.ball === 6 ? n(r.after, 'over') : `${r.after - 1}.${last.ball} overs, when the innings ended`}.`;
      return isOver(i) ? `${team(i)}' innings ended before that. ${scoreOf(i)}` : `Over ${r.after} of ${team(i)}' innings is not finished yet. ${scoreOf(i)}`;
    }
    const wanted = pick(r.innings);
    return [...wanted.map((i) => (started(i) ? scoreOf(i) : `${notYet(i)} ${scoreOf(1)}`)), (r.innings !== 1 || isOver(1)) && status()].filter(Boolean).join(' ');
  };

  function top(r: Of<'top'>): string {
    const innings = pick(r.innings);
    if (!started(innings[0]!)) return notYet(innings[0]!);
    const scopes = innings.map((i) => ({ i, found: r.overs ? overs(i, r.overs) : { balls: of(i), text: `${team(i)}' innings` } }));
    const bad = scopes.find((s) => typeof s.found === 'string');
    if (bad) return bad.found as string;
    const cards = scopes.map(({ i, found }) => ({ i, text: (found as { text: string }).text, card: scorecard((found as { balls: Ball[] }).balls) }));
    const where = cards.length === 1 ? cards[0]!.text : 'the match so far';
    const bowling = r.what === 'wickets' || r.what === 'figures';
    let names: string[];
    if (bowling) {
      const all = cards.flatMap(({ i, card }) => card.bowling.filter((b) => b.wickets).map((b) => ({ ...b, i })));
      names = best(all, r.what === 'figures' ? byFigures : (a, b) => b.wickets - a.wickets, r.limit).map((b) => `${bowlerName(b.i, b.player)} (${team(other(b.i))}) ${figures(b)}`);
      if (!names.length) return `No bowler has taken a wicket in ${where}.`;
    } else {
      const what = r.what as 'runs' | 'fours' | 'sixes' | 'boundaries';
      const value = (b: Batting) => (what === 'boundaries' ? b.fours + b.sixes : b[what]);
      const all = cards.flatMap(({ i, card }) => card.batting.filter(value).map((b) => ({ ...b, i })));
      names = best(all, (a, b) => value(b) - value(a), r.limit).map((b) => `${batterName(b.i, b.player)} (${team(b.i)}) ${what === 'runs' ? batted(b) : `with ${value(b)}`}`);
      if (!names.length) return `No batter has ${what === 'runs' ? 'scored a run' : `hit any ${what}`} in ${where}.`;
    }
    const title = { runs: 'Most runs', fours: 'Most fours', sixes: 'Most sixes', boundaries: 'Most fours and sixes together', wickets: 'Most wickets', figures: 'Best bowling' }[r.what];
    return `${title} in ${where}: ${list(names)}.`;
  }

  function player(name: string): string {
    const t = TEAMS.findIndex((x) => (x.players as readonly string[]).includes(name));
    const at = (TEAMS[t]!.players as readonly string[]).indexOf(name);
    const [bats, bowls] = [(t + 1) as Innings, (2 - t) as Innings];
    const bat = scorecard(of(bats)).batting.find((b) => b.player === at);
    const bowl = scorecard(of(bowls)).bowling.find((b) => b.player === at - 6);
    const atCrease = !isOver(bats) && state.innings === bats && [state.striker, state.nonStriker].includes(at);
    const batting = bat?.balls
      ? `${batted(bat)}, ${n(bat.fours, 'four')}, ${n(bat.sixes, 'six', 'sixes')}, strike rate ${((bat.runs * 100) / bat.balls).toFixed(1)}, ${bat.out ? `out ${howOut(bats, bat.out)}` : isOver(bats) ? 'not out' : 'still batting'}`
      : bat || atCrease ? 'at the crease without facing a ball' : isOver(bats) ? 'did not bat' : 'not yet';
    const bowling = bowl ? `${figures(bowl)}${bowl.legal ? `, economy ${((bowl.runs * 6) / bowl.legal).toFixed(2)}` : ''}` : isOver(bowls) ? 'did not bowl' : 'not yet';
    return `${name} (${TEAMS[t]!.name}). Batting: ${batting}. Bowling: ${bowling}.`;
  }

  function count(r: Of<'count'>): string {
    const innings = pick(r.innings);
    const noun = { runs: 'Runs', fours: 'Fours', sixes: 'Sixes', boundaries: 'Fours and sixes', dots: 'Dot balls', wickets: 'Wickets', extras: 'Extras', wides: 'Wides', noballs: 'No-balls', byes: 'Byes', legbyes: 'Leg byes' }[r.what];
    if (!started(innings[0]!)) return notYet(innings[0]!);
    const parts: { i: Innings; total: number; text: string }[] = [];
    for (const i of innings) {
      const found = r.overs ? overs(i, r.overs) : { balls: of(i), text: `${team(i)}' innings${isOver(i) ? '' : ' so far'}` };
      if (typeof found === 'string') return found;
      const mine = found.balls.filter((b) => (!r.batter || batterName(i, b.striker) === r.batter) && (!r.bowler || bowlerName(i, b.bowler) === r.bowler));
      const runs = (test: (b: Ball) => boolean) => mine.filter(test).reduce((sum, b) => sum + b.runs, 0);
      const many = (test: (b: Ball) => boolean) => mine.filter(test).length;
      const total = {
        runs: () => runs((b) => (r.batter ? isOffBat(b.result) : !r.bowler || isAgainstBowler(b.result))),
        fours: () => many((b) => b.result === '4'), sixes: () => many((b) => b.result === '6'), boundaries: () => many((b) => isBoundary(b.result)),
        dots: () => many(isDot), wickets: () => many((b) => (r.bowler ? isBowlersWicket(b.result) : isWicket(b.result))),
        extras: () => runs((b) => !isOffBat(b.result)),
        wides: () => many((b) => b.result === 'wide'), noballs: () => many((b) => b.result === 'noball'), byes: () => many((b) => b.result === 'bye'), legbyes: () => many((b) => b.result === 'legbye'),
      }[r.what]();
      parts.push({ i, total, text: found.text });
    }
    const by = ['dots', 'wides', 'noballs'].includes(r.what) ? 'bowled by' : r.what === 'wickets' ? 'taken by' : 'conceded by';
    const who = r.batter && r.bowler ? ` for ${r.batter} against ${r.bowler}` : r.batter ? ` ${r.what === 'dots' ? 'faced by' : 'for'} ${r.batter}` : r.bowler ? ` ${by} ${r.bowler}` : '';
    const note = r.what === 'runs' && !who ? ', extras included' : '';
    if (parts.length === 1) return `${noun}${who} in ${parts[0]!.text}${note}: ${parts[0]!.total}.`;
    return `${noun} in the match so far${note}: ${parts.reduce((sum, p) => sum + p.total, 0)} (${parts.map((p) => `${p.total} in ${team(p.i)}' innings`).join(', ')}).`;
  }

  switch (r.type) {
    case 'innings': return `A match has two innings, one for each team. ${finished ? `Both are over. ${status()}` : !started(state.innings) ? 'It is the break between them.' : `This is the ${state.innings === 1 ? 'first' : 'second'}: ${team(state.innings)} are batting.`}`;
    case 'score': return score(r);
    case 'top': return top(r);
    case 'count': return count(r);
    case 'player': return r.players.map(player).join(' ');
    case 'summary': {
      const wanted = pick(r.innings);
      if (!started(wanted[0]!)) return notYet(wanted[0]!);
      return [...wanted.flatMap((i) => [scoreOf(i), top({ type: 'top', what: 'runs', innings: i }), top({ type: 'top', what: 'figures', innings: i })]), r.innings !== 1 && status()].filter(Boolean).join(' ');
    }
    case 'over': {
      const i = pick(r.innings)[0]!;
      if (!started(i)) return notYet(i);
      const found = overs(i, r.overs);
      if (typeof found === 'string') return found;
      const card = scorecard(found.balls);
      const text = found.text[0]!.toUpperCase() + found.text.slice(1);
      const one = found.balls[0]!.over === found.balls.at(-1)!.over;
      return `${text}: ${n(card.score, 'run')} and ${n(card.wickets, 'wicket')}.${one ? ` ${bowlerName(i, found.balls[0]!.bowler)} bowled it: ${found.balls.map((b) => describe(b.result).replace('out, ', '')).join(', ')}.` : ''}`;
    }
    case 'ball': {
      const i = pick(r.innings)[0]!;
      if (!started(i)) return notYet(i);
      const found = r.ball === 'last' ? of(i).slice(-1) : of(i).filter((b) => `${b.over - 1}.${b.ball}` === r.ball);
      if (!found.length) return `No ball numbered ${r.ball} has been bowled in ${team(i)}' innings.`;
      // A wide or a no-ball has the number of the ball before it.
      return `${found.length > 1 ? `${found.length} balls have the number ${r.ball}, because a wide or a no-ball does not count. ` : ''}${found.map((b) => `Ball ${b.over - 1}.${b.ball}, ${bowlerName(i, b.bowler)} to ${batterName(i, b.striker)}: ${describe(b.result)}. ${team(i)} ${b.score}/${b.wickets}.`).join(' ')}`;
    }
    case 'wickets': {
      const i = pick(r.innings)[0]!;
      if (!started(i)) return notYet(i);
      const card = scorecard(of(i));
      const falls = card.falls.slice(r.which === 'last' ? -1 : 0);
      if (!falls.length) return `No wicket has fallen in ${team(i)}' innings.`;
      return `${r.which === 'last' ? 'The last wicket' : n(falls.length, 'wicket')} in ${team(i)}' innings: ${falls.map((b) => `${batterName(i, b.striker)}, ${howOut(i, b)}, for ${batted(card.batting.find((x) => x.player === b.striker)!)}, at ${b.score}/${b.wickets} in over ${b.over}`).join('; ')}.`;
    }
    case 'at_crease': {
      if (finished) return `Nobody, because the match has finished. ${status()}`;
      const i = state.innings;
      const now = `${team(i)} are batting and ${team(other(i))} are bowling.`;
      if (r.innings && r.innings !== 'now' && r.innings !== i) return `That innings is not being played now. ${now}`;
      const bowler = bowlerName(i, (state.over - 1) % 5);
      if (!started(i)) return `It is the break between innings. ${batterName(i, state.striker)} and ${batterName(i, state.nonStriker)} will open for ${team(i)}, and ${bowler} will bowl the first over.`;
      const card = scorecard(of(i));
      const bat = (p: number) => { const b = card.batting.find((x) => x.player === p); return `${batterName(i, p)} (${b ? batted(b) : '0 off 0 balls'})`; };
      const between = state.ball === 0 && state.overRuns === 0;
      return `${now} ${bat(state.striker)} is on strike, with ${bat(state.nonStriker)} at the other end. ${bowler} ${between ? 'will bowl the next over' : 'is bowling'}.`;
    }
    case 'partnership': {
      const innings = pick(r.innings);
      if (!started(innings[0]!)) return notYet(innings[0]!);
      const say = (i: Innings, [a, b]: [number, number], runs: number, faced: number) => `${batterName(i, a)} and ${batterName(i, b)}, ${n(runs, 'run')} off ${n(faced, 'ball')}`;
      if (r.which === 'current') {
        const i = innings[0]!;
        if (isOver(i)) return `${team(i)}' innings is over, so there is no current partnership.`;
        const stand = scorecard(of(i)).stands.at(-1)!;
        return `The current partnership: ${stand.ended ? say(i, [state.striker, state.nonStriker], 0, 0) : say(i, stand.batters, stand.runs, stand.balls)}, extras included.`;
      }
      const all = innings.flatMap((i) => scorecard(of(i)).stands.map((s) => ({ ...s, i })));
      return `The biggest partnership in ${innings.length > 1 ? 'the match so far' : `${team(innings[0]!)}' innings`}: ${list(best(all, (a, b) => b.runs - a.runs).map((s) => `${say(s.i, s.batters, s.runs, s.balls)} for ${team(s.i)}`))}, extras included.`;
    }
  }
}

/** For when the exact meaning is not known. It says so first, and answers only what was surely recognised. */
export function partialAnswer(readings: Real[], match: Snapshot): string {
  if (!match.balls.length) return answer({ type: 'score' }, match);
  const first = readings[0]!;
  const overs = 'overs' in first ? first.overs : undefined;
  const parts: Real[] = overs ? [{ type: 'over', overs, innings: 'innings' in first ? first.innings : 'now' }] : [{ type: 'score' }, { type: 'top', what: 'runs' }];
  return `This is only a partial answer, because your question can mean more than one thing. ${parts.map((p) => answer(p, match)).join(' ')} You can ask more exactly, for example: How many dot balls has Eli Sharda bowled? Who has the most wickets?`;
}
