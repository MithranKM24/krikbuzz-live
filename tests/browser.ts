// Does the match page work in a real browser, on a phone and on a computer, at every stage of a match and after every ball?
// Usage: npm run test:browser [folder for pictures]. Needs Google Chrome (or CHROME=path). Runs on a database whose name ends in _test, and empties it.
import { startServer } from './setup.ts';
import { bowlNow, newDatabaseWith, playMatches, saveBalls } from './seeded.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { batterName, bowlerName, type Ball } from '../shared/cricket.ts';
import { oversFrom, perOver, scorecard } from '../shared/scorecard.ts';
import { db, feedDb } from '../server/src/db.ts';

const pictures = process.argv[2];
if (pictures) mkdirSync(pictures, { recursive: true });

const played = playMatches('browser'); // one whole match, always the same one
const breakAt = played.findIndex((p) => p.next.innings === 2) + 1;
const NEVER = 3_600_000; // the match stands still until bowlNow()

/** A server with the first `count` balls of that match already bowled, and the next one due after `firstIn`. */
async function serverAt(count: number, ballMs: number, firstIn = ballMs) {
  await newDatabaseWith(played.slice(0, count), firstIn);
  return startServer({ BALL_MS: String(ballMs) });
}

const profile = mkdtempSync(join(tmpdir(), 'krikbuzz-chrome-'));
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', '--no-first-run', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let server: Awaited<ReturnType<typeof startServer>> | undefined;
try {
  const port = await new Promise<string>((ok, fail) => {
    chrome.on('error', fail);
    let said = '';
    chrome.stderr.on('data', (d) => { const m = /127\.0\.0\.1:(\d+)/.exec((said += d)); if (m) ok(m[1]!); });
  });
  let page: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 40 && !page; i++, await sleep(100)) page = ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as any[]).find((x) => x.type === 'page');
  const ws = new WebSocket(page!.webSocketDebuggerUrl);
  await new Promise((r) => ws.once('open', r));
  let id = 0;
  const waiting = new Map<number, (v: any) => void>();
  const errors: string[] = [];
  ws.on('message', (m) => {
    const x = JSON.parse(String(m));
    if (x.id) waiting.get(x.id)!(x.result);
    else if (x.method === 'Runtime.exceptionThrown' || (x.method === 'Log.entryAdded' && x.params.entry.level === 'error')) errors.push(JSON.stringify(x.params).slice(0, 300));
  });
  const cdp = (method: string, params = {}) => new Promise<any>((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async <T>(expression: string): Promise<T> => {
    const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description}`);
    return r.result.value;
  };
  const until = async (what: string, test: string) => { for (const end = Date.now() + 8_000; !(await js<boolean>(test)); await sleep(50)) if (Date.now() > end) throw new Error(`never happened: ${what}`); };
  const press = async (key: string) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { Tab: 9, ArrowRight: 39, ArrowLeft: 37 }[key] }); };
  const size = (width: number, height = 812) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  const open = async () => { await cdp('Page.navigate', { url: `http://localhost:${server!.port}/` }); await until('the match is live', `document.querySelector('.status')?.textContent === 'Live' && !!document.querySelector('[role=tab]')`); };
  const picture = async (name: string) => { if (pictures) writeFileSync(join(pictures, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: true })).data, 'base64')); };
  for (const d of ['Runtime', 'Log', 'Page', 'Accessibility']) await cdp(`${d}.enable`);
  const chosen = `document.querySelector('[role=tab][aria-selected=true]').textContent`;

  // 1. Every stage, at four widths. The match stands still here.
  const stages: [name: string, balls: number, expect: RegExp][] = [
    ['first-innings', 70, /^Coastal Kings Batting now.*Highland Hawks have not batted yet\.$/s],
    ['innings-break', breakAt, /^Coastal Kings Innings over.*Innings break\. Highland Hawks need \d+ to win\.$/s],
    ['second-innings', breakAt + 60, /^Highland Hawks Batting now.*Coastal Kings Innings over/s],
    ['match-over', played.length, /^Match over\. .*Highland Hawks Innings over.*Coastal Kings Innings over/s],
  ];
  for (const [name, balls, expect] of stages) {
    server = await serverAt(balls, NEVER);
    for (const width of [320, 375, 768, 1200]) {
      await size(width);
      await open(); // in the last stage this is a page opened between two matches
      // With the keyboard only: the arrow key opens the tab, and Tab goes into it.
      await js(`document.querySelector('[role=tab]').click(), document.querySelector('[role=tab]').focus()`);
      await press('ArrowRight');
      assert.equal(await js(chosen), 'Scorecard');
      assert.equal(await js('document.activeElement.textContent'), 'Scorecard');
      await press('Tab');
      assert.equal(await js(`document.activeElement.getAttribute('role') + ' ' + document.getElementById(document.activeElement.getAttribute('aria-labelledby')).textContent`), 'tabpanel Scorecard');
      assert.match((await js<string>(`document.querySelector('[role=tabpanel]').textContent`)).replace(/\s+/g, ' '), expect, name);
      const layout = await js<Record<string, boolean>>(`(() => {
        const inside = (el, box) => { const a = el.getBoundingClientRect(), b = box.getBoundingClientRect(); return a.left >= b.left - 1 && a.right <= b.right + 1; };
        const panel = document.querySelector('[role=tabpanel]'), all = (s) => [...document.querySelectorAll(s)];
        return {
          'no sideways scrolling': document.documentElement.scrollWidth <= innerWidth,
          'tables fit': all('[role=tabpanel] table').every((t) => inside(t, panel)),
          'no cell is cut or runs into the next': all('[role=tabpanel] td, [role=tabpanel] th').every((c) => c.scrollWidth <= c.clientWidth + 1),
          'all tabs can be seen and are big enough to touch': all('[role=tab]').every((t) => inside(t, document.body) && t.getBoundingClientRect().height >= 44),
          'the scoreboard is still there': document.querySelector('.board .score').getBoundingClientRect().height > 40,
        };
      })()`);
      assert.deepEqual(Object.entries(layout).filter(([, ok]) => !ok), [], `${name} at ${width} px`);
      if (width === 375 || width === 1200) {
        for (const value of ['light', 'dark']) {
          await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
          await picture(`${name}-${width === 375 ? 'phone' : 'desktop'}-${value}`);
        }
      }
    }
    if (name === 'second-innings') {
      // What a screen reader is told.
      const { nodes } = await cdp('Accessibility.getFullAXTree');
      const names = (role: string) => nodes.filter((n: any) => !n.ignored && n.role?.value === role).map((n: any) => n.name?.value);
      assert.deepEqual(names('table'), ['Batting', 'Bowling', 'Partnerships', 'Batting', 'Bowling', 'Partnerships']);
      assert.deepEqual(names('columnheader').slice(0, 12), ['Batter', 'Runs', 'Balls faced', 'Fours', 'Sixes', 'Strike rate', 'Bowler', 'Overs', 'Maidens', 'Runs conceded', 'Wickets', 'Economy rate']);
      assert.ok(['Highland Hawks innings', 'Coastal Kings innings', 'Scoreboard'].every((n) => names('region').includes(n)), String(names('region')));
      assert.deepEqual(names('tab'), ['Ball by ball', 'Scorecard', 'Leaderboard', 'Ask', 'Chat']);
    }
    await server.kill();
    console.log(`${name}: four widths, keyboard, texts and layout are right`);
  }

  // 2. Live, over the end of an innings and the end of a match: scoreboard and scorecard after every single ball.
  await size(375);
  for (const from of [breakAt - 12, played.length - 12]) {
    server = await serverAt(from, 250);
    await open();
    await js(`(() => {
      const text = (el) => [...el.childNodes].map((n) => n.textContent).join(' ').replace(/\\s+/g, ' ').trim();
      window.log = [];
      [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === 'Scorecard').click();
      new MutationObserver(() => {
        const board = document.querySelector('.board'), card = [...document.querySelectorAll('.innings')].find((s) => s.ariaLabel.startsWith(board.querySelector('.team').textContent));
        if (!card) return;
        const [batting, bowling] = [...card.querySelectorAll('table')].map((t) => [...t.querySelectorAll('tbody tr')].map((r) => text(r)));
        const now = JSON.stringify({ team: board.querySelector('.team').textContent, score: board.querySelector('.score').textContent, overs: board.querySelector('.figures span').textContent, total: text(card.querySelector('tfoot tr:last-child')), batting, bowling });
        if (now !== window.log.at(-1)) window.log.push(now);
      }).observe(document.querySelector('main'), { subtree: true, childList: true, characterData: true });
    })()`);
    await sleep(14_000);
    // The ball by ball list still has every ball of the match, the newest first.
    await js(`document.querySelector('[role=tab]').click()`);
    await sleep(100);
    const feed = await js<{ balls: number; newest: string; says: string }>(`(() => { const t = (s) => document.querySelector(s).textContent; return { balls: document.querySelectorAll('.feed li').length, newest: t('.feed .count'), says: [t('.board .team'), t('.board .score'), t('.board .figures span')].join(' ') }; })()`);
    const seen = (await js<string[]>('window.log')).map((s) => JSON.parse(s));
    await server.kill();
    const { rows } = await db.query<Ball & { seq: number }>('SELECT seq, loop, innings, over, ball, striker, non_striker AS "nonStriker", bowler, result, runs, score, wickets FROM balls ORDER BY seq');
    // Every ball changes the overs or the score, so what the page showed can be found in the database, and must follow it one by one.
    const says = (b: Ball) => [b.innings === 1 ? 'Coastal Kings' : 'Highland Hawks', `${b.score}/${b.wickets}`, `${b.ball === 6 ? `${b.over}.0` : `${b.over - 1}.${b.ball}`} overs`].join(' ');
    const start = rows.findIndex((b) => b.seq >= from && says(b) === `${seen[0].team} ${seen[0].score} ${seen[0].overs}`);
    assert.ok(start >= 0, JSON.stringify(seen[0]));
    for (const [i, page] of seen.entries()) {
      const b = rows[start + i]!;
      assert.equal(`${page.team} ${page.score} ${page.overs}`, says(b), `ball ${b.seq}`);
      // The scorecard, from the stored balls with the two batters as the server saved them.
      const card = scorecard(rows.slice(0, start + i + 1).filter((x) => x.loop === b.loop && x.innings === b.innings));
      assert.equal(page.total, `Total ${oversFrom(card.legal)} overs, run rate ${perOver(b.score, card.legal) ?? '–'} ${b.score}/${b.wickets}`, `ball ${b.seq}`);
      for (const [n, p] of card.batting.entries()) assert.ok(page.batting[n].startsWith(`${batterName(b.innings, p.player)} ${p.out ? '' : 'not out'}`) && page.batting[n].includes(` ${p.runs} ${p.balls} ${p.fours} ${p.sixes} `), `ball ${b.seq}: ${page.batting[n]}, stored ${JSON.stringify(p)}`);
      for (const [n, p] of card.bowling.entries()) assert.ok(page.bowling[n].startsWith(`${bowlerName(b.innings, p.player)} ${oversFrom(p.legal)} `) && page.bowling[n].includes(` ${p.runs} ${p.wickets} `), `ball ${b.seq}: ${page.bowling[n]}, stored ${JSON.stringify(p)}`);
    }
    const at = rows.find((b) => b.seq >= from + seen.length - 1 && says(b) === feed.says)!;
    assert.deepEqual([feed.balls, feed.newest], [rows.filter((b) => b.loop === at.loop && b.seq <= at.seq).length, `${at.over - 1}.${at.ball}`]);
    const kinds = new Set(rows.slice(start, start + seen.length).map((b) => `${b.loop}-${b.innings}`));
    assert.ok(seen.length >= 25 && kinds.size === 2, `${seen.length} balls, innings ${[...kinds]}`);
    console.log(`live: ${seen.length} balls one by one, no ball skipped, through match-innings ${[...kinds].join(' to ')}`);
  }

  // 3. From one match to the next. Every change of the page is kept: how long it was there, and what it said.
  type Seen = { at: number; empty: boolean; over: boolean; score: string; card: string };
  const record = () => js(`(() => {
    [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === 'Scorecard').click();
    window.seen = [];
    const look = () => {
      const t = (s) => document.querySelector(s)?.textContent ?? '';
      const now = { empty: !t('.board .figures') || !t('.innings tfoot'), over: /win|tied/.test(t('.chase')) && t('.result').startsWith('Match over'), score: t('.board .team') + ' ' + t('.board .score'), card: t('[role=tabpanel]') };
      const { at, ...before } = window.seen.at(-1) ?? {};
      if (JSON.stringify(now) !== JSON.stringify(before)) window.seen.push({ at: performance.now(), ...now });
    };
    setTimeout(look);
    new MutationObserver(look).observe(document.querySelector('main'), { subtree: true, childList: true, characterData: true });
  })()`);
  const last = played.at(-1)!.ball;
  /** The finished match with its final score, then the first ball of the next one, and nothing else in between. */
  const checkChange = async (seen: Seen[]) => {
    assert.ok(seen.every((s) => !s.empty), 'the page was empty for a moment');
    const [end, next] = [seen.findIndex((s) => s.over), seen.findIndex((s, i) => !s.over && seen[i - 1]?.over)];
    assert.ok(end >= 0 && next > end, JSON.stringify(seen.map((s) => [s.over, s.score])));
    for (const s of seen.slice(end, next)) assert.deepEqual([s.over, s.score], [true, `Highland Hawks ${last.score}/${last.wickets}`]);
    const { rows: [ball] } = await db.query('SELECT score, wickets FROM balls WHERE loop = 2 ORDER BY seq LIMIT 1');
    assert.equal(seen[next]!.score, `Coastal Kings ${ball.score}/${ball.wickets}`);
    assert.match(seen[next]!.card, /^Coastal Kings Batting now.*Highland HawksHighland Hawks have not batted yet\.$/s);
    return seen[next]!.at - seen[end]!.at;
  };
  await size(375);
  server = await serverAt(played.length - 1, 2_300, NEVER);
  await open();
  await record();
  await saveBalls(played, 2_300, played.length - 1); // the last ball, and the next one after the real wait
  await sleep(4_000);
  console.log(`end of a match at the real speed: the finished scorecard stayed ${((await checkChange(await js('window.seen'))) / 1000).toFixed(1)} s, until the first ball of the next match`);
  await server.kill();

  server = await serverAt(played.length, NEVER);
  await open();
  await cdp('Page.reload');
  await sleep(300);
  await until('the finished match after a refresh', `/win|tied/.test(document.querySelector('.chase')?.textContent)`);
  await record();
  await sleep(200);
  const { port: samePort } = server;
  const connections = `performance.getEntriesByType('resource').filter((e) => e.name.endsWith('/leaderboard') && e.responseStatus === 200).length`; // the page asks for it on every connection
  const before = await js<number>(connections);
  await server.kill();
  await until('the page notices', `document.querySelector('.status').textContent === 'Reconnecting'`);
  await picture('match-over-reconnecting');
  server = await startServer({ BALL_MS: String(NEVER), PORT: String(samePort) });
  await until('the page is connected again', `${connections} > ${before}`);
  await bowlNow();
  await until('the next match', `document.querySelector('.board .team').textContent === 'Coastal Kings'`);
  await sleep(200);
  await checkChange(await js('window.seen'));
  await picture('next-match');
  await server.kill();
  console.log('refresh, then a lost connection, both between two matches: the finished scorecard stayed until the next match');

  assert.deepEqual(errors.filter((e) => !/ERR_CONNECTION|WebSocket/.test(e)), []); // the server was stopped on purpose
  console.log('no errors in the page');
} finally {
  chrome.kill();
  chrome.stderr.destroy(); // Google's updater, which Chrome may start, keeps the other end open long after
  await server?.kill().catch(() => {});
  await Promise.all([db.end(), feedDb.end()]);
  await new Promise((r) => (chrome.exitCode !== null || chrome.signalCode ? r(0) : chrome.once('exit', r)));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
