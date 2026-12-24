import './setup.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bowl, bucketFor, describe, isBoundary, isLegal, isWicket, newMatch, openOver, pickResult, pointsFor, RESULTS, runsFor, type Ball, type Result, type State } from '../shared/cricket.ts';
import { roll } from '../server/src/modules/feed/bowl.ts';

const play = (results: Result[], from: State = newMatch(1)) => results.reduce((s, r) => bowl(s, r).next, from);

test('strike changes on odd runs and at the end of an over', () => {
  assert.deepEqual([play(['1']).striker, play(['2']).striker, play(['legbye']).striker], [1, 0, 1]);
  assert.equal(play(['0', '0', '0', '0', '0', '0']).striker, 1);
  assert.equal(play(['0', '0', '0', '0', '0', '1']).striker, 0);
});

test('wides and no-balls add a run but are not legal balls', () => {
  const s = play(['wide', 'noball', '4']);
  assert.deepEqual([s.score, s.ball, s.over, s.striker], [6, 1, 1, 0]);
});

test('1, 2, 3, 4 and 6 are runs off the bat: every other way to score is an extra with its own result', () => {
  const scoring = RESULTS.filter((r) => runsFor(r) > 0);
  const offTheBat = scoring.filter((r) => / runs?$/.test(describe(r))); // "one run", but "one bye"
  assert.deepEqual(offTheBat, ['1', '2', '3', '4', '6']);
  assert.deepEqual(offTheBat.map(runsFor), [1, 2, 3, 4, 6]);
  assert.deepEqual(scoring.filter((r) => !offTheBat.includes(r)), ['wide', 'noball', 'bye', 'legbye']);
});

test('a four is a boundary: only 4 and 6 are, and a four adds four runs, is a legal ball and keeps the strike', () => {
  assert.deepEqual(RESULTS.filter(isBoundary), ['4', '6']);
  const { ball, next } = bowl(newMatch(1), '4');
  assert.deepEqual([ball.runs, next.score, next.ball, next.wickets, next.striker], [4, 4, 1, 0, 0]);
});

test('a wicket brings in the next batter, and the tenth ends the innings', () => {
  assert.deepEqual([play(['caught']).striker, play(['caught']).nonStriker], [2, 1]);
  const s = play(Array(10).fill('bowled'));
  assert.deepEqual([s.innings, s.target, s.score, s.wickets], [2, 1, 0, 0]);
});

test('passing the target ends the match and the next one starts', () => {
  const s = play(['4', ...Array(10).fill('bowled')] as Result[]);
  assert.equal(s.target, 5);
  const win = bowl(play(['4'], s), '1');
  assert.deepEqual([win.inningsOver, win.next.loop, win.next.innings], [true, 2, 1]);
});

test('the open over is always the next one that has not started', () => {
  assert.equal(openOver(newMatch(1)).over, 1);
  assert.equal(openOver(play(['wide'])).over, 2);
  assert.equal(openOver(play(Array(6).fill('0'))).over, 2);
  assert.deepEqual(openOver({ ...newMatch(1), over: 20, ball: 1 }), { loop: 1, innings: 2, over: 1 });
  assert.deepEqual(openOver({ ...newMatch(1), innings: 2, over: 20, ball: 1 }), { loop: 2, innings: 1, over: 1 });
});

test('prediction buckets and points', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 30].map(bucketFor), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  assert.deepEqual([pointsFor('6-10', 8), pointsFor('0-5', 8), pointsFor('11+', 8), pointsFor('0-5', 11)], [10, 3, 3, 0]);
});

test('1,000 matches: totals add up, limits hold, and every finished over is reported once', () => {
  let s = newMatch(1);
  let innings: Ball[] = [];
  let finishedRuns = 0;
  while (s.loop <= 1000) {
    const { ball, next, finished, inningsOver } = bowl(s, pickResult(roll('x'.repeat(32), s.loop, s.delivery)));
    innings.push(ball);
    finishedRuns += finished?.runs ?? 0;
    assert.ok(ball.striker <= 10 && ball.nonStriker <= 10 && ball.striker !== ball.nonStriker);
    if (inningsOver) {
      assert.equal(innings.reduce((n, b) => n + b.runs, 0), ball.score);
      assert.equal(finishedRuns, ball.score);
      assert.equal(innings.filter((b) => isWicket(b.result)).length, ball.wickets);
      assert.ok(innings.filter((b) => isLegal(b.result)).length <= 120 && ball.wickets <= 10);
      innings = [];
      finishedRuns = 0;
    }
    s = next;
  }
});

test('the same secret gives the same ball, a different one does not', () => {
  assert.equal(roll('a', 3, 9), roll('a', 3, 9));
  assert.notEqual(roll('a', 3, 9), roll('b', 3, 9));
});
