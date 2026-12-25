import { emptyDatabase, startServer } from './setup.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { batterName, bowl, bowlerName, newMatch, pickResult, TEAMS, type Ball, type LiveBall, type Result, type State } from '../shared/cricket.ts';
import { db, feedDb } from '../server/src/db.ts';
import { followMatch, type Feed } from '../web/src/feed.ts';
import { addBalls, bothInnings, scoreboard } from '../web/src/view.ts';

// The Scorecard tab as the page draws it. tests/browser.ts looks at it in a real browser.

let vite: ViteDevServer;
let Scorecard: typeof import('../web/src/Scorecard.tsx').Scorecard;
before(async () => {
  vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' }); // it reads .tsx files, which Node cannot
  ({ Scorecard } = (await vite.ssrLoadModule('/src/Scorecard.tsx')) as never);
});
after(async () => {
  await vite.close();
  await Promise.all([db.end(), feedDb.end()]);
});

/** What the server sends for a ball: names, and nothing about who was at the other end. */
const live = (b: Ball, seq: number): LiveBall => ({
  type: 'ball', seq, match: b.loop, innings: b.innings, over: b.over, ball: b.ball, result: b.result, runs: b.runs, score: b.score, wickets: b.wickets,
  batter: batterName(b.innings, b.striker), bowler: bowlerName(b.innings, b.bowler), text: '', ai: false, at: 0,
});
function play(...results: Result[]) {
  let state: State = newMatch(1);
  return results.map((r, i) => {
    const { ball, next } = bowl(state, r);
    state = next;
    return live(ball, i + 1);
  });
}
const over = (r: Result) => Array<Result>(6).fill(r);
const allOut = Array<Result>(10).fill('bowled');

const words = (html: string) => html.replace(/<span aria-hidden="true">.*?<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** Each innings on the page as a reader hears it. */
function read(balls: LiveBall[]) {
  const html = renderToStaticMarkup(createElement(Scorecard, { balls }));
  type Row = string[];
  const innings = [...html.matchAll(/<section.*?aria-label="(.*?)">(.*?)<\/section>/g)].map(([, label, inside]) => {
    const tables = Object.fromEntries([...inside!.matchAll(/<table><caption>(.*?)<\/caption>(.*?)<\/table>/g)].map(([, name, t]) =>
      [name, [...t!.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) => [...row!.matchAll(/<t[hd][^>]*?(?:\/>|>(.*?)<\/t[hd]>)/g)].map(([, cell]) => words(cell ?? '')).filter((c, i) => c || !i))])) as Record<string, Row[]>;
    return { label, text: words(inside!), tables, falls: [...inside!.matchAll(/<li>(.*?)<\/li>/g)].map(([, li]) => words(li!)) };
  });
  return { html, text: words(html), innings };
}

test('one over by hand: every figure on the page, with full names for the short headings', () => {
  const { innings, html } = read(play('4', '1', '0', 'wide', '6', 'bowled', '2'));
  const [kings, hawks] = innings;
  assert.deepEqual(innings.map((i) => i.label), ['Coastal Kings innings', 'Highland Hawks innings']);
  assert.deepEqual(kings!.tables, {
    Batting: [
      ['Batter', 'Runs', 'Balls faced', 'Fours', 'Sixes', 'Strike rate'],
      ['Arjun Vale not out', '5', '2', '1', '0', '250.0'],
      ['Rohan Pike bowled (bowler Eli Sharda)', '6', '3', '0', '1', '200.0'],
      ['Dev Marlow not out', '2', '1', '0', '0', '200.0'],
      ['Extras Wides 1, no-balls 0, byes 0, leg byes 0', '1'],
      ['Total 1 overs, run rate 14.00', '14/1'],
    ],
    Bowling: [['Bowler', 'Overs', 'Maidens', 'Runs conceded', 'Wickets', 'Economy rate'], ['Eli Sharda', '1', '0', '14', '1', '14.00']],
    Partnerships: [['Batters', 'Runs', 'Balls'], ['Arjun Vale and Rohan Pike Wicket 1', '12', '5'], ['Dev Marlow and Arjun Vale Not broken', '2', '1']],
  });
  assert.deepEqual(kings!.falls, ['12/1 Rohan Pike ball 0.5']);
  assert.deepEqual(hawks!.tables, {});
  assert.equal((html.match(/<th /g) ?? []).length, (html.match(/<th [^>]*scope="(col|row)"/g) ?? []).length); // every heading says what it heads
});

