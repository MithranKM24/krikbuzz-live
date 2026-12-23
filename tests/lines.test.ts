import { emptyDatabase } from './setup.ts';
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { lineById, loadLines, nextLineId, problemWith, writePair } from '../server/src/modules/ai/lines.ts';

before(async () => { await emptyDatabase(); await applySchema(); });
after(() => Promise.all([db.end(), feedDb.end()]));

// Innings 1, Vale facing Rathore's team: bowler 0 is Eli Sharda.
const facts = (result: any) => ({ innings: 1 as const, striker: 0, bowler: 0, result });

test('lines that agree with the facts pass', () => {
  assert.equal(problemWith('Sharda to Vale, and Vale hammers it away for four!', facts('4')), null);
  assert.equal(problemWith('Sharda roars in delight as Vale is caught!', facts('caught')), null);
  assert.equal(problemWith("Vale is stumped by Sharda's clever delivery.", facts('stumped')), null);
  assert.equal(problemWith('Sharda sees Vale scramble a leg bye.', facts('legbye')), null);
});

test('lines that invent or contradict are rejected', () => {
  const bad: [string, string, string][] = [
    ['Sharda to Vale, four runs in the fifty partnership!', '4', 'invented detail'],
    ['Vale drives Sharda through the covers for four.', '4', 'invented detail'],
    ['Sharda to Pike, hit away for four.', '4', 'names'],
    ['Sharda bowls to Vale and it is well played.', '4', 'result missing'],
    ['Vale takes a single off Sharda, not a six.', '1', 'another result'],
    ['That is enormous from Vale, a mighty six against Sharda!', '6', 'copied example'],
    ['Oh dear, Vale is trapped in front by Sharda and is lbw.', 'lbw', 'copied example'],
    ['Sharda oversteps and Vale lets a wide go.', 'wide', 'another result'],
    ['Vale steps forward, Sharda removes the bails, stumped!', 'stumped', 'impossible'],
    ['Vale steps forward and is stumped by Sharda!', 'stumped', 'impossible'],
    ['Vale scores a two against Sharda, rotating the strike nicely.', '2', 'impossible'],
    ['Vale sends the ball from Sharda soaring for a four.', '4', 'impossible'],
    ["Vale is caught off Shardar's (typo) no, correct: Sharda's delivery!", 'caught', 'not a clean line'],
    ['Sharda to Vale, four runs to bring up his 50!', '4', 'not a clean line'],
    ['Vale hits Sharda for four, and Kohli applauds.', '4', 'names'],
    ['Vale scores a bye as the ball from Sharda goes through.', 'bye', 'impossible'],
    ['Vale is gone! Sharda gives away a single.', '1', 'false wicket'],
  ];
  for (const [line, result, why] of bad) assert.equal(problemWith(line, facts(result)), why, line);
});

test('only checked lines are saved, and versions are used in turn', async () => {
  const lines = [
    { result: '0', line: 'Sharda to Vale, solid defence and no run.' },
    { result: '0', line: 'Vale offers nothing to Sharda, no run.' },
    { result: '4', line: 'Vale smashes Sharda through midwicket for four.' },
  ];
  const fake = mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ lines }) } }], usage: { total_tokens: 100 } }));
  await writePair({ innings: 1, striker: 0, bowler: 0 }, 'test-model');
  fake.mock.restore();
  const { rows } = await db.query('SELECT result, version, model FROM commentary_lines ORDER BY id');
  assert.deepEqual(rows, [{ result: '0', version: 1, model: 'test-model' }, { result: '0', version: 2, model: 'test-model' }]);
  const shown = [1, 2, 3].map(() => lineById(nextLineId(facts('0')))!.line);
  assert.deepEqual(shown, [lines[0]!.line, lines[1]!.line, lines[0]!.line]);
  assert.equal(nextLineId(facts('4')), null);
});

test('a saved line that fails the checks is kept but not used, and gets replaced', async () => {
  const pair = { innings: 1 as const, striker: 1, bowler: 0 }; // Dev Pike facing Eli Sharda
  const save = 'INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model) VALUES (1, 1, 0, $1, 1, $2, $3) RETURNING id';
  const { rows } = await db.query(save, ['stumped', 'Pike is stumped by Sharda!', 'old']);
  await loadLines();
  assert.equal(nextLineId({ ...pair, result: 'stumped' }), null);
  assert.equal(lineById(rows[0].id)!.line, 'Pike is stumped by Sharda!');
  const good = 'Pike wanders forward against Sharda and is stumped.';
  const fake = mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ lines: [{ result: 'stumped', line: good }] }) } }], usage: { total_tokens: 100 } }));
  await writePair(pair, 'test-model');
  fake.mock.restore();
  assert.equal(lineById(nextLineId({ ...pair, result: 'stumped' }))!.line, good);
  assert.deepEqual((await db.query('SELECT version FROM commentary_lines WHERE batter = 1 ORDER BY id')).rows, [{ version: 1 }, { version: 2 }]);
});
