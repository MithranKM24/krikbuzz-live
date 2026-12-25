import { emptyDatabase, post } from './setup.ts';
import { ai, says } from './fake-ai.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import type { ChatMessage } from '../shared/cricket.ts';
import { app } from '../server/src/app.ts';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { MODERATORS } from '../server/src/modules/ai/moderate.ts';
import { signups } from '../server/src/modules/auth/auth.ts';
import { ensureDemoMatch, startFeed, stopFeed } from '../server/src/modules/feed/bowl.ts';
import { startHub, stopHub } from '../server/src/modules/feed/hub.ts';
import { followMatch, type Feed } from '../web/src/feed.ts';

const server = createServer(app);
const sockets = new Set<Duplex>();
let origin = '';
let fans: string[] = []; // their tokens
const signup = (name: string, n: number | string) => post(`${origin}/api/auth/signup`, { email: `fan${n}@example.com`, password: 'secret1', name });
const say = (fan: number, text: unknown) => post(`${origin}/api/matches/demo/chat`, { text }, fans[fan]);
const saved = async () => (await db.query('SELECT id, text, moderated_by FROM chat_messages ORDER BY id')).rows;
const statuses = async (all: Promise<Response>[]) => (await Promise.all(all)).map((r) => r.status).sort();

before(async () => {
  await emptyDatabase();
  await applySchema();
  await ensureDemoMatch();
  await startHub(server);
  startFeed();
  server.on('upgrade', (_req, socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise<void>((r) => server.listen(0, r));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  for (let i = 0; i < 24; i++) {
    signups.clearAll(); // one address makes them all, and may make only ten an hour
    fans.push(((await (await signup(`Fan ${i}`, i)).json()) as any).token);
  }
});
after(async () => {
  await stopFeed();
  await stopHub();
  server.close();
  await Promise.all([db.end(), feedDb.end()]);
});
const { reply } = ai;
beforeEach(() => { ai.asked = []; ai.reply = reply; });

test('a message reaches everyone watching, and is saved with the model that checked it', async () => {
  const ws = new WebSocket(`${origin.replace('http', 'ws')}/ws?matchId=demo`);
  const got: any[] = [];
  ws.on('message', (m) => { const x = JSON.parse(String(m)); if (x.type !== 'ball') got.push(x); });
  await new Promise((r) => ws.once('open', r));
  const res = await say(0, '  <b>What a shot!</b> ');
  assert.equal(res.status, 201);
  const { message } = (await res.json()) as { message: ChatMessage };
  await sleep(100);
  ws.close();
  assert.deepEqual(got, [{ type: 'chat', ...message }]); // no seq, and no email
  assert.deepEqual(Object.keys(message).sort(), ['at', 'id', 'name', 'text', 'userId']);
  assert.equal(message.text, '<b>What a shot!</b>');
  assert.ok(Number.isInteger(message.at) && Math.abs(message.at - Date.now()) < 5_000);
  assert.deepEqual((await (await fetch(`${origin}/api/matches/demo/chat`)).json()), { messages: [message] });
  assert.deepEqual(await saved(), [{ id: message.id, text: message.text, moderated_by: MODERATORS[0].model }]);

  assert.deepEqual(await statuses([say(0, ''), say(0, '   '), say(0, 'x'.repeat(301)), say(0, 5)]), [400, 400, 400, 400]);
  assert.equal((await post(`${origin}/api/matches/demo/chat`, { text: 'hi' })).status, 401);
  assert.equal((await post(`${origin}/api/matches/nope/chat`, { text: 'hi' }, fans[0])).status, 404);
});

test('abuse gets a 422 and is never saved, by the word list at once or by the AI', async () => {
  const before = await saved();
  assert.deepEqual(await statuses([say(1, 'fuck off'), say(1, 'what a FUUUCKING joke'), say(1, 'you a$$h0le'), say(1, 'chutiya hai tu')]), [422, 422, 422, 422]);
  assert.equal(ai.asked.length, 0);
  assert.equal((await say(1, 'an insult only the AI understands')).status, 422);
  assert.equal(ai.asked.length, 1);
  assert.deepEqual(await saved(), before);
  assert.equal((await say(1, 'Scunthorpe fans, 100 runs in Niger next?')).status, 201);
  assert.equal((await signup('Mr Fuck', 'rude')).status, 400);
});

test('five messages in ten seconds, counted when they arrive, and blocked ones count too', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  ai.reply = async (model, text) => { await sleep(50); return reply(model, text); };
  assert.deepEqual(await statuses(Array.from({ length: 8 }, (_, i) => say(2, i ? `at once ${i}` : 'an insult'))), [201, 201, 201, 201, 422, 429, 429, 429]);
  assert.equal(ai.asked.length, 5);
  assert.equal((await say(3, 'another fan is not affected')).status, 201);
  t.mock.timers.tick(9_000);
  assert.equal((await say(2, 'too soon')).status, 429);
  t.mock.timers.tick(1_001);
  assert.equal((await say(2, 'now it is fine')).status, 201);
});

test('nothing is posted unchecked: other models are asked, and if none answers it is a 503', async () => {
  const [first, second] = MODERATORS.map((m) => m.model);
  ai.reply = (model, text) => (model === first ? new Response('down', { status: 500 }) : reply(model, text));
  assert.equal((await say(4, 'the second model checks this')).status, 201);
  assert.equal((await saved()).at(-1).moderated_by, second);

  const before = await saved();
  const broken = [() => new Response('down', { status: 500 }), () => says('maybe'), () => Promise.reject(new Error('no network'))];
  ai.reply = (model) => broken[MODERATORS.findIndex((m) => m.model === model)]!();
  for (let i = 0; i < 7; i++) assert.equal((await say(5, `nobody can check this ${i}`)).status, 503); // and they do not use up the fan's five
  assert.deepEqual(await saved(), before);
  ai.reply = reply;
  assert.equal((await say(5, 'back again')).status, 201);

  ai.reply = (model, text) => (model === first ? new Response('', { status: 429, headers: { 'retry-after': '1' } }) : reply(model, text));
  ai.asked = [];
  assert.deepEqual([(await say(6, 'limit one')).status, (await say(6, 'limit two')).status, (await say(6, 'limit two')).status], [201, 201, 201]);
  assert.deepEqual(ai.asked.map((a) => a.model), [first, second, second]); // not asked again until its limit ends, and the same words are not checked twice
  await sleep(1_000);
});

test('messages sent at the same moment are never lost or repeated, even when connections keep dropping', { timeout: 30_000 }, async () => {
  ai.reply = async (model, text) => { await sleep(Math.random() * 40); return reply(model, text); }; // so they finish in a different order
  const pages = Array.from({ length: 8 }, () => {
    const page = { feed: undefined as unknown as Feed, stop: () => {} };
    page.stop = followMatch(origin, (feed) => { page.feed = feed; });
    return page;
  });
  await sleep(500);
  let cuts = 0;
  const cutting = setInterval(() => { [...sockets][Math.floor(Math.random() * sockets.size)]?.destroy(); cuts++; }, 60);
  const results: number[] = [];
  for (let round = 0; round < 24; round++) {
    results.push(...(await Promise.all(Array.from({ length: 4 }, async (_, i) => (await say(7 + ((round * 4 + i) % 17), `round ${round} message ${i}`)).status))));
    await sleep(80);
  }
  clearInterval(cutting);
  const all = (await db.query('SELECT id, text FROM chat_messages ORDER BY id')).rows;
  assert.ok(results.filter((s) => s === 201).length >= 80, String(results));
  assert.ok(cuts > 25);
  const wanted = (page: (typeof pages)[number]) => all.filter((m) => m.id >= page.feed.chat![0]!.id);
  const complete = () => pages.every((p) => p.feed.chat?.at(-1)?.id === all.at(-1).id);
  for (const end = Date.now() + 8_000; !complete() && Date.now() < end; ) await sleep(50);
  for (const p of pages) {
    assert.deepEqual(p.feed.chat!.map(({ id, text }) => ({ id, text })), wanted(p));
    assert.ok(p.feed.chat!.length >= 50);
    p.stop();
  }
});
