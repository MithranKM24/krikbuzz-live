import { emptyDatabase } from './setup.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { ensureDemoMatch } from '../server/src/modules/feed/bowl.ts';
import { startHub, stopHub, wake } from '../server/src/modules/feed/hub.ts';

test('stopping while new balls are being read lets the read finish before the database closes', async () => {
  await emptyDatabase();
  await applySchema();
  await ensureDemoMatch();
  await startHub(createServer());
  await db.query(
    `INSERT INTO balls (match_id, seq, loop, innings, over, ball, striker, non_striker, bowler, result, runs, score, wickets)
     SELECT 'demo', n, 1, 1, 1, 1, 0, 1, 0, '1', 1, 1, 0 FROM generate_series(1, 2000) n`); // four pages to read
  const reading = wake().then(() => 'finished', (e: Error) => e.message);
  await stopHub();
  await Promise.all([db.end(), feedDb.end()]);
  assert.equal(await reading, 'finished');
});
