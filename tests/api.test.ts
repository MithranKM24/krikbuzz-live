import { emptyDatabase, env, post } from './setup.ts';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import jwt from 'jsonwebtoken';
import { newMatch, openOver, type State } from '../shared/cricket.ts';
import { app } from '../server/src/app.ts';
import { config } from '../server/src/config.ts';
import { applySchema, db, feedDb, tx } from '../server/src/db.ts';
import { ensureAdmin, signups } from '../server/src/modules/auth/auth.ts';
import { bowlDue, ensureDemoMatch } from '../server/src/modules/feed/bowl.ts';

const server = createServer(app);
let api = '';
let fans = 0;

before(async () => {
  await emptyDatabase();
  await applySchema();
  await ensureAdmin();
  await ensureDemoMatch();
  await new Promise<void>((r) => server.listen(0, r));
  api = `http://localhost:${(server.address() as AddressInfo).port}/api`;
});
after(async () => { server.close(); await Promise.all([db.end(), feedDb.end()]); });
beforeEach(() => signups.clearAll()); // all tests share one address

const status = async (r: Promise<Response>) => (await r).status;
const newFan = async () => (await (await post(`${api}/auth/signup`, { email: `fan${++fans}@example.com`, password: 'secret1', name: 'Fan' })).json()) as any;
const adminLogin = async () => (await (await post(`${api}/auth/login`, { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD })).json()) as any;
const setState = async (s: State) => {
  const o = openOver(s);
  await db.query('UPDATE matches SET state = $1, open_loop = $2, open_innings = $3, open_over = $4', [s, o.loop, o.innings, o.over]);
};
const bowlNow = () => tx(db, async (c) => { await c.query('UPDATE matches SET next_ball_at = now()'); return bowlDue(c, 'demo'); });

test('health is exactly what the brief asks for', async () => {
  const r = await fetch(`${api}/health`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { status: 'ok' });
});

test('the demo match stays live even before every AI line is written', async () => {
  config.GROQ_API_KEY = 'test-only'; // never sent: nothing here starts the writer
  const { matches } = (await (await fetch(`${api}/matches`)).json()) as any;
  assert.equal(matches[0].status, 'live');
  assert.ok(await bowlNow());
  assert.equal((await db.query('SELECT sentence_id FROM balls')).rows[0].sentence_id, null); // shown as a template
  config.GROQ_API_KEY = undefined;
  await db.query('TRUNCATE balls; DELETE FROM matches');
  await ensureDemoMatch();
});

test('signup and login return a token and user, never the password hash', async () => {
  const s = await newFan();
  assert.deepEqual(Object.keys(s).sort(), ['token', 'user']);
  assert.deepEqual(Object.keys(s.user).sort(), ['email', 'id', 'name', 'role']);
  const l = await post(`${api}/auth/login`, { email: s.user.email.toUpperCase(), password: 'secret1' });
  assert.equal(l.status, 200);
  assert.deepEqual(((await l.json()) as any).user, s.user);
});

