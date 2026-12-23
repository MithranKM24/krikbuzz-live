import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { config } from './config.ts';

const pool = (max: number) => {
  const p = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max,
    connectionTimeoutMillis: 5_000,
    query_timeout: 10_000,
    statement_timeout: 8_000,
    lock_timeout: 5_000,
    idle_in_transaction_session_timeout: 10_000,
  });
  // Without a listener, a database restart would crash the app.
  p.on('error', (e) => console.error('idle database connection lost:', e.message));
  return p;
};

export const db = pool(10);
/** Separate, so busy requests can never hold up the next ball. */
export const feedDb = pool(2);

export type Client = pg.PoolClient;

export async function tx<T>(p: pg.Pool, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await p.connect();
  let broken: Error | undefined;
  try {
    await c.query('BEGIN');
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK').catch((err: Error) => (broken = err));
    throw e;
  } finally {
    c.release(broken);
  }
}

export async function applySchema() {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await tx(db, async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(1)'); // two servers may start together
    await c.query(sql);
  });
}
