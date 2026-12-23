// Can live viewers get every ball within a second while others replay the whole history?
// Usage: npm run test:load [minutes] [balls in history]. Runs on a database whose name ends in _test, and empties it.
import { emptyDatabase, startServer } from './setup.ts';
import { execFileSync, fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';

type Report = { group: string; balls: number; wrong: number; late: number[]; replaySeconds: number[]; cuts: number };

/** Runs in its own process, so the viewers' work does not slow the server or the other group. */
async function viewers(group: 'live' | 'replay', port: number) {
  const all = await Promise.all(Array.from({ length: 50 }, async (_, i) => {
    const v = { seq: group === 'live' ? -1 : 0, balls: 0, wrong: 0, late: [] as number[], caughtUp: group === 'live', replaySeconds: 0, cuts: 0 };
    const start = Date.now();
    let target = Infinity; // the newest ball when this viewer connected
    if (group === 'replay') target = (await (await fetch(`http://localhost:${port}/api/matches`)).json() as any).matches[0].lastSeq;
    const cutAt = group === 'replay' && i < 10 ? [0.2, 0.5, 0.8].map((x) => Math.floor(target * (x + Math.random() * 0.1))) : [];
    const connect = () => {
      const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=demo${v.seq >= 0 ? `&since=${v.seq}` : ''}`, { perMessageDeflate: false });
      let cut = false;
      ws.on('message', (data: Buffer) => {
        if (cut) return;
        const text = data.toString('latin1');
        if (!text.startsWith('{"type":"ball"')) return; // leaderboard
        const seq = parseInt(text.slice(21, 32)); // {"type":"ball","seq":123,
        if (v.seq >= 0 && seq !== v.seq + 1) v.wrong++;
        v.seq = seq;
        v.balls++;
        if (v.caughtUp || seq > target) {
          const late = Date.now() - Number(/"at":(\d+)/.exec(text)![1]);
          if (v.caughtUp) v.late.push(late);
          else if (late < 1_000) { // balls bowled during the replay are still history, so this is the first live one
            v.caughtUp = true;
            v.replaySeconds = (Date.now() - start) / 1000;
          }
        }
        if (seq >= cutAt[0]!) {
          cutAt.shift();
          cut = true;
          v.cuts++;
          ws.terminate();
          setTimeout(connect, 500 + Math.random() * 1_500);
        }
      });
      ws.on('error', () => v.wrong++);
      ws.on('close', () => { if (!cut && !closing) v.wrong++; });
      sockets.add(ws);
    };
    connect();
    return v;
  }));
  process.send!('connected');
  process.once('message', () => {
    closing = true;
    const report: Report = {
      group, balls: all.reduce((n, v) => n + v.balls, 0), wrong: all.reduce((n, v) => n + v.wrong, 0), late: all.flatMap((v) => v.late),
      replaySeconds: all.filter((v) => v.replaySeconds).map((v) => v.replaySeconds), cuts: all.reduce((n, v) => n + v.cuts, 0),
    };
    process.send!(report, () => process.exit(0));
  });
}
const sockets = new Set<WebSocket>();
let closing = false;

async function main(minutes: number, history: number) {
  const { applySchema, db, feedDb } = await import('../server/src/db.ts');
  const { newMatch } = await import('../shared/cricket.ts');
  await emptyDatabase();
  await applySchema();
  const loop = Math.ceil(history / 240) + 1;
  await db.query(`INSERT INTO matches (id, last_seq, state, open_loop, open_innings, open_over) VALUES ('demo', $1, $2, $3, 1, 1)`, [history, newMatch(loop), loop]);
  for (let from = 1; from <= history; from += 100_000) {
    await db.query(
      `INSERT INTO balls (match_id, seq, loop, innings, over, ball, striker, non_striker, bowler, result, runs, score, wickets)
       SELECT 'demo', n, n / 240 + 1, 1 + n / 120 % 2, 1 + n / 6 % 20, 1 + n % 6, n % 11, (n + 1) % 11, n % 5, (ARRAY['0','1','4','caught'])[1 + n % 4], 1, n % 180, n % 10
       FROM generate_series($1::int, $2::int) n`, [from, Math.min(from + 99_999, history)]);
  }
  await db.query('VACUUM ANALYZE balls');

  const server = await startServer({ BALL_MS: '2300' });
  let memory = 0;
  const sample = setInterval(() => { memory = Math.max(memory, Number(execFileSync('ps', ['-o', 'rss=', '-p', String(server.pid)])) / 1024); }, 1_000);
  const startGroup = async (group: string) => {
    const child = fork(fileURLToPath(import.meta.url), [group, String(server.port)]);
    await once(child, 'message');
    return child;
  };
  const live = await startGroup('live');
  await sleep(5_000); // some live balls with nobody replaying
  const replay = await startGroup('replay');
  await sleep(minutes * 60_000);
  const reports = await Promise.all([live, replay].map(async (c) => { c.send('report'); return (await once(c, 'message'))[0] as Report; }));
  clearInterval(sample);
  const { rows } = await db.query(
    'SELECT max(gap)::float AS gap FROM (SELECT extract(epoch FROM bowled_at - lag(bowled_at) OVER (ORDER BY seq)) AS gap FROM balls WHERE seq > $1) x', [history + 1]);
  await server.kill('SIGTERM');
  await Promise.all([db.end(), feedDb.end()]);

  const results: [string, boolean][] = [];
  for (const r of reports) {
    const late = r.late.sort((a, b) => a - b);
    const at = (p: number) => late[Math.min(late.length - 1, Math.floor(late.length * p))];
    console.log(`${r.group}: ${r.balls.toLocaleString('en')} balls received, live delivery median ${at(0.5)} ms, 99% ${at(0.99)} ms, slowest ${at(1)} ms`);
    results.push([`${r.group}: nothing missing, repeated or out of order`, r.wrong === 0], [`${r.group}: every live ball within 1 s`, late.length > 0 && at(1)! <= 1_000]);
    if (r.group === 'replay') {
      const t = r.replaySeconds.sort((a, b) => a - b);
      console.log(`replaying ${history.toLocaleString('en')} balls: ${t.length} of 50 caught up, fastest ${t[0]} s, slowest ${t.at(-1)} s, connections cut and resumed ${r.cuts}`);
      results.push(['everyone replaying caught up', t.length === 50], ['30 cuts were resumed', r.cuts === 30]);
    }
  }
  console.log(`server memory at most ${Math.round(memory)} MB, longest gap between balls ${rows[0].gap} s`);
  results.push(['memory under 400 MB', memory < 400], ['no gap over 3 s', rows[0].gap <= 3], ['no server errors', server.errors() === '']);
  for (const [name, ok] of results) console.log(ok ? 'PASS' : 'FAIL', name);
  if (server.errors()) console.log(server.errors().slice(0, 1_000));
  process.exit(results.every(([, ok]) => ok) ? 0 : 1);
}

const [first, second] = process.argv.slice(2);
if (first === 'live' || first === 'replay') await viewers(first, Number(second));
else await main(Number(first ?? 10), Number(second ?? 1_240_000));