test('wides, no-balls, byes and leg byes: on the total, the bowler, the batter and the overs', () => {
  const row = (r: Result) => {
    const { Batting, Bowling } = read(play(r)).innings[0]!.tables;
    return [Batting!.at(-2)![0], Batting!.at(-1)!.join(' '), Batting![1]!.slice(1, 3).join(' off '), Bowling![1]!.slice(1).join(' ')];
  };
  //                                                                                                          runs off balls, then O M R W Econ
  assert.deepEqual(row('wide'), ['Extras Wides 1, no-balls 0, byes 0, leg byes 0', 'Total 0 overs, run rate – 1/0', '0 off 0', '0 0 1 0 –']);
  assert.deepEqual(row('noball'), ['Extras Wides 0, no-balls 1, byes 0, leg byes 0', 'Total 0 overs, run rate – 1/0', '0 off 1', '0 0 1 0 –']);
  assert.deepEqual(row('bye'), ['Extras Wides 0, no-balls 0, byes 1, leg byes 0', 'Total 0.1 overs, run rate 6.00 1/0', '0 off 1', '0.1 0 0 0 0.00']);
  assert.deepEqual(row('legbye'), ['Extras Wides 0, no-balls 0, byes 0, leg byes 1', 'Total 0.1 overs, run rate 6.00 1/0', '0 off 1', '0.1 0 0 0 0.00']);
});

test('wickets: how each was out from stored facts only, their order, and the next batter at once', () => {
  // Vale takes a single, four batters go, and in over 2 Vale hits a three, so Crowe faces the wide and is bowled.
  const { innings } = read(play('1', 'caught', 'lbw', '0', 'stumped', 'runout', '3', 'wide', 'bowled'));
  const { tables, falls, text } = innings[0]!;
  assert.deepEqual(tables.Batting!.slice(1, -2).map((r) => r.slice(0, 3).join(' ')), [
    'Arjun Vale not out 4 2', 'Rohan Pike caught (bowler Eli Sharda) 0 1', 'Dev Marlow lbw (bowler Eli Sharda) 0 1', 'Kabir Stone stumped (bowler Eli Sharda) 0 2',
    'Neel Harper run out 0 1', 'Ishan Crowe bowled (bowler Noah Pillai) 0 1', 'Vik Rowan not out 0 0',
  ]);
  assert.deepEqual(falls, ['1/1 Rohan Pike ball 0.2', '1/2 Dev Marlow ball 0.3', '1/3 Kabir Stone ball 0.5', '1/4 Neel Harper ball 0.6', '5/5 Ishan Crowe ball 1.2']);
  assert.deepEqual(tables.Partnerships!.slice(1).map((r) => r.join(' ')), [
    'Arjun Vale and Rohan Pike Wicket 1 1 2', 'Dev Marlow and Arjun Vale Wicket 2 0 1', 'Kabir Stone and Arjun Vale Wicket 3 0 2', 'Neel Harper and Arjun Vale Wicket 4 0 1', 'Arjun Vale and Ishan Crowe Wicket 5 4 2',
  ]);
  assert.deepEqual(tables.Bowling!.slice(1).map((r) => r.slice(0, 5).join(' ')), ['Eli Sharda 1 0 1 3', 'Noah Pillai 0.2 0 4 1']); // the run out is nobody's
  assert.doesNotMatch(text, /fielder|keeper|caught by/i);
});

test('first ball, first innings, the break, second innings and the end of the match', () => {
  const first = [...over('1'), ...allOut];
  const stage = (...results: Result[]) => { const r = read(play(...results)); return { ...r, order: r.innings.map((i) => i.label!.split(' ')[1]) }; };

  const start = stage('0');
  assert.deepEqual(start.order, ['Kings', 'Hawks']);
  assert.match(start.innings[0]!.text, /^Coastal Kings Batting now .*Arjun Vale not out 0 1 0 0 0\.0 Rohan Pike not out 0 0 0 0 – .*No wicket has fallen\./);
  assert.equal(start.innings[1]!.text, 'Highland Hawks Highland Hawks have not batted yet.');

  const pause = stage(...first);
  assert.deepEqual(pause.order, ['Kings', 'Hawks']);
  assert.match(pause.innings[0]!.text, /^Coastal Kings Innings over .*Total 2\.4 overs, run rate 2\.25 6\/10/);
  assert.equal(pause.innings[0]!.tables.Batting!.length, 1 + 11 + 2);
  assert.equal(pause.innings[0]!.tables.Batting!.filter((r) => r[0]!.endsWith('not out')).length, 1);
  assert.equal(pause.innings[1]!.text, 'Highland Hawks Innings break. Highland Hawks need 7 to win.');
  assert.doesNotMatch(pause.text, /Match over/);

  const chase = stage(...first, '4');
  assert.deepEqual(chase.order, ['Hawks', 'Kings']); // the one being played comes first
  assert.match(chase.innings[0]!.text, /^Highland Hawks Batting now .*Leo Anand not out 4 1 1 0 400\.0 Max Tiwari not out 0 0 .*Vik Rowan 0\.1 0 4 0 24\.00/);
  assert.match(chase.innings[1]!.text, /^Coastal Kings Innings over /);

  const end = (...second: Result[]) => { const e = stage(...first, ...second); assert.doesNotMatch(e.text, /Batting now/); return e; };
  assert.match(end('4', '6').text, /^Match over\. Highland Hawks win\. Highland Hawks Innings over .*10\/0/);
  assert.match(end('4', ...allOut).text, /^Match over\. Coastal Kings win by 2 runs\. /);
  assert.match(end(...over('1'), ...allOut).text, /^Match over\. Match tied\. /);

  // The next match starts with an empty card.
  const whole = play(...first, '4', '6', '1');
  assert.deepEqual(read(addBalls(whole.slice(0, -1), whole.slice(-1))).innings.map((i) => i.tables.Batting?.at(-1)?.join(' ')), ['Total 0.1 overs, run rate 6.00 1/0', undefined]);
});

