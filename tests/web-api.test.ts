import { emptyDatabase } from './setup.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { app } from '../server/src/app.ts';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { ensureDemoMatch } from '../server/src/modules/feed/bowl.ts';
import { api, getSession, setSession, type Session } from '../web/src/api.ts';

// The page's own code for logging in, against the real server.
const server = createServer(app);
before(async () => {
  await emptyDatabase();
  await applySchema();
  await ensureDemoMatch();
  await new Promise<void>((r) => server.listen(0, r));
  Object.assign(globalThis, { location: { origin: `http://localhost:${(server.address() as AddressInfo).port}` } });
});
after(async () => { server.close(); await Promise.all([db.end(), feedDb.end()]); });

const fan = { email: 'fan@example.com', password: 'secret1', name: 'Fan' };
const fails = (status: number, message: RegExp) => (e: any) => e.status === status && message.test(e.message);

test('signing up logs the fan in, and the login is sent with later requests', async () => {
  await assert.rejects(api('/matches/demo/predictions', { innings: 1, over: 1, bucket: '0-5' }), fails(401, /Log in first/));
  setSession(await api<Session>('/auth/signup', fan));
  assert.equal(getSession()!.user.name, 'Fan');
  await api('/matches/demo/predictions', { innings: 1, over: 1, bucket: '0-5' });
});

test('mistakes come back as messages the page can show', async () => {
  setSession(null);
  await assert.rejects(api('/auth/login', { ...fan, password: 'wrong' }), fails(401, /Wrong email or password/));
  await assert.rejects(api('/auth/signup', fan), fails(409, /already has an account/));
  await assert.rejects(api('/auth/signup', { ...fan, email: 'x@example.com', password: '123' }), fails(400, /password/));
  const { origin } = location;
  Object.assign(location, { origin: 'http://localhost:1' });
  await assert.rejects(api('/matches'), fails(0, /No connection/));
  Object.assign(location, { origin });
});

test('a login that has run out logs the fan out', async () => {
  setSession({ ...(await api<Session>('/auth/login', fan)), token: 'expired' });
  await assert.rejects(api('/matches/demo/predictions', { innings: 1, over: 1, bucket: '0-5' }), fails(401, /expired/));
  assert.equal(getSession(), null);
});

test('pages only allow our own scripts', async () => {
  const policy = (await fetch(new URL('/', location.origin))).headers.get('content-security-policy')!;
  assert.match(policy, /default-src 'self'/);
  assert.doesNotMatch(policy, /unsafe/);
});