test('bad input gives 400, duplicates 409, unknown paths a JSON 404', async () => {
  assert.equal(await status(post(`${api}/auth/signup`, { email: 'nope', password: 'secret1', name: 'x' })), 400);
  assert.equal(await status(post(`${api}/auth/signup`, {})), 400);
  assert.equal(await status(fetch(`${api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })), 400);
  assert.equal(await status(post(`${api}/auth/signup`, { email: env.ADMIN_EMAIL, password: 'secret1', name: 'x' })), 409);
  const r = await fetch(`${api}/nothing`);
  assert.equal(r.status, 404);
  assert.ok(((await r.json()) as any).error);
});

test('signup can never create an admin', async () => {
  const r = await post(`${api}/auth/signup`, { email: 'sneaky@example.com', password: 'secret1', name: 'x', role: 'admin' });
  const s = (await r.json()) as any;
  assert.equal(s.user.role, 'fan');
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {}, s.token)), 403);
});

test('admin access needs an admin login and an account that is still an admin', async () => {
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {})), 401);
  const fan = await newFan();
  // A token made before the account became an admin must not gain power.
  await db.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [fan.user.id]);
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {}, fan.token)), 403);
  const [head, , sig] = fan.token.split('.');
  const forged = [head, Buffer.from(JSON.stringify({ sub: fan.user.id, role: 'admin' })).toString('base64url'), sig].join('.');
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {}, forged)), 401);
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {}, jwt.sign({ role: 'admin' }, '', { algorithm: 'none', subject: '1' }))), 401);

  const admin = await adminLogin();
  assert.equal(await status(post(`${api}/matches/nope/simulate`, {}, admin.token)), 404);
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {}, admin.token)), 200);
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {}, admin.token)), 429, 'one ball a second');
  await db.query(`UPDATE users SET role = 'fan' WHERE email = $1`, [env.ADMIN_EMAIL]);
  assert.equal(await status(post(`${api}/matches/demo/simulate`, {}, admin.token)), 403, 'removed admins lose access at once');
});

test('failed logins are limited, even when sent together', async () => {
  const { user } = await newFan();
  const tries = await Promise.all(Array.from({ length: 12 }, () => status(post(`${api}/auth/login`, { email: user.email, password: 'wrong!' }))));
  assert.equal(tries.filter((s) => s === 401).length, 5);
  assert.equal(await status(post(`${api}/auth/login`, { email: user.email, password: 'secret1' })), 429);
});

const accounts = async (): Promise<number> => (await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n;

test('a hundred signup attempts an hour for each address: refused ones count, and number 101 gets 429 and no account', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  config.RAILWAY_ENVIRONMENT_ID = 'test'; // so X-Real-IP says who the visitor is
  t.after(() => { config.RAILWAY_ENVIRONMENT_ID = undefined; });
  const send = (ip: string, body: unknown, path = '/auth/signup') =>
    fetch(api + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const person = (name: string) => ({ email: `${name}@example.com`, password: 'secret1', name });
  const [ip, other] = ['203.0.113.7', '203.0.113.8'];

  const first = await send(ip, { ...person('limit1'), role: 'admin' });
  assert.equal(first.status, 201);
  assert.equal(((await first.json()) as any).user.role, 'fan');
  const refused = [person('limit1'), { ...person('limit2'), email: 'nope' }, { ...person('limit2'), password: '123' }, {}, '{bad', 'x'.repeat(11_000)];
  const codes = [];
  for (const body of [...refused, person('limit2'), person('limit3'), person('limit4')]) codes.push(await status(send(ip, body)));
  assert.deepEqual(codes, [409, 400, 400, 400, 400, 413, 201, 201, 201]); // attempts 2 to 10 still get their usual answers
  const empty = async (times: number, expected: number) => { for (let i = 0; i < times; i++) assert.equal(await status(send(ip, {})), expected, `number ${i + 1} of ${times}`); };
  await empty(90, 400); // 11 to 100, refused for what they are and not by the limit

  const before = await accounts();
  const oneTooMany = await send(ip, person('limit5'));
  assert.equal(oneTooMany.status, 429);
  assert.deepEqual(await oneTooMany.json(), { error: 'Too many signups from your network. Try again in an hour' });
  for (const body of refused) assert.equal(await status(send(ip, body)), 429);
  assert.equal(await status(send(`::ffff:${ip}`, person('limit5'))), 429, 'the same address, written differently');
  for (const path of ['/auth/signup/', '/AUTH/SignUp']) assert.equal(await status(send(ip, person('limit5'), path)), 429, path);
  assert.equal(await accounts(), before);

  // Logins have their own limit, in both directions, and another address has its own signups.
  assert.equal(await status(send(ip, person('limit1'), '/auth/login')), 200);
  for (const expected of [401, 401, 401, 401, 401, 429]) assert.equal(await status(send(other, { ...person('limit1'), password: 'wrong!' }, '/auth/login')), expected);
  assert.equal(await status(send(other, person('limit5'))), 201);

  t.mock.timers.tick(59 * 60_000);
  await empty(100, 429);
  t.mock.timers.tick(60_000);
  assert.equal(await status(send(ip, person('limit6'))), 201, 'an hour after the first hundred, and refused attempts did not make it longer');
  await empty(99, 400); // a whole new hundred
  await empty(1, 429);
});

test('signups sent together cannot pass the limit, also not with a made-up address in a header', async () => {
  const before = await accounts();
  const url = `${api.replace('localhost', '127.0.0.1')}/auth/signup`; // localhost can be two addresses, IPv4 and IPv6
  // http.request, because fetch does not let us choose the Host, and headers are never believed for a private one
  const codes = await Promise.all(Array.from({ length: 120 }, (_, i) => new Promise<number>((done, fail) => {
    const headers = { host: 'krikbuzz.up.railway.app', 'content-type': 'application/json', 'x-real-ip': `203.0.113.${i}`, 'x-forwarded-for': `198.51.100.${i}` };
    const req = request(url, { method: 'POST', headers }, (res) => { res.resume(); done(res.statusCode!); });
    req.on('error', fail);
    req.end(JSON.stringify({ email: `together${i}@example.com`, password: 'secret1', name: 'Fan' }));
  })));
  assert.deepEqual([codes.filter((s) => s === 201).length, codes.filter((s) => s === 429).length], [100, 20]);
  assert.equal(await accounts(), before + 100);
});

test('only the next over can be predicted, once per fan', async () => {
  await setState({ ...newMatch(1), over: 5, ball: 2, overRuns: 3, delivery: 26 });
  const { token } = await newFan();
  const predict = (body: object, t?: string) => status(post(`${api}/matches/demo/predictions`, body, t));
  const good = { innings: 1, over: 6, bucket: '6-10' };
  assert.equal(await predict(good), 401);
  for (const bad of [{ ...good, bucket: '7' }, { ...good, over: 0 }, { ...good, over: '6' }, {}]) assert.equal(await predict(bad, token), 400);
  for (const shut of [{ ...good, over: 5 }, { ...good, over: 7 }, { ...good, innings: 2 }]) assert.equal(await predict(shut, token), 409);
  assert.equal(await status(post(`${api}/matches/nope/predictions`, good, token)), 404);
  const all = await Promise.all(Array.from({ length: 20 }, () => predict(good, token)));
  assert.deepEqual([all.filter((s) => s === 201).length, all.filter((s) => s === 409).length], [1, 19]);
});

test('predictions are scored when the over ends, and void if it is never bowled', async () => {
  await db.query('DELETE FROM predictions');
  await setState({ ...newMatch(1), over: 7, ball: 5, delivery: 41 });
  const users = [];
  for (const bucket of ['0-5', '6-10', '11+']) {
    const f = await newFan();
    users.push(f.user.id);
    assert.equal(await status(post(`${api}/matches/demo/predictions`, { innings: 1, over: 8, bucket }, f.token)), 201);
  }
  let runs = 0;
  for (;;) {
    await bowlNow();
    const { rows } = await db.query('SELECT over, runs, (SELECT state FROM matches) AS state FROM balls ORDER BY seq DESC LIMIT 1');
    if (rows[0].over === 8) runs += rows[0].runs;
    if (rows[0].state.over === 9) break;
  }
  const { rows } = await db.query('SELECT points, status FROM predictions ORDER BY user_id');
  const expected = runs <= 5 ? [10, 3, 0] : runs <= 10 ? [3, 10, 3] : [0, 3, 10];
  assert.deepEqual(rows, expected.map((points) => ({ points, status: 'scored' })));

  // Second innings, one run needed: the match ends in over 9, so over 10 is never bowled.
  await setState({ ...newMatch(1), innings: 2, over: 9, ball: 1, score: 99, target: 100, delivery: 170 });
  const f = await newFan();
  assert.equal(await status(post(`${api}/matches/demo/predictions`, { innings: 2, over: 10, bucket: '0-5' }, f.token)), 201);
  while ((await db.query('SELECT state FROM matches')).rows[0].state.loop === 1) await bowlNow();
  const last = await db.query('SELECT status, points FROM predictions WHERE user_id = $1', [f.user.id]);
  assert.deepEqual(last.rows, [{ status: 'void', points: 0 }]);
});

test('GATE 1: a prediction sent while the over is starting waits, then gets 409', async () => {
  await setState({ ...newMatch(9), over: 4, delivery: 18 }); // over 4 is open and about to start
  const { token } = await newFan();
  const c = await db.connect();
  await c.query('BEGIN');
  await c.query('UPDATE matches SET next_ball_at = now()');
  assert.ok(await bowlDue(c, 'demo')); // over 4's first ball, not committed yet
  let answered = false;
  const prediction = status(post(`${api}/matches/demo/predictions`, { innings: 1, over: 4, bucket: '0-5' }, token)).finally(() => (answered = true));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(answered, false, 'it must wait for the ball');
  await c.query('COMMIT');
  c.release();
  assert.equal(await prediction, 409);
  assert.equal((await db.query('SELECT 1 FROM predictions WHERE loop = 9')).rowCount, 0);
});