test('the balls played again on the page are the server\'s own, after every ball of 300 matches', () => {
  let state = newMatch(1);
  let shown: LiveBall[] = [];
  let real: Ball[] = [];
  let n = 0;
  while (state.loop <= 300) {
    const { ball, next } = bowl(state, pickResult(createHash('sha256').update(`tab ${n++}`).digest().readUInt32BE(0) / 2 ** 32));
    shown = addBalls(shown, [live(ball, n)]);
    real = [...real.filter((b) => b.loop === ball.loop), ball];
    const both = bothInnings(shown);
    if (n % 20 === 0 || next.loop !== state.loop) assert.deepEqual(both.flatMap((i) => i.balls), real);
    // The card and the big scoreboard always say the same.
    const { card, over: done } = both[ball.innings - 1]!;
    assert.deepEqual([card.score, card.wickets], [scoreboard(shown).latest.score, scoreboard(shown).latest.wickets]);
    if (!done) assert.equal(card.batting.filter((b) => !b.out).length, 2); // two are in, always
    assert.ok(card.batting.length <= 11);
    state = next;
  }
});

test('real server: scoreboard and scorecard change as balls arrive, and equal our own sums from the database', { timeout: 40_000 }, async () => {
  await emptyDatabase();
  const server = await startServer({ BALL_MS: '60' });
  let feed: Feed = { balls: [], status: 'connecting' };
  const seen = new Map<number, string>(); // after each ball, what the page says
  const stop = followMatch(`http://localhost:${server.port}`, (f) => {
    feed = f;
    if (!f.balls.length) return;
    const { latest } = scoreboard(f.balls);
    const { tables } = read(f.balls).innings.find((i) => i.label!.startsWith(TEAMS[latest.innings - 1]!.name))!;
    seen.set(latest.seq, JSON.stringify([latest.innings, `${latest.score}/${latest.wickets}`, tables.Batting!.at(-1)!.at(-1), tables.Batting!.slice(1, -2).map((r) => r.slice(1, 5).join(' '))]));
  });
  try {
    for (const end = Date.now() + 30_000; (feed.balls.at(-1)?.innings !== 2 || feed.balls.filter((b) => b.innings === 2).length < 20) && !(feed.balls[0]?.match! > 1); await sleep(20)) if (Date.now() > end) throw new Error('the second innings never came');
  } finally {
    stop();
    await server.kill();
  }
  const compared = [0, 0];
  for (const [seq, said] of seen) {
    const { rows: [now] } = await db.query('SELECT loop, innings, score, wickets FROM balls WHERE seq = $1', [seq]);
    const { rows } = await db.query(
      `SELECT p, COALESCE(SUM(runs) FILTER (WHERE me AND result IN ('1','2','3','4','6')), 0)::int AS r, COUNT(*) FILTER (WHERE me AND result <> 'wide')::int AS b,
        COUNT(*) FILTER (WHERE me AND result = '4')::int AS fours, COUNT(*) FILTER (WHERE me AND result = '6')::int AS sixes
       FROM (SELECT striker AS p, true AS me, runs, result FROM balls WHERE loop = $1 AND innings = $2 AND seq <= $3
             UNION ALL SELECT non_striker, false, runs, result FROM balls WHERE loop = $1 AND innings = $2 AND seq <= $3) x GROUP BY p ORDER BY p`, [now.loop, now.innings, seq]);
    const [innings, board, total, batting] = JSON.parse(said);
    assert.deepEqual([innings, board, total], [now.innings, `${now.score}/${now.wickets}`, `${now.score}/${now.wickets}`]);
    // Batters come in by their number. One who has just come in has no ball in the database yet.
    assert.deepEqual(batting.slice(0, rows.length), rows.map((r) => `${r.r} ${r.b} ${r.fours} ${r.sixes}`), `ball ${seq}`);
    assert.ok(batting.length === rows.length || (batting.length === rows.length + 1 && batting.at(-1) === '0 0 0 0'));
    compared[now.innings - 1]!++;
  }
  // At this speed the server sends a few balls together. tests/browser.ts looks at every single one.
  assert.ok(compared[0]! >= 20 && compared[1]! >= 5, `moments compared in each innings: ${compared}`);
});
