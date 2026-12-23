import { emptyDatabase } from './setup.ts';
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { lineById, nextLineId, problemWith, writePair } from '../server/src/modules/ai/lines.ts';

before(async () => { await emptyDatabase(); await applySchema(); });
after(() => Promise.all([db.end(), feedDb.end()]));

// Innings 1, Vale facing Rathore's team: bowler 0 is Eli Sharda.
const facts = (result: any) => ({ innings: 1 as const, striker: 0, bowler: 0, result });

test('lines that agree with the facts pass', () => {
  assert.equal(problemWith('Sharda to Vale, and Vale hammers it away for four!', facts('4')), null);
  assert.equal(problemWith('Sharda roars in delight as Vale is caught!', facts('caught')), null);
  assert.equal(problemWith('Sharda sees Vale scramble a leg bye.', facts('legbye')), null);
});

test('lines that invent or contradict are rejected', () => {
  const bad: [string, string, string][] = [
    ['Sharda to Vale, four runs to bring up his 50!', '4', 'invented detail'],
    ['Vale drives Sharda through the covers for four.', '4', 'invented detail'],
    ['Sharda to Pike, hit away for four.', '4', 'names'],
    ['Sharda bowls to Vale and it is well played.', '4', 'result missing'],
    ['Vale takes a single off Sharda, not a six.', '1', 'another result'],
    ['That is enormous from Vale, a mighty six against Sharda!', '6', 'copied example'],
    ['Oh dear, Vale is trapped in front by Sharda and is lbw.', 'lbw', 'copied example'],
    ['Sharda oversteps and Vale lets a wide go.', 'wide', 'another result'],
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
