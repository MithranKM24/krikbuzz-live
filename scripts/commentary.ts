// npm run commentary:build -- LIST --reviewer=NAME [--out=FILE]   writes the catalogue from the list a person marked
// npm run check:release                                           fails unless the catalogue is complete and every line is a saved AI line
//
// A line of the list is: mark | id | result | sentence | note. The mark is y (approved), n (rejected) or ? (not decided).
// Only y gets in. Both commands need the database that the writer filled.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { db, feedDb } from '../server/src/db.ts';
import { asText, CATALOGUE, catalogueProblems, seal, sourceProblems, type Catalogue, type Entry } from '../server/src/modules/ai/catalogue.ts';
import { withRoles } from '../server/src/modules/ai/lines.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { reviewer: { type: 'string', default: '' }, out: { type: 'string', default: CATALOGUE } } });
const [command, list] = positionals;

async function build(): Promise<Catalogue> {
  if (!list || !values.reviewer.trim()) throw new Error('give the marked list and --reviewer=NAME');
  const marks = readFileSync(list, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split('|').map((x) => x.trim()));
  const wrong = marks.find(([mark]) => !/^[yn?]$/i.test(mark!));
  if (wrong) throw new Error(`a line must start with y, n or ?: ${wrong.join(' | ')}`);
  const yes = marks.filter(([mark]) => /^y$/i.test(mark!));
  console.log(`${yes.length} approved, ${marks.filter(([m]) => /^n$/i.test(m!)).length} rejected, ${marks.filter(([m]) => m === '?').length} not decided`);
  const { rows } = await db.query('SELECT id, innings, batter, bowler, result, line FROM commentary_lines WHERE id = ANY($1)', [yes.map(([, id]) => Number(id))]);
  return seal(yes.map(([, id, result, sentence]): Entry => {
    const r = rows.find((x) => x.id === Number(id));
    // The approval is for the words that were read, so they must still be the ones that were saved.
    if (!r || r.result !== result || withRoles(r.line, { ...r, striker: r.batter }, '{batter}', '{bowler}') !== sentence) throw new Error(`not the saved line ${id}: ${sentence}`);
    return { id: r.id, result: r.result, sentence, innings: r.innings, batter: r.batter, bowler: r.bowler, original: r.line, reviewer: values.reviewer.trim() };
  }));
}

try {
  if (command !== 'build' && command !== 'check') throw new Error('say build or check');
  const c = command === 'build' ? await build() : (JSON.parse(readFileSync(values.out, 'utf8')) as Catalogue);
  const problems = catalogueProblems(c);
  if (!problems.length) problems.push(...(await sourceProblems(c.lines)));
  if (problems.length) throw new Error(`${problems.length} problems${command === 'build' ? ', nothing was written' : ''}. The first ones:\n  ${problems.slice(0, 8).join('\n  ')}`);
  if (command === 'build') {
    mkdirSync(dirname(values.out), { recursive: true });
    writeFileSync(values.out, asText(c));
  }
  console.log(`READY: ${c.lines.length} sentences approved by ${[...new Set(c.lines.map((e) => e.reviewer))].join(', ')} cover all 15 results
  The file was not changed by accident since it was built (checksum). That says nothing about who wrote it.
  Each original is, character for character, a line in this database saved from ${c.model}. The app shows the same words, with
  the names of the ball being bowled and plain apostrophes, dashes and spaces. That is evidence, not proof: Groq does not
  sign its answers, and someone with access to the database could add a line.`);
} catch (e) {
  console.error(`NOT READY: ${(e as Error).message}`);
  process.exitCode = 1;
}
await Promise.all([db.end(), feedDb.end()]);
