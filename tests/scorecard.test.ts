import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bowl, isWicket, newMatch, pickResult, type Ball, type Result, type State } from '../shared/cricket.ts';
import { best, byFigures, isDot, oversFrom, scorecard } from '../shared/scorecard.ts';

/** The real simulator bowls these results from the start of a match. */
export function play(results: Result[], from: State = newMatch(1)) {
  const balls: Ball[] = [];
  let state = from;
  for (const r of results) {
    const { ball, next } = bowl(state, r);
    balls.push(ball);
    state = next;
  }
  return { balls, state };
}
const bat = (balls: Ball[], player: number) => { const { runs, balls: faced, fours, sixes, out } = scorecard(balls).batting.find((b) => b.player === player)!; return [runs, faced, fours, sixes, out?.result ?? null]; };

test('one over by hand: batting, bowling, extras, partnerships and who is next', () => {
  const { balls, state } = play(['4', '1', '0', 'wide', '6', 'bowled', '2']);
  const card = scorecard(balls);
  assert.deepEqual([card.score, card.wickets, card.legal, card.extras], [14, 1, 6, 1]);
  assert.deepEqual([bat(balls, 0), bat(balls, 1), bat(balls, 2)], [[5, 2, 1, 0, null], [6, 3, 0, 1, 'bowled'], [2, 1, 0, 0, null]]);
  assert.deepEqual(card.bowling, [{ player: 0, legal: 6, runs: 14, wickets: 1 }]);
  assert.deepEqual(card.stands.map((s) => [s.runs, s.balls, s.ended]), [[12, 5, true], [2, 1, false]]);
  assert.deepEqual([state.striker, state.nonStriker, state.over], [0, 2, 2]);
});

test('each extra: who is charged, whether it is a ball faced, a legal ball and a dot, and who bats next', () => {
  const rows = (['wide', 'noball', 'bye', 'legbye'] as const).map((r) => {
    const { balls, state } = play([r]);
    const c = scorecard(balls);
    return [r, c.score, c.extras, c.legal, c.bowling[0]!.runs, c.batting[0]!.balls, c.batting[0]!.runs, isDot(balls[0]!), state.striker];
  });
  assert.deepEqual(rows, [
    //        score extras legal bowler faced bat dot striker
    ['wide', 1, 1, 0, 1, 0, 0, false, 0],
    ['noball', 1, 1, 0, 1, 1, 0, false, 0],
    ['bye', 1, 1, 1, 0, 1, 0, false, 1],
    ['legbye', 1, 1, 1, 0, 1, 0, false, 1],
  ]);
});

test('a dot ball is a legal ball with no run, so a wicket is one and a wide is not', () => {
  const { balls } = play(['0', 'bowled', 'runout', 'wide', 'noball', 'bye', 'legbye', '1']);
  assert.deepEqual(balls.map(isDot), [true, true, true, false, false, false, false, false]);
});

test('only a run out is not the bowler\'s wicket, and it is always the striker who is out', () => {
  for (const r of ['bowled', 'caught', 'lbw', 'stumped', 'runout'] as const) {
    const { balls, state } = play(['1', r]);
    const c = scorecard(balls);
    assert.deepEqual([c.wickets, c.bowling[0]!.wickets, c.falls[0]!.striker, bat(balls, 1)[4], state.striker], [1, r === 'runout' ? 0 : 1, 1, r, 2], r);
  }
});

test('a wicket on the last legal ball of an over: the new batter is at the other end when the next over starts', () => {
  for (const r of ['caught', 'runout'] as const) {
    const { balls, state } = play(['0', '0', '0', '0', '0', r, '1']);
    assert.deepEqual([balls[6]!.over, balls[6]!.ball, balls[6]!.striker, balls[6]!.nonStriker, balls[6]!.bowler], [2, 1, 1, 2, 1], r);
    assert.deepEqual(scorecard(balls).stands.map((s) => [s.batters, s.runs, s.ended]), [[[0, 1], 0, true], [[1, 2], 1, false]]);
    assert.equal(state.striker, 2);
  }
});

test('a wide has the same number as the ball before it, and both are counted', () => {
  const { balls } = play(['wide', '1', 'wide', 'noball', '2']);
  assert.deepEqual(balls.map((b) => `${b.over - 1}.${b.ball}`), ['0.0', '0.1', '0.1', '0.1', '0.2']);
  assert.deepEqual([scorecard(balls).score, scorecard(balls).legal], [6, 2]);
});

test('no balls give an empty card, and equal players are all named', () => {
  assert.deepEqual(scorecard([]), { score: 0, wickets: 0, legal: 0, extras: 0, batting: [], bowling: [], falls: [], stands: [] });
  assert.deepEqual(best([], byFigures), []);
  const b = (player: number, wickets: number, runs: number) => ({ player, legal: 6, runs, wickets });
  assert.deepEqual(best([b(0, 1, 9), b(1, 2, 20), b(2, 2, 12), b(3, 2, 12)], byFigures).map((x) => x.player), [2, 3]);
  assert.deepEqual(best([b(0, 1, 9), b(1, 2, 20), b(2, 2, 12), b(3, 1, 9)], byFigures, 3).map((x) => x.player), [2, 1, 0, 3]);
  assert.deepEqual([0, 6, 7, 24].map(oversFrom), ['0', '1', '1.1', '4']);
});

test('in 300 whole matches every figure adds up to the score the simulator kept', () => {
  let n = 0;
  let ties = 0;
  let state = newMatch(1);
  let match: Ball[] = [];
  const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((a, x) => a + f(x), 0);
  while (state.loop <= 300) {
    const { ball, next } = bowl(state, pickResult(createHash('sha256').update(`card ${n++}`).digest().readUInt32BE(0) / 2 ** 32));
    match.push(ball);
    if (next.loop !== state.loop) {
      const scores = ([1, 2] as const).map((innings) => {
        const balls = match.filter((b) => b.innings === innings);
        const c = scorecard(balls);
        const { score, wickets } = balls.at(-1)!;
        const byes = balls.filter((b) => b.result === 'bye' || b.result === 'legbye').length;
        const runOuts = balls.filter((b) => b.result === 'runout').length;
        assert.deepEqual([c.score, c.wickets], [score, wickets]);
        assert.equal(sum(c.batting, (b) => b.runs) + c.extras, score);
        assert.equal(sum(c.bowling, (b) => b.runs) + byes, score);
        assert.equal(sum(c.stands, (s) => s.runs), score);
        assert.equal(sum(c.bowling, (b) => b.wickets) + runOuts, wickets);
        assert.equal(c.batting.filter((b) => b.out).length, balls.filter((b) => isWicket(b.result)).length);
        assert.equal(sum(c.bowling, (b) => b.legal), c.legal);
        assert.equal(sum(c.batting, (b) => b.balls) + balls.filter((b) => b.result === 'wide').length, balls.length);
        assert.ok(c.bowling.every((b) => b.legal <= 24));
        return score;
      });
      if (scores[0] === scores[1]) ties++;
      match = [];
    }
    state = next;
  }
  assert.ok(ties > 0); // tied matches were among them
});
