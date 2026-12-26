import { batterName, bowl, bowlerName, isBoundary, isLegal, isWicket, newMatch, OVERS, TEAMS, type Ball, type ChatMessage, type LiveBall } from '../../shared/cricket.ts';
import { highlights } from '../../shared/highlights.ts';
import { extrasOf, maidens, oversFrom, perOver, scorecard } from '../../shared/scorecard.ts';
import { inWords } from '../../shared/sentences.ts';

// What the screen shows, worked out from the balls alone. No React here, so it can be tested directly.

export const overs = (b: LiveBall) => (b.ball === 6 ? `${b.over}.0` : `${b.over - 1}.${b.ball}`);
export const teamName = (innings: number) => TEAMS[innings - 1]!.name;
/** "Kings" or "Hawks", where the whole name has no room. */
export const nick = (innings: number) => teamName(innings).split(' ')[1]!;
export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

const SHORT: Partial<Record<LiveBall['result'], string>> = { '0': '•', wide: 'wd', noball: 'nb', bye: 'b', legbye: 'lb' };
export const badge = (b: LiveBall) => (isWicket(b.result) ? 'W' : (SHORT[b.result] ?? b.result));
export const kind = (b: LiveBall) => (isWicket(b.result) ? 'wicket' : isBoundary(b.result) ? 'boundary' : isLegal(b.result) ? 'run' : 'extra');

/** Only the current match is shown, so an older match is dropped as soon as a new one starts. */
export function addBalls(shown: LiveBall[], fresh: LiveBall[]): LiveBall[] {
  const match = fresh.at(-1)!.match;
  return [...shown, ...fresh].filter((b) => b.match === match);
}

export function scoreboard(balls: LiveBall[]) {
  const latest = balls.at(-1)!;
  const firstInnings = balls.findLast((b) => b.innings === 1);
  const legal = (latest.over - 1) * 6 + latest.ball;
  const target = latest.innings === 2 && firstInnings ? firstInnings.score + 1 : null;
  let chase: string | null = null;
  if (target !== null) {
    const need = target - latest.score;
    const ballsLeft = OVERS * 6 - legal;
    if (need <= 0) chase = `${teamName(2)} win`;
    else if (latest.wickets < 10 && ballsLeft > 0) chase = `Need ${need} from ${ballsLeft} ${ballsLeft === 1 ? 'ball' : 'balls'}`;
    else chase = need === 1 ? 'Match tied' : `${teamName(1)} win by ${need - 1} ${need === 2 ? 'run' : 'runs'}`;
  }
  return {
    latest,
    firstInnings: latest.innings === 2 ? firstInnings : undefined,
    runRate: legal ? ((latest.score * 6) / legal).toFixed(2) : '0.00',
    target,
    chase,
    over: balls.filter((b) => b.innings === latest.innings && b.over === latest.over),
  };
}

/**
 * Both innings of the match on the page. A ball sent to the page does not say who was at the other end, so the results are
 * played again by the rules the server used, which give the same balls. The page always has its match from the first ball.
 */
export function bothInnings(shown: LiveBall[]) {
  const both = replayed.get(shown) ?? replay(shown);
  replayed.set(shown, both);
  return both;
}
/** Several parts of the page ask after every ball, so the answer for a list of balls is worked out once. */
const replayed = new WeakMap<LiveBall[], ReturnType<typeof replay>>();
function replay(shown: LiveBall[]) {
  const match = shown[0]!.match;
  let state = newMatch(match);
  const played: Ball[] = shown.map((b) => {
    const { ball, next } = bowl(state, b.result);
    state = next;
    return ball;
  });
  return ([1, 2] as const).map((innings) => {
    const balls = played.filter((b) => b.innings === innings);
    const card = scorecard(balls);
    const over = state.loop > match || state.innings > innings;
    // A new batter is in from the moment the last one is out, before the next ball.
    const comingIn = over || !balls.length ? [] : [state.striker, state.nonStriker].filter((p) => !card.batting.some((b) => b.player === p));
    card.batting.push(...comingIn.map((player) => ({ player, runs: 0, balls: 0, fours: 0, sixes: 0, out: null })));
    return { innings, balls, card, over, target: innings === 2 ? state.target : null, striker: over || !balls.length ? null : state.striker };
  });
}

