import { emptyDatabase, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { batterName, bowlerName, RESULTS, type Result } from '../shared/cricket.ts';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { asText, catalogueProblems, exportCatalogue, importCatalogue, MODEL, type Catalogue } from '../server/src/modules/ai/catalogue.ts';

beforeEach(async () => { await emptyDatabase(); await applySchema(); });
after(() => Promise.all([db.end(), feedDb.end()]));

const SAY: Record<Result, string> = {
  '0': 'produces a dot ball', '1': 'concedes a single', '2': 'concedes two runs', '3': 'concedes three runs', '4': 'is hit for four', '6': 'is hit for six',
  wide: 'bowls a wide', noball: 'bowls a no-ball', bye: 'sees them run a bye', legbye: 'sees them run a leg bye',
  bowled: 'celebrates, bowled', caught: 'celebrates, caught', lbw: 'celebrates, lbw', runout: 'celebrates, run out', stumped: 'celebrates, stumped',
};
const surname = (name: string) => name.split(' ')[1]!;
/** Test data, not AI: one valid line for each of the 1,650 ball types. */
const complete = (): Catalogue => ({
  model: MODEL,
  exportedAt: '2026-12-23T00:00:00.000Z',
  lines: ([1, 2] as const).flatMap((innings) => Array.from({ length: 11 }, (_, batter) => [0, 1, 2, 3, 4].flatMap((bowler) =>
    RESULTS.map((r): Catalogue['lines'][number] => [innings, batter, bowler, r, `Facing ${surname(batterName(innings, batter))}, ${surname(bowlerName(innings, bowler))} ${SAY[r]}.`])))).flat(),
});
const folder = mkdtempSync(join(tmpdir(), 'catalogue-'));
const save = (c: Catalogue) => { const file = join(folder, `${Math.random()}.json`); writeFileSync(file, asText(c)); return file; };
const table = async () => (await db.query('SELECT innings, batter, bowler, result, version, line, model FROM commentary_lines ORDER BY id')).rows;

test('the release check passes only when all 1,650 ball types have a valid AI line', () => {
  const good = complete();
  assert.equal(good.lines.length, 1_650);
  assert.deepEqual(catalogueProblems(good), []);
  assert.deepEqual(catalogueProblems({ ...good, lines: good.lines.slice(1) }), ['no AI line: innings 1, Eli Sharda to Arjun Vale, 0']);
  assert.equal(catalogueProblems({ ...good, lines: [] }).length, 1_650);

  const swap = (line: Catalogue['lines'][number]) => catalogueProblems({ ...good, lines: [line, ...good.lines.slice(1)] });
  assert.match(swap([1, 0, 0, '0', 'Vale drives Sharda through the covers, no run.'])[0]!, /^invented detail/);
  assert.match(swap([1, 0, 0, '0', 'Vale takes a single off Sharda.'])[0]!, /^result missing/);
  assert.match(swap([1, 11, 0, '0', 'Facing Vale, Sharda produces a dot ball.'])[0]!, /^unknown ball type/);
  assert.match(catalogueProblems({ ...good, lines: [...good.lines, good.lines[0]!] })[0]!, /^repeated/);
  assert.match(catalogueProblems({ ...good, model: 'template' })[0]!, /^lines must come from/);
});

test('a fresh database gets every line once, however often and however many servers import it', async () => {
  const file = save(complete());
  const added = await Promise.all([importCatalogue(file), importCatalogue(file), importCatalogue(file)]);
  assert.deepEqual(added.sort((a, b) => a - b), [0, 0, 1_650]);
  assert.equal(await importCatalogue(file), 0);
  const rows = await table();
  assert.equal(rows.length, 1_650);
  assert.ok(rows.every((r) => r.model === MODEL && r.version === 1));
  assert.deepEqual((await exportCatalogue()).lines, complete().lines); // out again exactly as it went in
});

test('importing never changes a line that is there, and a bad old line does not keep a good one out', async () => {
  const add = 'INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model) VALUES (1, 0, 0, $1, 1, $2, $3)';
  await db.query(add, ['0', 'Sharda and Vale begin with a dot ball.', MODEL]);
  await db.query(add, ['stumped', 'Vale is stumped by Sharda!', MODEL]); // fails today's checks
  const before = await table();
  assert.equal(await importCatalogue(save(complete())), 1_650);
  const rows = await table();
  assert.deepEqual(rows.slice(0, 2), before);
  const forBall = (r: string) => rows.filter((x) => x.innings === 1 && x.batter === 0 && x.bowler === 0 && x.result === r).map((x) => x.version);
  assert.deepEqual([forBall('0'), forBall('stumped')], [[1, 2], [1, 2]]);
  const out = await exportCatalogue();
  assert.equal(out.lines.length, 1_651); // the bad line stays in the database and never ships
  assert.deepEqual(catalogueProblems(out), []);
});

test('lines that fail the checks or are not AI are refused on the way in', async () => {
  const c = complete();
  c.lines[0] = [1, 0, 0, '0', 'Vale drives Sharda for no run.'];
  assert.equal(await importCatalogue(save(c)), 1_649);
  await assert.rejects(importCatalogue(save({ ...c, model: 'template' })), /unexpected model/);
  assert.equal(await importCatalogue(join(folder, 'nothing-here.json')), 0);
});

test('a real server on that database shows AI lines on every ball, and labelled templates without them', async () => {
  const watch = async () => {
    const server = await startServer();
    let balls: any[] = [];
    while (balls.length < 300) balls = ((await (await fetch(`http://localhost:${server.port}/api/matches/demo/balls`)).json()) as any).balls;
    await server.kill();
    return balls;
  };
  assert.ok((await watch()).every((b) => b.ai === false && / to .*: /.test(b.text)));
  await emptyDatabase();
  await applySchema();
  await importCatalogue(save(complete()));
  assert.ok((await watch()).every((b) => b.ai === true && b.text.startsWith('Facing ')));
});
