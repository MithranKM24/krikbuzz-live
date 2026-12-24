// GATE 4: how big is the database with 1.6 million balls? Run with: npm run test:size
import { emptyDatabase, env } from './setup.ts';
import pg from 'pg';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { ensureDemoMatch } from '../server/src/modules/feed/bowl.ts';

await emptyDatabase();
await applySchema();
await ensureDemoMatch();
const c = new pg.Client(env.DATABASE_URL);
await c.connect();
await c.query(`INSERT INTO commentary_lines (innings, batter, bowler, result, version, line, model)
  SELECT 1, 0, 0, '0', n, repeat('x', 90), 'openai/gpt-oss-120b' FROM generate_series(1, 4070) n`);
// In steps, as real play adds them in order.
for (let i = 0; i < 16; i++)
  await c.query(`INSERT INTO balls (match_id, seq, loop, sentence_id, innings, over, ball, striker, non_striker, bowler, runs, score, wickets, result, text)
    SELECT 'demo', n, n / 240, 1 + n % 4070, 1, 1 + n % 20, n % 6, n % 11, (n + 1) % 11, n % 5, n % 7, n % 200, n % 10,
      (ARRAY['0','0','0','1','1','1','2','4','6','wide','caught'])[1 + n % 11], repeat('x', 40 + n % 30) FROM generate_series($1::int, $1::int + 99999) n`, [i * 100_000 + 1]);
await c.query('VACUUM ANALYZE balls');
await c.query('CHECKPOINT');
const { rows } = await c.query(`SELECT (SELECT count(*) FROM balls)::int AS balls, pg_relation_size('balls') AS rows, pg_indexes_size('balls') AS index,
  pg_database_size(current_database()) AS this_database, (SELECT sum(size) FROM pg_ls_waldir()) AS wal,
  (SELECT sum(pg_database_size(datname)) FROM pg_database WHERE datname IN ('template0', 'template1', 'postgres')) AS system_databases`);
const mb = Object.fromEntries(Object.entries(rows[0]).map(([k, v]) => [k, k === 'balls' ? v : Math.round(Number(v) / 1e6)]));
console.log('MB:', mb, 'total:', mb.this_database as number + (mb.wal as number) + (mb.system_databases as number));
await emptyDatabase();
await Promise.all([c.end(), db.end(), feedDb.end()]);
