import { emptyDatabase, env, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import WebSocket from 'ws';
import { asWritten, complete, entry } from './catalogue-data.ts';
import { newMatch, bowl, RESULTS, TEAMS } from '../shared/cricket.ts';
import { applySchema, db, feedDb, tx } from '../server/src/db.ts';
import { asText, commentaryFor, catalogueProblems, coverage, fill, loadCatalogue, MODEL, NEEDED, PAIRS, seal, sourceProblems, type Catalogue, type Entry } from '../server/src/modules/ai/catalogue.ts';
import { problemWith } from '../server/src/modules/ai/lines.ts';

beforeEach(async () => { await emptyDatabase(); await applySchema(); });
after(() => Promise.all([db.end(), feedDb.end()]));

const folder = mkdtempSync(join(tmpdir(), 'catalogue-'));
const save = (c: unknown, text = asText(c as Catalogue)) => { const file = join(folder, `${Math.random()}.json`); writeFileSync(file, text); return file; };
const table = async () => (await db.query('SELECT * FROM commentary_lines ORDER BY id')).rows;
const write = async (lines: Entry[], model = MODEL) => {
  await db.query(...(asWritten(lines, model) as unknown as [string, unknown[]]));
  await db.query("SELECT setval(pg_get_serial_sequence('commentary_lines', 'id'), (SELECT max(id) FROM commentary_lines))");
};
const good = complete();

test('the release check wants enough approved sentences for every result, and finds each kind of bad entry', () => {
  assert.deepEqual(catalogueProblems(good), []);
  assert.equal(RESULTS.length, 15);
  for (const r of RESULTS) {
    const one = good.lines.findIndex((e) => e.result === r);
    assert.deepEqual(catalogueProblems(seal(good.lines.toSpliced(one, 1))), [`${r}: ${NEEDED[r] - 1} sentences, ${NEEDED[r]} needed`]);
  }
  /** What is wrong with the file when its first sentence, a dot ball, is changed, even if the checksum is calculated again. */
  const change = (to: Partial<Entry>) => catalogueProblems(seal([{ ...good.lines[0]!, ...to }, ...good.lines.slice(1)]))[0]!;
  /** A sentence written by hand, with an original that agrees with it. */
  const words = (sentence: string) => change({ sentence, original: fill(sentence, { ...good.lines[0]!, striker: good.lines[0]!.batter }) });
  assert.match(change({ sentence: '{bowler} keeps {batter} quiet, a dot ball.' }), /^not the words of the AI/);
  assert.match(change({ original: 'Words that were edited.' }), /^not the words of the AI/);
  assert.match(change({ reviewer: ' ' }), /^not approved by a person/);
  assert.match(change({ result: '4' }), /^result missing/);
  assert.match(change({ batter: 11 }), /^not a commentary catalogue/);
  assert.match(change({ result: 'five' as '4' }), /^not a commentary catalogue/);
  assert.match(words('{bowler} is unlucky, no run for a {batter}.'), /^a or an before a name/);
  assert.match(words('{bowler} stops {batter}, and he gets no run.'), /^the data does not hold gender/);
  assert.match(words('{bowler} keeps it tight, and it is a dot ball.'), /^names/);
  assert.match(words('{batter} drives {bowler}, no run.'), /^invented detail/);
  assert.match(words('{batter} bowls to {bowler}, a dot ball.'), /^wrong role/);
  for (const s of ['{batter} rotates the strike off {bowler}, no run.', 'No run for {batter}, {bowler} has an extra delivery.', '{bowler} concedes a pair to {batter}, no run.', "No run for {batter}, {bowler}'s effort rewarded."])
    assert.match(words(s), /^not always true/);
  const runOut = good.lines.findIndex((e) => e.result === 'runout');
  const blames = "{bowler}'s ball leads to {batter}'s run out.";
  assert.match(catalogueProblems(seal(good.lines.with(runOut, { ...good.lines[runOut]!, sentence: blames, original: fill(blames, { ...good.lines[runOut]!, striker: good.lines[runOut]!.batter }) })))[0]!, /^not always true/);
  assert.match(change(good.lines[1]!), /^repeated/);
  const edited = structuredClone(good);
  edited.lines[0]!.reviewer = 'someone else';
  assert.deepEqual(catalogueProblems(edited), ['the file was changed after it was built']);
  for (const c of [{ ...good, model: 'template' }, { ...good, provider: 'someone else' }, {}, null]) assert.match(catalogueProblems(c)[0]!, /^not a commentary catalogue/);
});

test('names go in the right place for all 110 pairs of players, and nothing else changes', () => {
  assert.equal(PAIRS.length, 110);
  for (const e of good.lines) for (const p of PAIRS) {
    // Worked out here from the team lists alone, without the code that is tested.
    const [batting, bowling] = p.innings === 1 ? [TEAMS[0], TEAMS[1]] : [TEAMS[1], TEAMS[0]];
    const [batter, bowler] = [batting.players[p.striker]!.split(' ')[1]!, bowling.players[6 + p.bowler]!.split(' ')[1]!];
    assert.equal(fill(e.sentence, p), e.sentence.split('{batter}').join(batter).split('{bowler}').join(bowler));
  }
});

test('a sentence is refused for each of the 14 other results', () => {
  for (const e of good.lines) for (const result of RESULTS) {
    const why = problemWith(fill(e.sentence, PAIRS[0]!), { ...PAIRS[0]!, result });
    if (result === e.result) assert.equal(why, null); else assert.ok(why, `${e.sentence} for ${result}`);
  }
});

test('loading adds each line once, however many servers start, and never changes a saved line', async () => {
  await write([entry(1, '0', 30), entry(2, '4', 30)]);
  const before = await table();
  const file = save(good);
  await Promise.all([loadCatalogue(file), loadCatalogue(file), loadCatalogue(file)]);
  await loadCatalogue(file);
  const rows = await table();
  assert.deepEqual(rows.slice(0, 2), before);
  assert.equal(rows.length, 2 + good.lines.length);
  assert.deepEqual(coverage(), { ballTypes: 1_650, ballTypesWithAiLine: 1_650, aiSentences: good.lines.length });
  // Where the writer's own lines are, they are used and nothing is added.
  await emptyDatabase();
  await applySchema();
  await write(good.lines);
  await loadCatalogue(file);
  assert.equal((await table()).length, good.lines.length);
});

test('a line is only taken for AI if the writer saved it, and loading a file cannot make it look so', async () => {
  await write(good.lines);
  assert.deepEqual(await sourceProblems(good.lines), []);
  const forged = seal([...good.lines, { ...entry(9_999, '6', 40), sentence: '{batter} hits a six off {bowler}.', innings: 1, batter: 0, bowler: 0, original: 'Vale hits a six off Sharda.' }]);
  assert.deepEqual(catalogueProblems(forged), []); // the file alone looks perfect, checksum included
  assert.equal((await sourceProblems(forged.lines)).length, 1);
  await loadCatalogue(save(forged)); // now the line is in the database
  const { id } = (await table()).find((r) => r.line === 'Vale hits a six off Sharda.');
  assert.equal((await sourceProblems([{ ...forged.lines.at(-1)!, id }])).length, 1);
  await db.query("UPDATE commentary_lines SET line = line || '!' WHERE id = 1"); // the words changed after they were approved
  assert.equal((await sourceProblems(good.lines)).length, 1);
});

test('a missing, broken or changed file means labelled templates, never a crash or an unchecked line', async (t) => {
  const quiet = t.mock.method(console, 'error', () => {});
  const changed = structuredClone(good);
  changed.lines[0]!.reviewer = 'someone else';
  for (const file of [join(folder, 'nothing.json'), save(null, '{"lines":['), save(null, '{}'), save(changed), save({ ...good, model: 'template' })]) {
    await loadCatalogue(file);
    assert.equal(coverage().aiSentences, 0);
  }
  assert.equal((await table()).length, 0);
  await loadCatalogue(save(seal([{ ...good.lines[0]!, reviewer: '' }, ...good.lines.slice(1)])));
  assert.equal(coverage().aiSentences, good.lines.length - 1); // one bad entry does not take the others with it
  assert.equal(quiet.mock.callCount(), 5);
});

const history = async (port: number) => ((await (await fetch(`http://localhost:${port}/api/matches/demo/balls`)).json()) as { balls: any[] }).balls;
const listen = (port: number, since = '') => {
  const seen: any[] = [];
  const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=demo${since}`);
  ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.type === 'ball') seen.push(m); });
  return { seen, ws };
};
const until = async (ok: () => boolean | Promise<boolean>) => { while (!(await ok())) await new Promise((r) => setTimeout(r, 20)); };
const words = (b: any) => `${b.seq} ${b.ai} ${b.text}`;
/** Which sentence of the catalogue a ball shows. */
const shown = (b: any) => good.lines.findIndex((e) => e.result === b.result && e.sentence.replace('{batter}', b.batter.split(' ')[1]).replace('{bowler}', b.bowler.split(' ')[1]) === b.text);

test('a ball has the same words live, on another server, in the history, on reconnecting and after a restart', { timeout: 60_000 }, async () => {
  // Fake AI: a real server with a key, where any call to Groq would be written to a file.
  const calls = join(folder, 'calls.txt');
  writeFileSync(calls, '');
  const spy = join(folder, 'spy.mjs');
  writeFileSync(spy, `import { appendFileSync } from 'node:fs'; globalThis.fetch = async (u) => { appendFileSync(${JSON.stringify(calls)}, String(u)); throw new Error('no network'); };`);
  // Saved but not approved: an AI line of the writer, and a line somebody typed in.
  await write([entry(1, '0', 35), entry(2, '1', 35)]);
  await write([entry(3, '0', 34)], 'someone');
  const start = () => startServer({ COMMENTARY_FILE: file, GROQ_API_KEY: 'not-a-key', NODE_OPTIONS: `--import=${spy}` });
  const file = save(good);
  const servers = await Promise.all([start(), start()]);
  const live = servers.map((s) => listen(s.port));
  await until(() => live.every((l) => l.seen.length > 400));
  live[0]!.ws.terminate();
  const cut = live[0]!.seen.at(-1)!.seq;
  await until(() => live[1]!.seen.at(-1)!.seq > cut + 100);
  const again = listen(servers[0]!.port, `&since=${cut}`);
  await until(() => again.seen.length > 100);
  const all = await history(servers[1]!.port);
  const bySeq = new Map(all.map((b) => [b.seq, words(b)]));
  for (const b of [...live[0]!.seen, ...live[1]!.seen, ...again.seen]) if (bySeq.has(b.seq)) assert.equal(words(b), bySeq.get(b.seq));
  again.ws.terminate(); live[1]!.ws.terminate();
  await Promise.all(servers.map((s) => s.kill()));

  const restarted = await start();
  await until(async () => (await history(restarted.port)).length > all.length + 300);
  const later = await history(restarted.port);
  await restarted.kill();
  assert.deepEqual(later.slice(0, all.length).map(words), all.map(words));
  assert.ok(later.every((b) => b.ai && shown(b) >= 0)); // every ball, only approved sentences, only for their own result
  // Each result goes through all its sentences before one comes back, also across the two servers and the restart.
  for (const r of RESULTS) {
    const turns = later.filter((b) => b.result === r).map(shown);
    const first = good.lines.findIndex((e) => e.result === r);
    assert.deepEqual(turns, turns.map((_, i) => first + (i % NEEDED[r])), r);
  }
  assert.equal(readFileSync(calls, 'utf8'), ''); // no request to anyone, although a key was set
});

/** Plays until there are so many balls. `fresh` are the ones bowled with this file. */
const play = async (file: string, balls: number) => {
  const old = (await db.query('SELECT count(*)::int AS n FROM balls')).rows[0].n as number;
  const s = await startServer({ COMMENTARY_FILE: file });
  await until(async () => (await history(s.port)).length >= balls);
  const all = await history(s.port);
  await s.kill();
  return Object.assign(all, { fresh: all.slice(old) });
};

test('no change to the file changes a ball that was bowled, and templates stay templates', { timeout: 60_000 }, async () => {
  const before = await play(save(good), 200);
  const gone = shown(before.find((b) => b.result === '1'));
  const without = await play(save(seal(good.lines.toSpliced(gone, 1).reverse())), before.length + 200);
  assert.deepEqual(without.slice(0, before.length).map(words), before.map(words));
  assert.ok(without.fresh.length && without.fresh.every((b) => b.ai && shown(b) !== gone)); // but it is not used for new balls
  const missing = await play(join(folder, 'nothing.json'), without.length + 50);
  assert.deepEqual(missing.slice(0, without.length).map(words), without.map(words));
  assert.ok(missing.fresh.length && missing.fresh.every((b) => !b.ai && / to .*: /.test(b.text)));
  const back = await play(save(good), missing.length + 50);
  assert.deepEqual(back.slice(0, missing.length).map(words), missing.map(words)); // a template is never turned into AI later
  assert.ok(back.fresh.length && back.fresh.every((b) => b.ai));
});

test('two servers with different files show the same words for every ball', { timeout: 60_000 }, async () => {
  const servers = await Promise.all([save(good), save(seal(good.lines.toReversed())), join(folder, 'nothing.json')].map((f) => startServer({ COMMENTARY_FILE: f })));
  const live = servers.map((s) => listen(s.port, '&since=0'));
  await until(() => live.every((l) => l.seen.length >= 300));
  const [a, b, c] = live.map((l) => l.seen.slice(0, 300).map(words));
  live.forEach((l) => l.ws.terminate());
  const late = listen(servers[2]!.port, '&since=150');
  await until(() => late.seen.length >= 150);
  late.ws.terminate();
  await Promise.all(servers.map((s) => s.kill()));
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  assert.deepEqual(late.seen.slice(0, 150).map(words), a!.slice(150));
});

test('a serious mistake can be taken out of old balls, which then show a labelled template, and nothing else changes', { timeout: 60_000 }, async () => {
  const before = await play(save(good), 200);
  const wrong = shown(before.find((b) => b.result === '1'));
  const { rows } = await db.query('SELECT sentence_id FROM balls WHERE seq = $1', [before.find((b) => shown(b) === wrong).seq]);
  const saved = async () => (await db.query('SELECT to_jsonb(b) - $1 AS b FROM balls b ORDER BY seq', ['text'])).rows;
  const rest = await saved();
  await db.query('UPDATE balls SET text = NULL WHERE sentence_id = $1', [rows[0].sentence_id]); // the statement in the README
  assert.deepEqual(await saved(), rest);
  const after = await play(save(seal(good.lines.toSpliced(wrong, 1))), before.length + 100);
  for (const [i, b] of before.entries()) {
    if (shown(b) === wrong) assert.match(words(after[i]), /^\d+ false .* to .*: one run\.$/);
    else assert.equal(words(after[i]), words(b));
  }
});

test('a database from before keeps every row, and its old balls show labelled templates', async () => {
  await write(good.lines.slice(0, 5));
  await db.query('ALTER TABLE balls DROP COLUMN sentence_id, DROP COLUMN text');
  await db.query(`INSERT INTO matches (id, last_seq, state, open_loop, open_innings, open_over) VALUES ('demo', 2, $1, 2, 1, 1)`, [newMatch(2)]);
  // The first ball points to a line, as the earlier version saved it. That line was written for other players and nobody approved it.
  await db.query(`INSERT INTO balls (match_id, seq, loop, line_id, innings, over, ball, striker, non_striker, bowler, result, runs, score, wickets)
    VALUES ('demo', 1, 1, 1, 1, 1, 1, 0, 1, 0, '0', 0, 0, 0), ('demo', 2, 1, NULL, 1, 1, 2, 0, 1, 0, '4', 4, 4, 0)`);
  const rows = async () => (await db.query("SELECT to_jsonb(b) - 'sentence_id' - 'text' AS b FROM balls b ORDER BY seq")).rows;
  const [before, lines] = [await rows(), await table()];
  await Promise.all([applySchema(), applySchema()]);
  await applySchema();
  assert.deepEqual([await rows(), await table()], [before, lines]);
  assert.equal((await db.query("SELECT 1 FROM pg_constraint WHERE conrelid = 'balls'::regclass AND contype = 'f'")).rowCount, 3); // not added again
  const all = await play(save(good), 20);
  assert.deepEqual(all.slice(0, 2).map(words), ['1 false Eli Sharda to Arjun Vale: no run.', '2 false Eli Sharda to Arjun Vale: four runs.']);
  assert.ok(all.slice(2).every((b) => b.ai));
});

test('a ball gets a sentence of its own result, and a template is never saved as AI', async () => {
  await loadCatalogue(save(good));
  const words = (result: (typeof RESULTS)[number]) => tx(db, (c) => commentaryFor(c, 'demo', 1, bowl(newMatch(1), result).ball));
  for (const r of RESULTS) {
    const { sentenceId, text } = await words(r);
    assert.ok(sentenceId && good.lines.some((e) => e.result === r && fill(e.sentence, { innings: 1, striker: 0, bowler: 0 }) === text), text);
  }
  await loadCatalogue(join(folder, 'nothing.json'));
  for (const r of RESULTS) assert.match(JSON.stringify(await words(r)), /^\{"sentenceId":null,"text":"Eli Sharda to Arjun Vale: /);
});

test('the catalogue is built only from what the reviewer marked with y, word for word', async () => {
  await write(good.lines);
  const out = join(folder, 'built.json');
  const run = (list: string, ...args: string[]) => {
    const file = join(folder, 'list.txt');
    writeFileSync(file, list);
    const r = spawnSync(process.execPath, ['scripts/commentary.ts', ...(args.length ? args : ['build', file, '--reviewer=Ann']), `--out=${out}`], { env: { ...process.env, DATABASE_URL: env.DATABASE_URL }, encoding: 'utf8' });
    return `${r.status} ${r.stdout}${r.stderr}`;
  };
  const row = (e: Entry, mark = 'y') => `${mark} | ${e.id} | ${e.result} | ${e.sentence} | a note`;
  const rows = good.lines.map((e) => row(e));
  assert.match(run(rows.join('\n'), 'check'), /^1 .*NOT READY/s); // no file yet
  for (const mark of ['n', '?']) assert.match(run([row(good.lines[0]!, mark), ...rows.slice(1)].join('\n')), /^1 .*0: 35 sentences, 36 needed/s);
  assert.match(run([row(good.lines[0]!, 'maybe'), ...rows.slice(1)].join('\n')), /^1 .*must start with y, n or \?/s);
  assert.match(run([row({ ...good.lines[0]!, sentence: '{bowler} to {batter}, a dot ball.' }), ...rows.slice(1)].join('\n')), /^1 .*not the saved line 1/s);
  assert.match(run(`# a comment\n\n${rows.join('\n')}`), /^0 .*READY.*says nothing about who wrote it.*evidence, not proof/s);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), seal(good.lines.map((e) => ({ ...e, reviewer: 'Ann' }))));
  assert.match(run('', 'check'), /^0 .*READY/s);
  await db.query('DELETE FROM commentary_lines WHERE id = 5');
  assert.match(run('', 'check'), /^1 .*not a saved AI line: 5/s); // the file is still fine, its source is gone
});