/** What the scoreboard says about the players in the middle and the state of the innings. */
export function middle(shown: LiveBall[]) {
  const { latest, target } = scoreboard(shown);
  const { innings } = latest;
  const { card, striker, over } = bothInnings(shown)[innings - 1]!;
  const legal = (b: LiveBall) => (b.over - 1) * 6 + b.ball;
  const now = legal(latest), left = OVERS * 6 - now;
  const bowler = card.bowling.find((b) => bowlerName(innings, b.player) === latest.bowler)!;
  const out = isWicket(latest.result) ? card.batting.find((b) => b.player === card.falls.at(-1)!.striker)! : null;
  const stand = card.stands.at(-1)!;
  const before = target === null ? undefined : shown.findLast((b) => b.innings === 1 && legal(b) <= now);
  return {
    over,
    batters: card.batting.filter((b) => !b.out).map((b) => ({ name: batterName(innings, b.player), runs: b.runs, balls: b.balls, onStrike: b.player === striker })),
    bowler: { name: latest.bowler, wickets: bowler.wickets, runs: bowler.runs, overs: oversFrom(bowler.legal) },
    stand: stand.ended ? null : { runs: stand.runs, balls: stand.balls },
    out: out && { runs: out.runs, balls: out.balls },
    required: target === null || over ? null : perOver(target - latest.score, left),
    /** The first innings after as many balls as have been bowled now. */
    then: before ? `${before.score}/${before.wickets}` : null,
    /** The total at this run rate. In the first five overs it would jump too much to mean anything. */
    onCourse: target === null && !over && now >= 30 ? Math.round((latest.score * OVERS * 6) / now) : null,
  };
}

/** Everything the scorecard shows, without the balls, so that it can be saved as well. */
export function figures(shown: LiveBall[]) {
  const both = bothInnings(shown);
  const finished = both[1]!.over;
  return {
    finished,
    result: finished ? scoreboard(shown).chase : null,
    innings: both.map(({ balls, card, striker: _, ...rest }) => ({ ...rest, card, started: balls.length > 0, extras: extrasOf(balls), maidens: card.bowling.map((b) => maidens(balls, b.player)) })),
  };
}

/** What to say about each innings of the match on the page once it is over, and null before. `at` is when the newest ball was bowled. */
export const summaries = (shown: LiveBall[]) => bothInnings(shown).map(({ innings, balls, card, over }) => (over ? {
  innings, score: card.score, wickets: card.wickets, legal: card.legal, ...inWords(highlights(balls), shown[0]!.match, innings), result: innings === 2 ? scoreboard(shown).chase : null, at: shown.at(-1)!.at,
} : null));
export type Ended = NonNullable<ReturnType<typeof summaries>[number]>;

/**
 * Each message once, in order, the newest 200. `from` is where a list just loaded from the server starts:
 * messages could be missing between it and anything older, so the older ones go.
 */
export function addChat(shown: ChatMessage[], fresh: ChatMessage[], from = 0): ChatMessage[] {
  const byId = new Map([...shown.filter((m) => m.id >= from), ...fresh].map((m) => [m.id, m]));
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-200);
}

/** The over fans can predict now. The server decides, and this gives the same answer from the balls on the page. */
export function openFor(balls: LiveBall[]): { match: number; innings: 1 | 2; over: number } {
  const { match, innings, over, wickets, score } = balls.at(-1)!;
  const chased = innings === 2 && score > (balls.findLast((b) => b.innings === 1)?.score ?? Infinity);
  if (over < OVERS && wickets < 10 && !chased) return { match, innings, over: over + 1 };
  return innings === 1 ? { match, innings: 2, over: 1 } : { match: match + 1, innings: 1, over: 1 };
}

/**
 * How long a prediction for that over is still possible: until its first ball. As in cricket, a wide or a no-ball is not counted.
 * It says "within" when fewer balls could end the innings, with ten wickets or a chase that is won. A ball gives 6 runs at most.
 */
export function closes(balls: LiveBall[]) {
  const { innings, ball, score, wickets } = balls.at(-1)!;
  const { over, target } = bothInnings(balls)[innings - 1]!;
  const left = over ? 0 : 6 - ball;
  const sooner = wickets + left > 10 || (target !== null && target - score <= 6 * (left - 1));
  return left ? `Closes ${sooner ? 'within' : 'after'} ${plural(left, 'ball')}` : 'Closes next ball';
}

/** Newest over first, and newest ball first inside it. */
export function byOver(balls: LiveBall[]) {
  const groups: { key: string; innings: number; over: number; runs: number; balls: LiveBall[] }[] = [];
  for (const b of balls) {
    let g = groups[0];
    if (!g || g.over !== b.over || g.innings !== b.innings) groups.unshift((g = { key: `${b.innings}-${b.over}`, innings: b.innings, over: b.over, runs: 0, balls: [] }));
    g.balls.unshift(b);
    g.runs += b.runs;
  }
  return groups;
}
