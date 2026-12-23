// npm run commentary:export   writes the catalogue from the database, only if it is complete
// npm run check:release       fails unless the catalogue in the project is complete and valid
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { db, feedDb } from '../server/src/db.ts';
import { asText, CATALOGUE, catalogueProblems, exportCatalogue, type Catalogue } from '../server/src/modules/ai/catalogue.ts';

const exporting = process.argv[2] === 'export';
let catalogue: Catalogue | undefined;
try {
  catalogue = exporting ? await exportCatalogue() : (JSON.parse(readFileSync(CATALOGUE, 'utf8')) as Catalogue);
} catch (e) {
  console.error(`NOT READY: ${(e as Error).message}`);
}
await Promise.all([db.end(), feedDb.end()]);
if (!catalogue) process.exit(1);

const problems = catalogueProblems(catalogue);
if (problems.length) {
  console.error(`NOT READY: ${problems.length} problems${exporting ? ', nothing was written' : ''}. The first ones:\n  ${problems.slice(0, 5).join('\n  ')}`);
  process.exit(1);
}
if (exporting) {
  mkdirSync(dirname(CATALOGUE), { recursive: true });
  writeFileSync(CATALOGUE, asText(catalogue));
}
console.log(`READY: every ball type has an AI line, ${catalogue.lines.length} lines from ${catalogue.model}, exported ${catalogue.exportedAt}`);
