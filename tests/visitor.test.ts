import { emptyDatabase, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { before, test } from 'node:test';
import { WebSocket } from 'ws';
import { Limiter } from '../server/src/limiter.ts';
import { addressKey, visitorKey } from '../server/src/visitor.ts';

before(emptyDatabase);

test('one name for each address: IPv4, IPv4 written as IPv6, IPv6 by network, and null for anything else', () => {
  assert.equal(addressKey('203.0.113.7'), '203.0.113.7');
  for (const same of ['::ffff:203.0.113.7', '::FFFF:cb00:7107', '0:0:0:0:0:ffff:203.0.113.7', ' 203.0.113.7 ']) assert.equal(addressKey(same), '203.0.113.7', same);
  const home = '2001:db8:1:2::/64';
  for (const same of ['2001:db8:1:2::1', '2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2:3:4:5:6']) assert.equal(addressKey(same), home, same);
  assert.notEqual(addressKey('2001:db8:1:3::1'), home);
  assert.equal(addressKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(addressKey('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(addressKey('::1'), '0:0:0:0::/64');
  for (const wrong of [undefined, '', 'unknown', '203.0.113', '203.0.113.7, 198.51.100.1', '203.0.113.7:80', '[::1]', '1.2.3.4/24', '::ffff:999.1.1.1']) assert.equal(addressKey(wrong), null, String(wrong));
});

test('X-Real-IP counts only behind the public edge of Railway, and X-Forwarded-For never', (t) => {
  const says = t.mock.method(console, 'error', () => {});
  const from = (headers: Record<string, string>, onRailway: boolean, remoteAddress: string | undefined = '100.64.0.3') =>
    visitorKey({ headers: { host: 'krikbuzz.up.railway.app', ...headers }, socket: { remoteAddress } }, onRailway);
  const forged = { 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1, 151.101.0.1' };
  assert.equal(from(forged, true), '203.0.113.7');
  assert.equal(from(forged, false), '100.64.0.3'); // on a laptop or in a test, headers prove nothing
  for (const host of ['app.railway.internal', 'app.railway.internal:3000', '[fd12::1]:3000', '10.0.0.4:3000', '']) assert.equal(from({ ...forged, host }, true), '100.64.0.3', host);
  // Two visitors behind the same CDN are two visitors.
  assert.notEqual(from({ ...forged, 'x-real-ip': '203.0.113.8' }, true), from(forged, true));
  assert.equal(says.mock.callCount(), 0);
  assert.equal(from({ 'x-forwarded-for': '198.51.100.1' }, true), '100.64.0.3');
  assert.equal(from({ 'x-real-ip': 'nonsense' }, true), '100.64.0.3');
  assert.equal(says.mock.callCount(), 1); // said once, not for every request
  assert.equal(visitorKey({ headers: {}, socket: {} }, false), 'unknown');
});

test('a limiter forgets old entries, and never holds more than it may', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const l = new Limiter(2, 1_000, 3);
  assert.deepEqual([l.take('a'), l.take('a'), l.take('a'), l.full('a'), l.full('b')], [true, true, false, true, false]);
  t.mock.timers.tick(1_001);
  assert.equal(l.take('b'), true);
  assert.equal(l.size, 1); // a is gone, without anybody asking for it
  for (const k of ['c', 'd', 'e', 'f']) l.take(k);
  assert.equal(l.size, 3);
  l.take('d');
  l.take('g');
  l.take('d');
  assert.equal(l.full('d'), true); // the one used last stays
  l.clear('d');
  assert.equal(l.full('d'), false);
});

test('on Railway, logins and sockets are limited by the same address, and one visitor never uses up the limit of another', { timeout: 40_000 }, async () => {
  const server = await startServer({ RAILWAY_ENVIRONMENT_ID: 'test' });
  const at = `http://localhost:${server.port}`;
  await fetch(`${at}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7' }, // Railway always sends it
    body: JSON.stringify({ email: 'edge@example.com', password: 'secret1', name: 'Edge' }),
  });
  // http.request, because fetch does not let us choose the Host
  const login = (ip: string, password: string, more = {}) => new Promise<number>((done, fail) => {
    const req = request(`${at}/api/auth/login`, { method: 'POST', headers: { host: 'krikbuzz.up.railway.app', 'content-type': 'application/json', 'x-real-ip': ip, ...more } }, (res) => { res.resume(); done(res.statusCode!); });
    req.on('error', fail);
    req.end(JSON.stringify({ email: 'edge@example.com', password }));
  });
  for (let i = 0; i < 5; i++) assert.equal(await login('203.0.113.7', 'wrong!'), 401);
  assert.equal(await login('203.0.113.7', 'secret1'), 429);
  assert.equal(await login('::ffff:203.0.113.7', 'secret1', { 'x-forwarded-for': '9.9.9.9' }), 429); // the same visitor, written differently
  assert.equal(await login('203.0.113.8', 'secret1'), 200);

  const open = (ip: string) => new Promise<WebSocket | number>((done) => {
    const ws = new WebSocket(`ws://localhost:${server.port}/ws?matchId=demo`, { headers: { host: 'krikbuzz.up.railway.app', 'x-real-ip': ip } });
    ws.on('open', () => done(ws));
    ws.on('unexpected-response', (_req, res) => { res.resume(); done(res.statusCode!); });
    ws.on('error', () => {});
  });
  const sockets: (WebSocket | number)[] = [];
  for (let i = 0; i < 300; i += 50) sockets.push(...(await Promise.all(Array.from({ length: 50 }, (_, n) => open(`2001:db8:1:2::${(i + n + 1).toString(16)}`)))));
  assert.ok(sockets.every((s) => typeof s !== 'number'));
  assert.equal(await open('2001:db8:1:2:ffff::1'), 429);
  const other = await open('2001:db8:1:3::1');
  assert.ok(typeof other !== 'number');
  for (const s of [...sockets, other]) (s as WebSocket).terminate();
  await server.kill();
  assert.equal(server.errors(), '');
});
