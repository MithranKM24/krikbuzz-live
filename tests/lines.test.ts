import { emptyDatabase } from './setup.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, mock, test } from 'node:test';
import { applySchema, db, feedDb, tx } from '../server/src/db.ts';
import { asText, commentaryFor, loadCatalogue, MODEL, seal } from '../server/src/modules/ai/catalogue.ts';
import { loadLines, problemWith, withRoles, writePair } from '../server/src/modules/ai/lines.ts';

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
    ['Vale scores a bye as the ball from Sharda goes through.', 'bye', 'wrong scoring'],
    ['Vale is gone! Sharda gives away a single.', '1', 'false wicket'],
  ];
  for (const [line, result, why] of bad) assert.equal(problemWith(line, facts(result)), why, line);
});

test('the writer saves only lines that pass the checks', async () => {
  const lines = [
    { result: '0', line: 'Sharda to Vale, solid defence and no run.' },
    { result: '0', line: 'Vale offers nothing to Sharda, no run.' },
    { result: '4', line: 'Vale smashes Sharda through midwicket for four.' },
  ];
  const fake = mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ lines }) } }], usage: { total_tokens: 100 } }));
  await writePair({ innings: 1, striker: 0, bowler: 0 }, MODEL);
  fake.mock.restore();
  const { rows } = await db.query('SELECT result, version, model FROM commentary_lines ORDER BY id');
  assert.deepEqual(rows, [{ result: '0', version: 1, model: MODEL }, { result: '0', version: 2, model: MODEL }]);
});

test('a saved line that fails the checks is kept but not used, and gets replaced', async () => {
  const pair = { innings: 1 as const, striker: 1, bowler: 0 }; // Rohan Pike facing Eli Sharda
  const save = 'INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model) VALUES (1, 1, 0, $1, 1, $2, $3) RETURNING id';
  const bad = 'Pike is stumped by Sharda!';
  await db.query(save, ['stumped', bad, MODEL]);
  await loadLines();
  const good = 'Pike wanders forward against Sharda and is stumped.';
  const asked: string[] = [];
  const fake = mock.method(globalThis, 'fetch', async (_: unknown, init: RequestInit) => {
    asked.push(/stumped: (\d) different/.exec(JSON.parse(String(init.body)).messages.at(-1).content)![1]!);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ lines: [{ result: 'stumped', line: good }] }) } }], usage: { total_tokens: 100 } });
  });
  await writePair(pair, MODEL);
  await writePair(pair, MODEL);
  fake.mock.restore();
  // Two are wanted and one spare is asked for. The bad line does not count as one of the two, the good one does.
  assert.deepEqual(asked, ['3', '2']);
  assert.deepEqual((await db.query('SELECT version, line FROM commentary_lines WHERE batter = 1 ORDER BY id')).rows, [{ version: 1, line: bad }, { version: 2, line: good }]);

  // What a ball shows if a person approved the line. The bad one is never shown, even then.
  const quiet = mock.method(console, 'error', () => {});
  const file = join(mkdtempSync(join(tmpdir(), 'lines-')), 'commentary.json');
  const shown = async (line: string) => {
    const { rows } = await db.query('SELECT id FROM commentary_lines WHERE line = $1', [line]);
    const ball = { ...pair, result: 'stumped' as const };
    writeFileSync(file, asText(seal([{ id: rows[0].id, result: 'stumped', sentence: withRoles(line, ball, '{batter}', '{bowler}'), innings: 1, batter: 1, bowler: 0, original: line, reviewer: 'test reviewer' }])));
    await loadCatalogue(file);
    const { sentenceId, text } = await tx(db, (c) => commentaryFor(c, 'demo', 1, { ...ball, loop: 1, over: 1, ball: 1, nonStriker: 0, runs: 0, score: 0, wickets: 1 }));
    return [sentenceId === rows[0].id, sentenceId, text] as const;
  };
  const [, none, template] = await shown(bad);
  assert.equal(none, null);
  assert.match(template, /^Eli Sharda to \w+ Pike: out, stumped\.$/);
  const [itsOwn, , text] = await shown(good);
  assert.deepEqual([itsOwn, text], [true, good]);
  assert.equal(quiet.mock.callCount(), 1); // the reason the bad one was left out
  quiet.mock.restore();
});

test('errors that can be proved are rejected', () => {
  const bad: [string, string, string][] = [
    ['names', '4', 'Pike hits Sharda for four.'],
    ['names', '4', 'Vale hits Pillai for four.'],
    ['names', '4', 'Dev Vale hits Sharda for four.'],
    ['names', 'lbw', 'Sharda traps Vale in front, vale is lbw!'],
    ['result missing', '4', 'Vale plays that ball from Sharda well.'],
    ['another result', '1', 'Vale takes a single, not a six, off Sharda.'],
    ['false wicket', '1', 'Vale is gone! Sharda gives away a single.'],
    ['wrong role', '4', 'Sharda hits Vale for four.'],
    ['wrong role', 'bowled', 'Sharda is bowled by Vale.'],
    ['wrong role', '6', "Vale launches a six off Sharda's bowler."],
    ['wrong scoring', 'bye', 'Sharda concedes a bye as Vale misses.'],
    ['wrong scoring', 'bye', 'Vale misses, and a bye is awarded against Sharda.'],
    ['wrong scoring', 'legbye', 'The ball from Sharda brushes him, leg bye for Vale.'],
    ['wrong scoring', 'bye', 'Vale scores a bye off Sharda.'],
    ['impossible', '4', 'Vale sends the ball from Sharda soaring for four.'],
    ['impossible', '6', "Sharda's ball rockets past Vale for a six."],
    ['impossible', '2', 'Vale takes two off Sharda and rotates the strike.'],
    ['impossible', 'lbw', "Vale is lbw, and Sharda's ball hits the stumps."],
    ['impossible', 'stumped', 'Vale is stumped by Sharda!'],
    ['invented detail', '4', 'Vale drives Sharda through the covers for four.'],
    ['not a clean line', 'caught', 'Vale is caught (typo) off Sharda.'],
    ['not a clean line', '0', 'Sharda to Vale, no run, no run run.'],
  ];
  for (const [why, r, line] of bad) assert.equal(problemWith(line, facts(r)), why, line);
});

test('true lines that look like those are not rejected', () => {
  const good: [string, string][] = [
    ['noball', 'Sharda has bowled a no-ball, and Vale will face another delivery.'],
    ['bye', 'Vale fails to connect against Sharda, and they run a bye.'],
    ['bye', "Vale misses, and it is a bye for Vale's side off Sharda."],
    ['wide', 'Sharda sends that one well wide of the stumps, and Vale leaves it.'],
    ['1', 'A ball bowled by Sharda is worked away by Vale for a single.'],
    ['runout', 'The bails are off, and Vale is run out in the over from Sharda.'],
    ['stumped', 'The wicketkeeper breaks the wicket, and Vale is stumped off Sharda.'],
    ['stumped', "Vale is stumped by Sharda's clever delivery."],
    ['lbw', "Vale is lbw, and Sharda's delivery would have hit the stumps."],
    ['bowled', 'Vale misses, and Sharda hits the stumps, bowled!'],
  ];
  for (const [r, line] of good) assert.equal(problemWith(line, facts(r)), null, line);
});
