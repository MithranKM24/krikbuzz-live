import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bowl, newMatch, openOver, pickResult, type LiveBall } from '../shared/cricket.ts';
import { addBalls, badge, byOver, openFor, overs, scoreboard, summaries } from '../web/src/view.ts';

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

test('the page offers exactly the over the server has open, after every ball of 300 matches', () => {
  let state = newMatch(1);
  let shown: LiveBall[] = [];
  let ends = 0;
  let n = 0;
  const roll = () => createHash('sha256').update(`view ${n++}`).digest().readUInt32BE(0) / 2 ** 32; // the same matches every time
  while (state.loop <= 300) {
    const { ball: b, next } = bowl(state, pickResult(roll()));
    shown = addBalls(shown, [ball({ match: b.loop, innings: b.innings, over: b.over, ball: b.ball, score: b.score, wickets: b.wickets })]);
    const { loop, innings, over } = openOver(next);
    assert.deepEqual(openFor(shown), { match: loop, innings, over });
    if (loop > b.loop && b.ball !== 6) ends++;
    state = next;
  }
  assert.ok(ends > 20); // matches that finished in the middle of an over were among them
});

test('an innings has a summary from its last ball on, and never before or in the next match: after every ball of 60 matches', () => {
  let state = newMatch(1);
  let shown: LiveBall[] = [];
  let first: LiveBall | undefined; // the last ball of the first innings
  let n = 0;
  const results = new Set<string>();
  let words: string[] = []; // of the first innings, which stay the same until the match is over
  while (state.loop <= 60) {
    const { ball: b, next, inningsOver } = bowl(state, pickResult(createHash('sha256').update(`summary ${n++}`).digest().readUInt32BE(0) / 2 ** 32));
    const now = ball({ match: b.loop, innings: b.innings, over: b.over, ball: b.ball, result: b.result, runs: b.runs, score: b.score, wickets: b.wickets, at: n });
    shown = addBalls(shown, [now]);
    if (b.innings === 1) first = inningsOver ? now : undefined;
    const figures = (last: LiveBall, result: string | null) => ({ innings: last.innings, score: last.score, wickets: last.wickets, legal: (last.over - 1) * 6 + last.ball, result, at: n });
    const [one, two] = summaries(shown).map((s) => { if (!s) return null; const { highlights, ai, ...rest } = s; assert.deepEqual([highlights.length, typeof ai], [3, 'boolean']); return rest; });
    if (b.innings === 1 && inningsOver) words = summaries(shown)[0]!.highlights;
    if (b.innings === 2) assert.deepEqual(summaries(shown)[0]!.highlights, words);
    const ended = b.innings === 2 && inningsOver;
    const lead = first ? first.score - b.score : 0;
    const result = lead < 0 ? 'Highland Hawks win' : lead ? `Coastal Kings win by ${lead} ${lead === 1 ? 'run' : 'runs'}` : 'Match tied';
    assert.deepEqual([one, two], [first ? figures(first, null) : null, ended ? figures(now, result) : null], `match ${b.loop}, ball ${shown.length}`);
    if (ended) results.add(result.replace(/ by .*/, ''));
    state = next;
  }
  assert.deepEqual([...results].sort(), ['Coastal Kings win', 'Highland Hawks win', 'Match tied']);
});
