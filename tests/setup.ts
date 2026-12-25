// Import this first: it points the server at the test database before any server module loads.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import pg from 'pg';

// No default, and never another setting in its place: the tests empty this database, so a person has to choose it.
const address = process.env.TEST_DATABASE_URL?.trim();
if (!address) throw new Error('TEST_DATABASE_URL is not set, so the tests do not start. They empty their database: set it to the address of a separate PostgreSQL database that is only for tests, with a name that ends in _test. See "Tests" in README.md.');

export const env = {
  DATABASE_URL: address,
  JWT_SECRET: 'test-only-jwt-secret-test-only-jwt-secret',
  MATCH_SECRET: 'test-only-match-secret-test-only-match-sec',
  ADMIN_EMAIL: 'admin@example.com',
  ADMIN_PASSWORD: 'test-only-admin-password',
  GROQ_API_KEY: '',
  COMMENTARY_FILE: 'none',
  BALL_MS: '20',
};
Object.assign(process.env, env);

export async function emptyDatabase() {
  if (!new URL(env.DATABASE_URL).pathname.endsWith('_test')) throw new Error('Refusing to empty a database whose name does not end in _test');
  const c = new pg.Client(env.DATABASE_URL);
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await c.end();
}

/** Starts a real server, on a free port unless PORT is given. */
export async function startServer(extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, ['server/src/index.ts'], { env: { ...process.env, PORT: '0', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  const exited = once(child, 'exit');
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout.on('data', (d) => { const m = /listening on (\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); });
    exited.then(() => reject(new Error(`the server stopped before it was ready: ${errors}`)));
  });
  return { port, pid: child.pid!, errors: () => errors, kill: async (signal: NodeJS.Signals = 'SIGKILL') => { child.kill(signal); await exited; } };
}

export const post = (url: string, body: unknown, token?: string) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
