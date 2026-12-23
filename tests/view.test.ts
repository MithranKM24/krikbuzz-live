import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveBall } from '../shared/cricket.ts';
import { addBalls, badge, byOver, overs, scoreboard } from '../web/src/view.ts';

const ball = (b: Partial<LiveBall>): LiveBall => ({
  type: 'ball', seq: 1, match: 1, innings: 1, over: 1, ball: 1, batter: 'Arjun Vale', bowler: 'Eli Sharda',
  result: '1', runs: 1, score: 1, wickets: 0, text: '', ai: true, at: 0, ...b,
});

test('overs are written the way cricket writes them', () => {
  assert.equal(overs(ball({ over: 1, ball: 3 })), '0.3');
  assert.equal(overs(ball({ over: 4, ball: 6 })), '4.0');
});

test('the chase shows runs needed and balls left, then the winner', () => {
  const first = ball({ innings: 1, over: 20, ball: 6, score: 150 });
  const s = scoreboard([first, ball({ innings: 2, over: 11, ball: 2, score: 100, seq: 2 })]);
  assert.equal(s.target, 151);
  assert.equal(s.chase, 'Need 51 from 58 balls');
  assert.equal(s.runRate, '9.68');
  assert.equal(scoreboard([first, ball({ innings: 2, score: 152 })]).chase, 'Highland Hawks win');
  const end = (b: Partial<LiveBall>) => scoreboard([first, ball({ innings: 2, over: 20, ball: 6, ...b })]).chase;
  assert.equal(end({ score: 140 }), 'Coastal Kings win by 10 runs');
  assert.equal(end({ score: 149, over: 15, wickets: 10 }), 'Coastal Kings win by 1 run');
  assert.equal(end({ score: 150 }), 'Match tied');
});

test('a new match replaces the old one, and overs are grouped newest first', () => {
  const shown = addBalls([ball({ seq: 1 })], [ball({ seq: 2 }), ball({ seq: 3, match: 2 }), ball({ seq: 4, match: 2, over: 2, result: 'wide' })]);
  assert.deepEqual(shown.map((b) => b.seq), [3, 4]);
  assert.deepEqual(byOver(shown).map((o) => [o.over, o.runs]), [[2, 1], [1, 1]]);
  assert.equal(badge(shown[1]!), 'wd');
});
