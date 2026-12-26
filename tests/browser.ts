// Does the match page work in a real browser, on a phone and on a computer, at every stage of a match and after every ball?
// Usage: npm run test:browser [folder for pictures]. Needs Google Chrome (or CHROME=path). Runs on a database whose name ends in _test, and empties it.
import { startServer } from './setup.ts';
import { bowlNow, newDatabaseWith, playMatches, saveBalls, type Played } from './seeded.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import express from 'express';
import { build } from 'vite';
import { WebSocket } from 'ws';
import { batterName, bowl, bowlerName, newMatch, TEAMS, type Ball, type Result } from '../shared/cricket.ts';
import { highlights } from '../shared/highlights.ts';
import { extrasOf, maidens, oversFrom, perOver, scorecard } from '../shared/scorecard.ts';
import { inWords } from '../shared/sentences.ts';
import { db, feedDb } from '../server/src/db.ts';
import type { Saved } from '../web/src/saved.ts';

const pictures = process.argv[2];
if (pictures) mkdirSync(pictures, { recursive: true });

const played = playMatches('browser'); // one whole match, always the same one
const breakAt = played.findIndex((p) => p.next.innings === 2) + 1;
const NEVER = 3_600_000; // the match stands still until bowlNow()

/** What the page must say about an innings that is over. */
const told = (match: Played[], innings: 1 | 2) => {
  const balls = match.map((p) => p.ball).filter((b) => b.innings === innings), card = scorecard(balls);
  const words = inWords(highlights(balls), balls[0]!.loop, innings);
  return [words.ai ? 'AI' : 'Template', `${TEAMS[innings - 1]!.name} made ${card.score}/${card.wickets} in ${oversFrom(card.legal)} overs, run rate ${perOver(card.score, card.legal) ?? '–'}`, ...words.highlights];
};
const firstCard = (match: Played[]) => ['Innings summary', ...told(match, 1)];
const finalPanel = (match: Played[]) => {
  const lead = match.findLast((p) => p.ball.innings === 1)!.ball.score - match.at(-1)!.ball.score;
  const [label, ...rest] = told(match, 2);
  return ['Match over', label!, lead < 0 ? 'Highland Hawks win' : lead ? `Coastal Kings win by ${lead} ${lead === 1 ? 'run' : 'runs'}` : 'Match tied', ...rest];
};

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
  const press = async (key: string) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { Tab: 9, Enter: 13, Escape: 27, ArrowRight: 39, ArrowLeft: 37 }[key], ...(key === 'Enter' && type === 'keyDown' && { text: '\r' }) }); };
  const size = (width: number, height = 812) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  const open = async () => { await cdp('Page.navigate', { url: `http://localhost:${server!.port}/` }); await until('the match is live', `document.querySelector('.status')?.textContent === 'Live' && !!document.querySelector('[role=tab]')`); };
  const picture = async (name: string) => { if (pictures) writeFileSync(join(pictures, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: true })).data, 'base64')); };
  for (const d of ['Runtime', 'Log', 'Page', 'Accessibility']) await cdp(`${d}.enable`);
  const chosen = `document.querySelector('[role=tab][aria-selected=true]').textContent`;
  /** The card of the first innings, and the panel at the end of a match. Each is null when it is not there. */
  const summary = async () => sleep(50).then(() => js<(string[] | null)[]>(`['.summary:not(.final)', '.final'].map((s) => { const el = document.querySelector(s); return el && [...el.querySelectorAll('h2, .source, p, li')].map((x) => x.textContent); })`)); // the panel comes a frame or two after the rest

  // 1. Every stage, at five widths. The match stands still here.
  const stages: [name: string, balls: number, expect: RegExp][] = [
    ['first-innings', 70, /^Coastal Kings Batting now.*Highland Hawks have not batted yet\.$/s],
    ['innings-break', breakAt, /^Coastal Kings Innings over.*Innings break\. Highland Hawks need \d+ to win\.$/s],
    ['second-innings', breakAt + 60, /^Highland Hawks Batting now.*Coastal Kings Innings over/s],
    ['match-over', played.length, /^Match over\. .*Highland Hawks Innings over.*Coastal Kings Innings over/s],
  ];
  for (const [name, balls, expect] of stages) {
    server = await serverAt(balls, NEVER);
    for (const width of [320, 375, 768, 896, 1200]) {
      await size(width);
      await open(); // in the last stage this is a page opened between two matches
      assert.deepEqual(await summary(), [balls >= breakAt ? firstCard(played) : null, balls === played.length ? finalPanel(played) : null], name);
      const placed = await js<Record<string, boolean>>(`(() => {
        const all = (s) => [...document.querySelectorAll(s)], box = (x) => x.getBoundingClientRect(), hits = (x) => { const r = box(x); return x.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); };
        return {
          'nothing in a summary is cut': all('.summary, .summary *').every((x) => (x.scrollWidth <= x.clientWidth + 1 || !x.clientWidth) && box(x).left >= box(x.closest('.summary')).left - 1 && box(x).right <= box(x.closest('.summary')).right + 1),
          'the end of the match is inside the window': all('.final, .final button').every((x) => box(x).top >= 0 && box(x).bottom <= innerHeight && box(x).left >= 0 && box(x).right <= innerWidth && box(x).height >= 44),
          'Close is not on the result': !document.querySelector('.final') || (() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.final strong')); const c = document.querySelector('.final button').getBoundingClientRect(); return [...r.getClientRects()].every((t) => t.right <= c.left || t.top >= c.bottom - 6); })(),
          'it covers no prediction': all('.picks button').every((b) => box(b).bottom > innerHeight || hits(b)),
          'it stands in the place of the score, which is then in the header': all('.final').length ? !hits(all('.board .score')[0]) && hits(all('.mini')[0]) && all('.mini')[0].textContent.includes(all('.board .score')[0].textContent) : hits(all('.board .score')[0]),
        };
      })()`);
      assert.deepEqual(Object.entries(placed).filter(([, ok]) => !ok).map(([what]) => what), [], `${name}, ${width} px`);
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
      await js('sessionStorage.clear()'); // so that the next page shows the end of the match again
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
    console.log(`${name}: five widths, keyboard, texts and layout are right`);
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
  type Seen = { at: number; empty: boolean; over: boolean; score: string; card: string; first: boolean; final: string };
  const record = () => js(`(() => {
    [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === 'Scorecard').click();
    window.seen = [];
    const look = () => {
      const t = (s) => document.querySelector(s)?.textContent ?? '';
      const now = { empty: !t('.board .figures') || !t('.innings tfoot'), over: /win|tied/.test(t('.chase')) && t('.result').startsWith('Match over'), score: t('.board .team') + ' ' + t('.board .score'), card: t('[role=tabpanel]'), first: [...document.querySelectorAll('p.sr')].some((p) => p.textContent.startsWith('Innings over')), final: t('.final') };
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
  await sleep(10_500);
  const seen = await js<Seen[]>('window.seen');
  console.log(`end of a match at the real speed: the finished scorecard stayed ${((await checkChange(seen)) / 1000).toFixed(1)} s, until the first ball of the next match`);
  await server.kill();
  // Its summary came with the last ball, stayed over the first balls of the next match, and went by itself. What a screen reader hears of the first innings went with its match.
  const [shown, gone] = [seen.findIndex((s) => s.final), seen.findLastIndex((s) => s.final) + 1];
  assert.ok(seen[shown]!.at - seen.find((s) => s.over)!.at < 100 && gone < seen.length && new Set(seen.slice(shown, gone).map((s) => s.final)).size === 1, JSON.stringify(seen.map((s) => [s.score, s.final])));
  assert.ok(seen.every((s) => s.first === (s.card.includes('Highland Hawks Innings over') || s.card.includes('Highland Hawks Batting now'))));
  const stayed = (seen[gone]!.at - seen[shown]!.at) / 1000;
  assert.ok(stayed > 8.5 && stayed < 9.5, `${stayed} s`);
  const { rows: [pace] } = await db.query('SELECT count(*)::int AS balls, max(extract(epoch FROM gap))::float AS longest FROM (SELECT loop, bowled_at - lag(bowled_at) OVER (ORDER BY seq) AS gap FROM balls WHERE seq >= $1) t WHERE loop = 2', [played.length]);
  assert.ok(pace.balls >= 4 && pace.longest < 2.7, JSON.stringify(pace));
  console.log(`the summary of the match stayed ${stayed.toFixed(1)} s, while ${pace.balls} balls of the next match came, at most ${pace.longest.toFixed(1)} s apart`);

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

  // The summaries in every other situation. Only timers of more than 8 seconds and keys heard by the whole page are counted: they belong to the panel.
  const { identifier: counted } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const [set, clear, add, remove] = [setTimeout, clearTimeout, addEventListener, removeEventListener];
    window.timers = new Set(); window.keys = 0;
    window.setTimeout = (f, ms, ...rest) => { const id = set(() => { timers.delete(id); f(...rest); }, ms); if (ms > 8_000) timers.add(id); return id; };
    window.clearTimeout = (id) => { timers.delete(id); clear(id); };
    window.addEventListener = (type, ...rest) => { if (type === 'keydown') keys++; add(type, ...rest); };
    window.removeEventListener = (type, ...rest) => { if (type === 'keydown') keys--; remove(type, ...rest); };
  }` });
  const noFinal = (what: string) => until(what, `!document.querySelector('.final')`);
  const loaded = async () => { await sleep(300); await until('the match is live', `document.querySelector('.status')?.textContent === 'Live' && !!document.querySelector('.board .score')`); };
  const team = (name: string) => until(name, `document.querySelector('.board .team').textContent === '${name}'`);
  const stopServer = async () => { const { port } = server!; await server!.kill(); await until('the page notices', `document.querySelector('.status').textContent === 'Reconnecting'`); return port; };
  const startAgain = async (port: number) => { const had = await js<number>(connections); server = await startServer({ BALL_MS: String(NEVER), PORT: String(port) }); await until('the page is connected again', `${connections} > ${had}`); };
  const enough = (since: number) => { const s = (Date.now() - since) / 1000; assert.ok(s > 8.5 && s < 9.8, `${s} s`); return s.toFixed(1); };

  // Refreshed twice and disconnected once while it is shown, before and after the next match begins: always there, and never for longer.
  await size(375);
  server = await serverAt(played.length, NEVER);
  await open();
  let since = Date.now();
  await sleep(50);
  assert.deepEqual(await js('[document.activeElement.tagName, timers.size, keys]'), ['BODY', 1, 1]); // it does not take the keyboard
  const spot = await js<{ x: number; y: number }>(`(() => { const t = [...document.querySelectorAll('[role=tab]')].at(-1); t.scrollIntoView({ block: 'start' }); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 });
  assert.equal(await js(chosen), 'Chat'); // the page beside it works
  await cdp('Page.reload');
  await loaded();
  assert.deepEqual(await summary(), [firstCard(played), finalPanel(played)]);
  await bowlNow();
  await team('Coastal Kings');
  assert.deepEqual(await summary(), [null, finalPanel(played)]);
  await cdp('Page.reload');
  await loaded();
  assert.deepEqual([await js(`document.querySelector('.board .team').textContent`), ...await summary()], ['Coastal Kings', null, finalPanel(played)]);
  const port1 = await stopServer();
  assert.deepEqual(await summary(), [null, finalPanel(played)]);
  await startAgain(port1);
  assert.deepEqual(await summary(), [null, finalPanel(played)]);
  await noFinal('it goes by itself');
  const left = enough(since);
  await cdp('Page.reload');
  await loaded();
  assert.deepEqual([await summary(), await js('[timers.size, keys]')], [[null, null], [0, 0]]);
  await server.kill();

  // A whole match later within its time: the new one takes its place, and the timer of the old one does not close it.
  const matches = playMatches('browser', 3), second = matches.filter((p) => p.ball.loop === 2), two = played.length + second.length;
  server = await serverAt(played.length, NEVER);
  await open();
  const firstSince = Date.now();
  await sleep(3_000);
  await saveBalls(matches.slice(0, two), NEVER, played.length);
  await until('the end of the second match', `document.querySelector('.final')?.textContent.includes(${JSON.stringify(told(second, 2)[1])})`);
  since = Date.now();
  assert.deepEqual([await summary(), await js(`[document.querySelectorAll('.final').length, timers.size, keys]`)], [[firstCard(second), finalPanel(second)], [1, 1, 1]]);
  await bowlNow();
  await team('Coastal Kings');
  await sleep(firstSince + 9_600 - Date.now());
  assert.deepEqual(await summary(), [null, finalPanel(second)]);
  await until('it goes by itself', `!document.querySelector('.final')`);
  enough(since);
  assert.deepEqual(await js('[timers.size, keys]'), [0, 0]);
  await server.kill();

  // Disconnected in the second innings: the card stays. Back only in the next match: nothing is left of the old one.
  const away = breakAt + 60;
  server = await serverAt(away, NEVER);
  await open();
  let port2 = await stopServer();
  assert.deepEqual(await summary(), [firstCard(played), null]);
  await saveBalls(played.slice(0, away + 20), NEVER, away);
  await startAgain(port2);
  await loaded();
  assert.deepEqual(await summary(), [firstCard(played), null]);
  port2 = await stopServer();
  await saveBalls(matches.slice(0, played.length + 5), NEVER, away + 20);
  await startAgain(port2);
  await team('Coastal Kings');
  assert.deepEqual([await summary(), await js('timers.size')], [[null, null], 0]);
  await server.kill();

  // Closed with the keyboard or with Escape, and not back after a refresh. This match is as short as one can be.
  const byHand = (results: Result[]) => { const all: Played[] = []; for (const r of results) all.push(bowl(all.at(-1)?.next ?? newMatch(1), r)); assert.equal(all.at(-1)!.next.loop, 2); return all; };
  const shortest = byHand([...Array<Result>(10).fill('bowled'), 'wide']);
  await newDatabaseWith(shortest, NEVER);
  server = await startServer({ BALL_MS: String(NEVER) });
  await open();
  assert.deepEqual(await summary(), [firstCard(shortest), finalPanel(shortest)]);
  assert.equal((await summary())[1]![3], 'Highland Hawks made 1/0 in 0 overs, run rate –');
  const { nodes: tree } = await cdp('Accessibility.getFullAXTree');
  const has = (role: string, name: string) => tree.some((n: any) => !n.ignored && n.role?.value === role && n.name?.value === name);
  assert.ok(has('region', 'Innings summary') && has('region', 'Match summary') && has('button', 'Close') && has('heading', 'Match over'));
  assert.deepEqual(await js(`[...document.querySelectorAll('p.sr[aria-live=polite]')].map((p) => p.textContent.slice(0, 50)).slice(1)`), ['Innings over. Coastal Kings made 0/10 in 1.4 overs', 'Match over. Highland Hawks win. Highland Hawks mad']);
  await js(`[...document.querySelectorAll('.picks button')].at(-1).focus()`);
  await press('Tab');
  assert.equal(await js('document.activeElement.textContent'), 'Close');
  await press('Enter');
  await noFinal('closed with the keyboard');
  await press('Tab');
  assert.equal(await js('document.activeElement.textContent'), 'Ball by ball'); // the keyboard goes on from the same place
  assert.deepEqual(await js('[timers.size, keys]'), [0, 0]);
  await cdp('Page.reload');
  await loaded();
  assert.deepEqual(await summary(), [firstCard(shortest), null]);
  await js('sessionStorage.clear()');
  await open();
  assert.deepEqual((await summary())[1], finalPanel(shortest));
  await press('Escape');
  await noFinal('closed with Escape');
  await server.kill();

  // The longest texts on the smallest phone, upright and on its side: five overs with two wickets each, in both innings.
  const longest = byHand([1, 2].flatMap(() => [...Array<Result[]>(4).fill(['1', 'bowled', 'bowled', '0', '0', '0']).flat(), '1', 'bowled', 'bowled']) as Result[]);
  assert.ok(Math.max(...finalPanel(longest).map((t) => t.length)) > 160);
  assert.deepEqual([firstCard(played), finalPanel(played), firstCard(longest), finalPanel(longest)].map((s) => s[1]), ['AI', 'AI', 'Template', 'Template']); // the page showed each of them
  await newDatabaseWith(longest, NEVER);
  server = await startServer({ BALL_MS: String(NEVER) });
  await size(320, 568);
  await open();
  assert.deepEqual(await summary(), [firstCard(longest), finalPanel(longest)]);
  const fits = `(() => {
    const all = [...document.querySelectorAll('.summary, .summary *')], panel = document.querySelector('.final').getBoundingClientRect(), close = document.querySelector('.final button').getBoundingClientRect();
    return [document.documentElement.scrollWidth <= innerWidth, all.every((x) => x.scrollWidth <= x.clientWidth + 1 || !x.clientWidth), panel.top >= 0 && panel.bottom <= innerHeight, close.top >= 0 && close.bottom <= innerHeight, (() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.final strong')); const c = document.querySelector('.final button').getBoundingClientRect(); return [...r.getClientRects()].every((t) => t.right <= c.left || t.top >= c.bottom - 6); })()];
  })()`;
  assert.deepEqual(await js(fits), [true, true, true, true, true]);
  if (pictures) writeFileSync(join(pictures, 'longest-320.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
  await size(568, 320);
  await sleep(100);
  assert.deepEqual(await js(fits), [true, true, true, true, true]);
  // No sentence waits below the edge of the panel, also when the phone is turned while it is shown.
  for (const [width, height] of [[568, 320], [320, 568], [640, 360], [390, 844], [430, 932], [768, 1024], [1280, 800], [568, 320]] as const) {
    await size(width, height);
    await sleep(100);
    assert.deepEqual(await js(`(() => {
      const p = document.querySelector('.final'), box = p.getBoundingClientRect(), last = p.querySelector('li:last-child').getBoundingClientRect(), letters = parseFloat(getComputedStyle(p.querySelector('li')).fontSize) * parseFloat(getComputedStyle(p.querySelector('ol')).zoom);
      return [p.scrollHeight <= p.clientHeight, last.bottom <= Math.min(box.bottom, innerHeight), letters >= 10];
    })()`), [true, true, true], `${width} x ${height}`);
  }
  await server.kill();
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: counted });
  console.log(`summaries: refreshed twice and disconnected once it still went after ${left} s. A second match end replaced the first, nothing stayed after a longer break, and Close, Escape, long texts and a screen reader work`);

  // The summaries are never in the way. Someone is writing on a phone when an innings ends, and when the match ends: in the whole window,
  // as on phones that lay the keyboard over the page, and in the 508 pixels that are left on phones that make the window smaller for it.
  const fan = async () => {
    const res = await fetch(`http://localhost:${server!.port}/api/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'writes@example.com', password: 'secret1', name: 'Writes' }) });
    await open();
    await js(`localStorage.setItem('krikbuzz-session', ${JSON.stringify(await res.text())})`);
    await js('sessionStorage.clear()');
    await open();
  };
  const openTab = (name: string) => js(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === '${name}').click()`);
  const heard = (what: string) => until(what, `[...document.querySelectorAll('p.sr')].some((p) => p.textContent.startsWith('${what}'))`);
  const field = () => js<{ top: number; text: string; free: boolean }>(`(() => {
    const f = document.querySelector('.tabs input'), r = f.getBoundingClientRect();
    return { top: Math.round(r.top), text: f.value, free: document.activeElement === f && r.top >= document.querySelector('.top').getBoundingClientRect().bottom && r.bottom <= innerHeight && [r.left + 5, r.x + r.width / 2, r.right - 5].every((x) => document.elementFromPoint(x, r.y + r.height / 2) === f) };
  })()`);
  const moves: Record<string, number[]> = {};
  for (const height of [844, 508]) for (const tab of ['Ask', 'Chat']) {
    const what = `${tab}, ${height} px`;
    const write = async (from: number) => {
      server = await serverAt(from, NEVER);
      await size(390, height);
      await fan();
      await openTab(tab);
      await js(`(() => { const f = document.querySelector('.tabs input'); f.focus(); scrollBy(0, f.getBoundingClientRect().top - 254); })()`); // the middle of 508, or as near as the page can go
      await cdp('Input.insertText', { text: 'Who is' });
      const before = await field();
      assert.deepEqual([before.text, before.free], ['Who is', true], what);
      await bowlNow();
      return before;
    };
    const before = await write(breakAt - 1);
    await heard('Innings over');
    await sleep(100);
    assert.deepEqual(await field(), before, what); // not one pixel
    await bowlNow();
    await until('the second innings', `document.querySelector('.board .team').textContent === 'Highland Hawks'`);
    await cdp('Input.insertText', { text: ' top?' });
    const after = await field();
    assert.deepEqual([after.text, after.free], ['Who is top?', true], what);
    (moves[tab] ??= []).push(after.top - before.top);
    await openTab('Ball by ball');
    assert.deepEqual(await summary(), [firstCard(played), null], what);
    await server!.kill();

    const atEnd = await write(played.length - 1);
    await heard('Match over');
    await sleep(100);
    assert.deepEqual(await field(), atEnd, what);
    assert.equal(await js(`getComputedStyle(document.querySelector('.final')).visibility`), 'hidden');
    await js('document.activeElement.blur()');
    assert.equal(await js(`getComputedStyle(document.querySelector('.final')).visibility`), 'visible'); // it has only waited
    await server!.kill();
  }

  // A prediction is made with a real click while the end of the last match is shown. Wherever the page is scrolled to, down and up again, the buttons are free.
  server = await serverAt(played.length - 1, NEVER);
  await size(390, 844);
  await fan();
  await bowlNow(); // the server bowls the last ball itself, and with it opens the first over of the next match
  await heard('Match over');
  await sleep(50);
  const pick = (n: number) => js<{ x: number; y: number }>(`(() => { const r = document.querySelectorAll('.picks button')[${n}].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...(await pick(1)), button: 'left', clickCount: 1 });
  await until('the prediction is made', `document.querySelectorAll('.picks button')[1].getAttribute('aria-pressed') === 'true'`);
  assert.deepEqual((await db.query('SELECT loop, innings, over FROM predictions')).rows, [{ loop: 2, innings: 1, over: 1 }]);
  assert.deepEqual([(await summary())[1]![0], (await summary())[1]!.length], ['Match over', 7]); // and it is still there
  if (pictures) writeFileSync(join(pictures, 'match-over-390.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'));
  // The panel stays in the place of the score, so it goes away with it when the page is scrolled. The header has the score then, and the panel and the buttons never meet.
  for (const [width, height] of [[390, 844], [320, 568], [320, 640], [667, 375], [844, 390]] as const) {
    await size(width, height);
    await sleep(100);
    const covered = await js<string[]>(`(async () => {
      const box = (s) => document.querySelector(s).getBoundingClientRect(), wrong = [], end = Math.round(box('.tabs').top + scrollY);
      if (!document.querySelector('.final')) return ['the panel was already gone'];
      const down = Array.from({ length: Math.ceil(end / 40) }, (_, i) => i * 40);
      for (const y of [...down, ...down.toReversed()]) {
        scrollTo(0, y);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const panel = box('.final'), row = box('.picks'), mid = row.y + row.height / 2, bar = box('[role=tablist]'), low = getComputedStyle(document.querySelector('[role=tablist]')).position === 'fixed' ? bar.top : innerHeight;
        if (box('.top').top !== 0 || !document.querySelector('.mini').offsetHeight) wrong.push('no score in the header at ' + y);
        if (Math.min(panel.right, row.right) > Math.max(panel.left, row.left) && Math.min(panel.bottom, row.bottom) > Math.max(panel.top, row.top)) wrong.push('the panel is on the buttons at ' + y);
        if (mid > box('.top').bottom && mid < low && ![...document.querySelectorAll('.picks button')].every((b) => b.contains(document.elementFromPoint(b.getBoundingClientRect().x + 20, mid)))) wrong.push('buttons covered at ' + y);
      }
      scrollTo(0, 0);
      return wrong;
    })()`);
    assert.deepEqual(covered, [], `${width} x ${height}`);
  }

  // Beside a phone's gesture bar too the whole chart can be seen, its numbers do not touch, and the longest texts beside the buttons are whole and move nothing.
  await server.kill();
  server = await serverAt(played.length - 1, NEVER);
  await fan();
  await db.query(`INSERT INTO predictions (match_id, loop, innings, over, user_id, bucket, status, points) SELECT 'demo', 1, 2, o, id, '6-10', 'scored', 10 FROM users, generate_series(16, 19) o`);
  await open();
  await until('the points under the chart', `document.querySelectorAll('.bars b').length === 4`);
  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [414, 896], [568, 320], [640, 360], [740, 360], [844, 390], [1600, 900]] as const) {
    await size(width, height);
    await cdp('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 34, bottomMax: 34 } });
    await sleep(100);
    const wrong = await js<string[]>(`(async () => {
      const $ = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)], box = (e) => e.getBoundingClientRect(), wrong = [];
      const letters = (n) => { const r = document.createRange(); r.selectNodeContents(n); return box(r); };
      const apart = (what, boxes) => boxes.forEach((b, i) => { if (i && b.left < boxes[i - 1].right + 1) wrong.push(what + ' touch at ' + i); });
      const places = () => all('.picks button').map((b) => [box(b).x, box(b).y + scrollY, box(b).width, box(b).height].map(Math.round).join(' ')).join(', '), before = places();
      if (!$('.mine li').textContent.startsWith('Over 19') || getComputedStyle($('.mine li')).position === 'absolute') wrong.push('the newest prediction is not shown');
      if ($('.question h2').textContent !== 'Next match, over 1') wrong.push('another question');
      $('.closes').textContent = 'Closes within 5 balls';
      $('.mine li').children[1].textContent = 'You said 6-10, it was 10';
      if ($('.closes').scrollWidth > $('.closes').clientWidth) wrong.push('the closing time is cut');
      apart('question and closing time', [letters($('.question h2')), letters($('.closes'))]);
      apart('parts of a prediction', [...$('.mine li').children].map(letters));
      if (letters($('.mine li').lastChild).right > box($('.predict')).right) wrong.push('a prediction is too wide');
      if (places() !== before) wrong.push('the buttons moved');
      apart('over numbers', all('.bars li > span:last-child').map((s) => letters(s.firstChild)));
      apart('points', all('.bars b').map(letters));
      if (all('.scale span').some((s) => s.offsetParent && letters(s).right > innerWidth - 4)) wrong.push('the scale is at the edge');
      const bar = $('[role=tablist]'), low = getComputedStyle(bar).position === 'fixed' ? box(bar).top : innerHeight;
      if (low < innerHeight && innerHeight - Math.max(...[...bar.children].map((t) => box(t).bottom)) < 34) wrong.push('the tabs are on the gesture bar');
      scrollTo(0, box($('.bars')).bottom + scrollY - low);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (box($('.bars')).bottom > low + 1 || box($('.key')).top < box($('.top')).bottom) wrong.push('the chart cannot be seen whole');
      if (document.documentElement.scrollWidth > innerWidth) wrong.push('the page is too wide');
      scrollTo(0, 0);
      return wrong;
    })()`);
    assert.deepEqual(wrong, [], `${width} x ${height}`);
  }
  await cdp('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  console.log('the chart: whole above the bar, readable and without texts that touch, at nine sizes');
  await server.kill();

  // Whatever is kept for the panel, the page comes, removes it, and shows the end of the next match as always.
  const right = { innings: 2, score: 1, wickets: 1, legal: 6, highlights: ['A.', 'B.', 'C.'], ai: false, result: 'Match tied', at: 1 }, soon = Date.now() + 600_000;
  server = await serverAt(played.length - 1, NEVER);
  await open();
  for (const bad of ['{oops', '5', 'null', '{}', JSON.stringify({ at: 1, until: soon }), JSON.stringify({ ...right, until: soon, highlights: 'none' }), JSON.stringify({ ...right, until: soon, highlights: ['A.', 'B.', null] }), JSON.stringify({ ...right, until: soon, highlights: ['A.', 'B.'] }), JSON.stringify({ ...right, until: soon, highlights: ['A', 'B', 'C'].map((title) => ({ title, text: 'x' })) }), JSON.stringify({ ...right, until: soon, result: { a: 1 } })]) {
    await js(`sessionStorage.setItem('krikbuzz-final', ${JSON.stringify(bad)})`);
    await open();
    assert.deepEqual([await summary(), await js(`sessionStorage.getItem('krikbuzz-final')`)], [[firstCard(played), null], null], bad);
  }
  await js(`sessionStorage.setItem('krikbuzz-final', ${JSON.stringify(JSON.stringify({ ...right, until: soon }))})`); // and without a fault it is shown
  await open();
  assert.deepEqual((await summary())[1], ['Match over', 'Template', 'Match tied', 'Highland Hawks made 1/1 in 1 overs, run rate 1.00', 'A.', 'B.', 'C.']);
  await js('sessionStorage.clear()');
  await open();
  await js(`sessionStorage.setItem('krikbuzz-final', '{oops')`);
  await saveBalls(played, NEVER, played.length - 1);
  await heard('Match over');
  assert.deepEqual(await summary(), [firstCard(played), finalPanel(played)]);
  await server.kill();
  console.log(`out of the way: someone writing in Ask or Chat is not moved by a summary (by the scoreboard of the second innings: ${JSON.stringify(moves)} px), a prediction is made beside the end of the match, and damaged data never breaks the page`);

  // Someone who is about to press a prediction button never misses it: in 186 balls, over the end of an innings, the end of the match and into the next one, no button moves or changes its size. (The page is watched in every frame.)
  // The server sends balls that are close together in one go. Here the page gets them one by one, so that it draws every one of them.
  const oneByOne = (await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.WebSocket = class extends WebSocket { set onmessage(take) { const waiting = []; super.onmessage = (e) => waiting.push(e); setInterval(() => { if (waiting.length) take(waiting.shift()); }, 35); } };` })).identifier;
  const drawn: number[] = [];
  for (const [width, height] of [[320, 568], [1440, 900]] as const) {
    server = await serverAt(played.length - 186, 20, 4_000);
    await size(width, height);
    await open();
    await js(`(() => {
      const at = () => [...document.querySelectorAll('.picks button')].map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y + scrollY, r.width, r.height].map(Math.round).join(' '); }).join(', ');
      window.spots = [at()]; window.scores = new Set(); window.ended = 0;
      const look = () => { const now = at(); if (now !== spots.at(-1)) spots.push(now); scores.add(document.querySelector('.board').textContent); if (!ended && /win|tied/.test(document.querySelector('.chase')?.textContent)) ended = scores.size; requestAnimationFrame(look); };
      look();
    })()`);
    await until('the balls so far', `document.querySelectorAll('.feed li').length === ${played.length - 186}`);
    await sleep(9_000);
    await until('the first over of the next match', `ended > 0 && document.querySelector('.board .team').textContent === 'Coastal Kings'`);
    drawn.push(await js<number>('ended'));
    assert.equal(await js('spots.length'), 1, `${width} px: ${JSON.stringify(await js('spots.slice(0, 5)'))}`);
    assert.ok(drawn.at(-1)! > 180, `only ${drawn.at(-1)} of 186 balls were drawn`);
    await server.kill();
  }
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: oneByOne });
  console.log(`the prediction buttons did not move in a whole match, 186 balls of it live, at 320 and at 1440 px (${drawn.join(' and ')} different scoreboards drawn one by one)`);

  // On a wide window there are two lists of tabs, and on the widest the match has none. AI is named once, and not beside every ball.
  await newDatabaseWith(played.slice(0, 70), NEVER);
  server = await startServer({ BALL_MS: String(NEVER), COMMENTARY_FILE: 'server/data/commentary.json' });
  await size(1440, 900);
  await open();
  const lists = () => js<unknown>(`[...document.querySelectorAll('[role=tablist]')].map((l) => [l.ariaLabel, ...[...l.children].map((t) => t.textContent)])`);
  const fans = ['Fans', 'Leaderboard', 'Ask', 'Chat'];
  assert.deepEqual(await lists(), [['The match', 'Ball by ball', 'Scorecard'], fans]);
  assert.equal(await js(`new Set([...document.querySelectorAll('[id]')].map((e) => e.id)).size === document.querySelectorAll('[id]').length`), true); // each tab still points at its own panel
  await js(`document.querySelector('[role=tab]').focus()`);
  await press('ArrowRight');
  assert.equal(await js('document.activeElement.textContent'), 'Scorecard');
  await press('ArrowRight');
  await openTab('Chat');
  assert.deepEqual(await js(`[...document.querySelectorAll('[role=tab][aria-selected=true]')].map((t) => t.textContent)`), ['Ball by ball', 'Chat']); // the arrows stay in their list
  assert.deepEqual(await js(`[document.querySelectorAll('.written').length, document.querySelectorAll('.feed .source').length]`), [0, 70]); // templates only
  for (let n = 71; n <= 73; n++) { await bowlNow(); await until('a ball', `document.querySelectorAll('.feed li').length === ${n}`); }
  assert.deepEqual(await js(`[document.querySelectorAll('.written').length, [...document.querySelectorAll('.feed li')].slice(0, 4).map((l) => !!l.querySelector('.source')), document.querySelectorAll('.now .source').length]`), [1, [false, false, false, true], 0]);
  await size(1600, 900);
  await until('three columns', `document.querySelectorAll('[role=tablist]').length === 1`);
  assert.deepEqual([await lists(), await js(`[...document.querySelectorAll('.group > h2')].map((h) => h.textContent)`), await js(`!!document.querySelector('.feed') && !!document.querySelector('.innings')`)], [[fans], ['Ball by ball', 'Scorecard'], true]);
  // Turning a tablet: what was chosen last stays open, with the text in it.
  await openTab('Ask');
  await js(`document.querySelector('.ask input').focus()`);
  await cdp('Input.insertText', { text: 'Who is' });
  await size(1024, 900);
  await until('one list', `document.querySelectorAll('[role=tab]').length === 5`);
  assert.deepEqual([await js(chosen), await js(`document.querySelector('.ask input').value`)], ['Ask', 'Who is']);
  await size(1440, 900);
  await until('two lists', `document.querySelectorAll('[role=tablist]').length === 2`);
  assert.deepEqual([await js(`[...document.querySelectorAll('[role=tab][aria-selected=true]')].map((t) => t.textContent)`), await js(`document.querySelector('.ask input').value`)], [['Ball by ball', 'Ask'], 'Who is']);
  await size(390, 844);
  await until('one bar', `document.querySelectorAll('[role=tab]').length === 5`);
  assert.deepEqual(await js(`(() => { const l = document.querySelector('[role=tablist]'), r = l.getBoundingClientRect(); return [getComputedStyle(l).position, r.bottom === innerHeight, document.querySelectorAll('[role=tablist]').length]; })()`), ['fixed', true, 1]);
  await server.kill();
  console.log('tabs: two lists at 1440 px, one beside two open columns at 1600 px, one bar at the bottom at 390 px, and AI is named once');

  // The keyboard of a phone, upright and on its side, in both ways that browsers have: the window gets smaller, or the keyboard lies over the page and only the visual viewport gets smaller.
  // Headless Chrome has no keyboard. A page scale makes the visual viewport smaller here, and nothing but the page itself brings the field into view.
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true }); // without it :focus does not count in a window that nobody has clicked on
  const drawnTwice = (ms = 40) => js(`new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), ${ms}))`);
  for (const tab of ['Ask', 'Chat']) for (const way of ['smaller', 'over'] as const) {
    let what = '';
    const phone = async (width: number, height: number, room = height) => {
      what = `${tab}, ${width} x ${height}, ${room} px above the keyboard, ${way}`;
      await cdp('Emulation.setDeviceMetricsOverride', { width, height: way === 'smaller' ? room : height, deviceScaleFactor: 2, mobile: true });
      await cdp('Emulation.setPageScaleFactor', { pageScaleFactor: way === 'over' ? height / room : 1 });
      await drawnTwice();
    };
    const seen = async () => assert.deepEqual(await js(`(() => {
      const f = document.querySelector('.chat form input'), r = f.getBoundingClientRect(), v = visualViewport, header = document.querySelector('.top').getBoundingClientRect().bottom;
      return { focus: document.activeElement === f, below: r.top >= Math.max(v.offsetTop, header) - 1, above: r.bottom <= v.offsetTop + v.height + 1 };
    })()`), { focus: true, below: true, above: true }, what);
    const tapAt = (y: number) => js(`(() => { const f = document.querySelector('.chat form input'); f.blur(); scrollBy({ top: f.getBoundingClientRect().top - ${y}, behavior: 'instant' }); })()`).then(() => drawnTwice());
    const focus = () => js(`document.querySelector('.chat form input').focus({ preventScroll: true })`).then(() => drawnTwice());
    const y = () => js<number>('Math.round(scrollY)');
    const spots = () => js(`[...document.querySelectorAll('.picks button')].map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y + scrollY, r.width, r.height].map(Math.round).join(' '); }).join(', ')`);
    const header = () => js(`[getComputedStyle(document.querySelector('.top')).position, getComputedStyle(document.documentElement).scrollPaddingTop]`);

    server = await serverAt(70, NEVER);
    await phone(390, 740);
    await fan();
    await openTab(tab);
    await js(`document.querySelector('.chat').style.paddingBottom = '2000px'`); // a long conversation
    // Upright nothing is different: the header stays, the bar goes away while someone writes and comes back.
    const bar = (is: '>=' | '<') => until(`the bar ${is} the edge: ${what}`, `Math.round(document.querySelector('[role=tablist]').getBoundingClientRect().top) ${is} innerHeight`);
    const upright = await spots();
    for (const room of [430, 300]) {
      await phone(390, 740);
      await tapAt(480);
      await focus();
      await phone(390, 740, room);
      await bar('>=');
      await seen();
      assert.deepEqual(await header(), ['sticky', '56px'], what);
      if (way === 'over') assert.equal(await spots(), upright, what); // a smaller window has the lower board of a small phone, above what can be seen
    }
    // Turned while someone writes, and back again.
    await phone(800, 304, 75);
    await seen();
    await phone(390, 740, 430);
    await seen();
    await phone(390, 740);
    assert.equal(await spots(), upright, what);
    await js('document.activeElement.blur()');
    await bar('<');

    // On its side, wherever the field was tapped. Neither the page nor a prediction button moves when it gets the focus.
    await phone(800, 304);
    const side = await spots();
    for (const room of [60, 75, 110, 150]) for (const at of [60, 152, 240]) {
      await phone(800, 304);
      await tapAt(at);
      const before = await y();
      await focus();
      assert.deepEqual([await y(), await header()], [before, ['relative', '0px']], what);
      await phone(800, 304, room);
      await seen();
      await cdp('Input.insertText', { text: 'W' });
      await drawnTwice();
      await seen();
      assert.equal(await spots(), side, what);
    }
    // A keyboard that slides in.
    await phone(800, 304);
    await tapAt(240);
    await focus();
    for (let room = 290; room > 110; room -= 15) await phone(800, 304, room);
    await seen();
    // It is closed again: the page stays. Someone who then reads further down is not pulled back when the address bar goes away and comes back.
    const writing = await y();
    await phone(800, 304);
    await seen();
    assert.equal(await y(), writing, what);
    await phone(800, 360);
    await phone(800, 304);
    assert.equal(await y(), writing, what);
    await js(`scrollBy({ top: 900, behavior: 'instant' })`);
    await drawnTwice();
    for (const height of [360, 304]) {
      await phone(800, height);
      assert.equal(await y(), writing + 900, what);
    }
    await js('document.activeElement.blur()');
    assert.deepEqual([await header(), await spots()], [['sticky', '56px'], side], what);
    assert.equal(await js(`document.querySelector('.top').getBoundingClientRect().top`), 0, what);

    // A real tap near the upper edge of the button sends what was written, with no more room than this.
    if (way === 'smaller') for (const room of [60, 75, 110]) {
      await phone(800, 304);
      await tapAt(152);
      await focus();
      await phone(800, 304, room);
      await js(`window.sends = 0; document.querySelector('.chat form').addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); sends++; }, { capture: true, once: true })`); // counted, and not sent to the server
      await cdp('Input.synthesizeTapGesture', await js(`(({ x, y, width }) => ({ x: x + width / 2, y: y + 8 }))(document.querySelector('.chat form button').getBoundingClientRect())`));
      await until(`sent: ${what}`, 'sends === 1');
    }
    await server.kill();
  }
  await cdp('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });

  // The same with a real tap on the field, on a phone on its side: the form gets the window to itself, in full screen when the browser allows it.
  // Measured on a phone with Chrome 159, 873 x 393: the keyboard left 110 px in full screen and 40 px without it, Chrome's own notice lay just above the keyboard for 3.8 seconds, from 35 to 102 px,
  // and Chrome reported 64, 115 or even 0 px. So the place is compared with what was really left, and not with what the browser says.
  await cdp('Page.bringToFront'); // Chrome gives full screen only to the page in front
  for (const tab of ['Ask', 'Chat']) {
    const phone = (width: number, height: number) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }).then(() => drawnTwice());
    const middle = (s: string) => js<{ x: number; y: number }>(`(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.querySelector('${s}').getBoundingClientRect())`);
    const tap = async (s: string) => { await cdp('Input.synthesizeTapGesture', await middle(s)); await drawnTwice(120); };
    const [FIELD, SEND, CLOSE] = ['.chat form input', '.chat form button', '.beside button'];
    const now = () => js<any>(`(() => {
      const [f, b] = ['${FIELD}', '${SEND}'].map((s) => document.querySelector(s)), at = (x, y) => document.elementFromPoint(x, y), box = (e) => e.getBoundingClientRect(), part = [.02, .3, .6, .98];
      return {
        full: !!document.fullscreenElement, asked: asked.length, alone: part.every((x) => part.every((y) => at(innerWidth * x, innerHeight * y)?.closest('.chat form, .beside'))),
        usable: [f, b].every((e) => at(box(e).x + box(e).width / 2, box(e).y + box(e).height / 2) === e), focus: document.activeElement === f, text: f.value, caret: f.selectionStart,
        y: Math.round(scrollY), header: getComputedStyle(document.querySelector('.top')).position, viewport: document.querySelector('meta[name=viewport]').content,
        picks: [...document.querySelectorAll('.picks button')].map((p) => [box(p).x, box(p).y + scrollY].map(Math.round).join()).join(' '),
      };
    })()`);
    /** All three are whole above the notice, and with a finger the buttons are as high as everywhere else. */
    const above = async () => assert.deepEqual(await js(`['${FIELD}', '${SEND}', '${CLOSE}'].map((s) => document.querySelector(s)).map((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= 35 && r.height >= 32 && (e.matches('input') || document.elementFromPoint(r.x + r.width / 2, 46) === e); })`), [true, true, true], `${tab}: above the notice`);
    const TEXT = 'Who is the top scorer?';

    server = await serverAt(70, NEVER);
    await phone(841, 352);
    await fan();
    await openTab(tab);
    await js(`(() => {
      document.querySelector('.chat').style.paddingBottom = '2000px';
      window.asked = []; window.sent = [];
      const ask = Element.prototype.requestFullscreen, fetched = window.fetch;
      window.answer = 'yes'; // what the browser says to full screen
      Object.defineProperty(document.documentElement, 'requestFullscreen', { get: () => answer === 'missing' ? undefined : function (o) { asked.push([o.navigationUI, event?.type, event?.isTrusted, navigator.userActivation.isActive]); return answer === 'no' ? Promise.reject(new TypeError('not granted')) : ask.call(this, o); } });
      window.fetch = (u, o) => o?.method === 'POST' || o?.body ? (sent.push(o.body), Promise.resolve(new Response('{"answer":"Yes"}', { headers: { 'content-type': 'application/json' } }))) : fetched(u, o); // counted, and not sent to the server
    })()`);
    await js(`scrollTo({ top: document.querySelector('${FIELD}').getBoundingClientRect().top + scrollY - 150, behavior: 'instant' })`);
    await drawnTwice();
    const page = await now();
    assert.deepEqual([page.full, page.alone, page.header], [false, false, 'sticky'], tab);
    const back = async (text: string, asked: number, how: string) => { const { caret, ...is } = await now(); const { caret: _, ...was } = page; assert.deepEqual(is, { ...was, text, asked }, `${tab}: the page is as it was after ${how}`); };
    const write = async (text = TEXT) => { await cdp('Input.insertText', { text }); await drawnTwice(); };
    const during = async (want: object) => { const is = await now(); assert.deepEqual(is, { ...is, alone: true, usable: true, focus: true, viewport: `${page.viewport}, interactive-widget=overlays-content`, ...want }, `${tab}: while writing`); };

    // Allowed. The request comes from the tap itself, and only once.
    await tap(FIELD);
    await until(`full screen: ${tab}`, '!!document.fullscreenElement');
    assert.deepEqual(await js('asked'), [['hide', 'click', true, true]], tab);
    await phone(873, 393);
    await write();
    await js(`document.querySelector('${FIELD}').setSelectionRange(4, 4)`);
    await during({ full: true, asked: 1, text: TEXT, caret: 4, y: page.y });
    await above();
    // Whatever the browser reports, nothing moves.
    await js(`Object.defineProperty(visualViewport, 'height', { value: 0, configurable: true }); visualViewport.dispatchEvent(new Event('resize')); dispatchEvent(new Event('resize')); delete visualViewport.height`);
    await drawnTwice();
    await above();
    // Send sends, once, and everything is back. On the phone Chrome took 32 px off the right while the finger was on the button: it stays under the finger.
    const finger = await js(`(({ right, y, height }) => ({ x: right - 4, y: y + height / 2 }))(document.querySelector('${SEND}').getBoundingClientRect())`);
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 841, height: 393, deviceScaleFactor: 2, mobile: true });
    await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await until(`out of full screen: ${tab}`, '!document.fullscreenElement');
    await phone(841, 352);
    await until(`sent: ${tab}`, `sent.length === 1 && !document.querySelector('${FIELD}').value`);
    assert.equal(Object.values(JSON.parse(await js<string>('sent[0]')))[0], TEXT, tab);
    await back('', 1, 'Send');

    // Every other way out keeps what was typed: Close, a tap beside the form, and full screen that ends without the page having asked.
    let asked = 1;
    for (const [how, leave] of [['Close', () => tap(CLOSE)], ['a tap beside it', () => cdp('Input.synthesizeTapGesture', { x: 300, y: 250 })], ['the end of full screen', () => js('document.exitFullscreen()')]] as const) {
      await tap(FIELD);
      await until(`full screen again: ${tab}, ${how}`, '!!document.fullscreenElement');
      await js(`document.querySelector('${FIELD}').select()`);
      await write();
      await cdp('Input.synthesizeScrollGesture', { x: 300, y: 250, yDistance: -150, speed: 3000 }); // the page behind it moves
      await during({ full: true, asked: ++asked, text: TEXT });
      await leave();
      // The bars of Chrome slide back in, in steps, and Chrome moves the page with them: 42 px on the phone. Headless Chrome has no bars.
      await js(`new Promise((r) => (function look() { if (document.querySelector('.writing')) return requestAnimationFrame(look); setTimeout(() => { scrollBy({ top: 42, behavior: 'instant' }); visualViewport.dispatchEvent(new Event('resize')); r(); }, 100); })())`);
      await until(`left: ${tab}, ${how}`, `!document.fullscreenElement && !document.querySelector('.writing')`);
      await drawnTwice(150);
      await back(TEXT, asked, how);
    }

    // Refused, or not known to the browser: the form is at the top and lower, and the page says what to do when that is not enough.
    for (const answer of ['no', 'missing']) {
      await js(`answer = '${answer}'`);
      await tap(FIELD);
      if (answer === 'no') asked++;
      await during({ full: false, asked, text: TEXT });
      await above();
      assert.match(await js<string>(`document.querySelector('.beside').innerText`), /turn the phone upright/, tab);
      await cdp('Emulation.setPageScaleFactor', { pageScaleFactor: 352 / 115 }); // the wrong number of the phone
      await drawnTwice();
      await above();
      assert.equal(await js('Math.round(visualViewport.offsetTop)'), 0, tab);
      await cdp('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
      await tap(CLOSE);
      await back(TEXT, asked, `full screen: ${answer}`);
    }

    // Turned upright while writing: the ordinary page, and they can go on writing. Turned back there was no tap, so nothing asks for full screen, and the next tap does.
    await js(`answer = 'yes'`);
    await tap(FIELD);
    await until(`full screen before the turn: ${tab}`, '!!document.fullscreenElement');
    await phone(393, 740);
    await until(`upright: ${tab}`, `!document.fullscreenElement && !document.querySelector('.writing')`);
    const upright = await now();
    assert.deepEqual(upright, { ...upright, asked: ++asked, alone: false, usable: true, focus: true, text: TEXT, header: 'sticky', viewport: page.viewport }, tab);
    await tap(FIELD);
    assert.deepEqual(await js(`[asked.length, !!document.querySelector('.writing')]`), [asked, false], `${tab}: upright nothing is different`);
    await phone(841, 352);
    await during({ full: false, asked, text: TEXT });
    await above();
    await tap(FIELD);
    await until(`full screen after the turn: ${tab}`, '!!document.fullscreenElement');
    await tap(CLOSE);
    await until(`closed after the turn: ${tab}`, '!document.fullscreenElement');
    assert.equal((await now()).picks, page.picks, tab);

    // A low window on a computer has no such keyboard.
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 841, height: 352, deviceScaleFactor: 1, mobile: false });
    await drawnTwice();
    const { x, y } = await middle(FIELD);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await drawnTwice();
    assert.deepEqual(await js(`[document.activeElement.tagName, asked.length, !!document.querySelector('.writing')]`), ['INPUT', asked + 1, false], `${tab}: with a mouse`);
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await server.kill();
  }
  console.log('writing on a phone on its side: a tap asks for full screen, the form is alone above the notice of Chrome and the keyboard, Send sends once, and the page comes back as it was after every way out, also when full screen is refused or missing');

  await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: false });
  await cdp('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  console.log('the keyboard of a phone: upright, on its side and turned while writing, the field of Ask and Chat stays in view, Send can be tapped, closing it moves nothing, and no prediction button moves');

  // 4. Voice Ask with a simulated recogniser: no microphone, no speech service and no AI. Like a real one it starts only once,
  // and after abort() it can still send late words before it ends.
  const SPEECH = `window.sessions = []; window.most = 0; window.SpeechRecognition = undefined; window.webkitSpeechRecognition = class {
    constructor() { sessions.push(this); }
    start() { if (window.broken) throw new Error('broken'); this.on = true; most = Math.max(most, sessions.filter((s) => s.on).length); }
    abort() { if (this.aborted) return; this.aborted = true; setTimeout(() => { this.hear('late words'); this.fail('aborted'); this.end(); }, 50); }
    hear(transcript, isFinal = true) { this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal })] }); }
    fail(error) { this.onerror?.({ error }); }
    end() { this.on = false; this.onend?.(); }
  }`;
  const LATE = 150; // by now everything that comes after abort() has come
  const READY = 'Every figure is worked out from the stored balls of this match.';
  const tab = (name: string) => js(`[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === '${name}').click()`);
  const openAsk = async (source: string) => {
    const { identifier } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source });
    await open();
    await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await tab('Ask');
  };
  type AskTab = { button?: string; text: string; status: string; error: boolean; requests: number; answers: string[] };
  const shows = async (wanted: Partial<AskTab>) => {
    for (const end = Date.now() + 8_000; ; await sleep(30)) {
      const now = await js<AskTab>(`(() => { const q = (s) => document.querySelector(s), status = q('.ask [role=status]'); return {
        button: q('.voice button')?.textContent, text: q('.ask input').value, status: status.textContent, error: status.className === 'error',
        requests: performance.getEntriesByType('resource').filter((e) => e.name.endsWith('/ask')).length, answers: [...document.querySelectorAll('.ask ol li')].map((li) => li.textContent) }; })()`);
      const found = Object.fromEntries(Object.keys(wanted).map((k) => [k, now[k as keyof AskTab]]));
      if (isDeepStrictEqual(found, wanted)) return;
      if (Date.now() > end) assert.deepEqual(found, wanted);
    }
  };
  const speak = () => js(`document.querySelector('.voice button').click()`);
  const recogniser = (...does: string[]) => js(`{ const s = sessions.at(-1); ${does.map((d) => `s.${d};`).join(' ')} }`);
  const type = async (text: string) => { await js(`{ const i = document.querySelector('.ask input'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }`); await cdp('Input.insertText', { text }); };
  const pressAsk = () => js(`document.querySelector('.ask form button').click()`);

  server = await serverAt(70, NEVER);
  await size(320);
  await openAsk(SPEECH);
  await shows({ button: 'Speak', text: '', status: READY, requests: 0 });
  assert.ok(await js(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('.voice button').getBoundingClientRect().height >= 44 && document.querySelector('.voice button svg').getAttribute('aria-hidden') === 'true'`), 'the button fits on a small phone, and its drawn microphone is not read out');
  const speakButton = (await cdp('Accessibility.getFullAXTree')).nodes.find((n: any) => n.role?.value === 'button' && n.name?.value === 'Speak');
  assert.match(speakButton.description.value, /may send your voice to an outside speech service/);

  await speak();
  await shows({ button: 'Cancel', status: 'Listening. If your browser asks, allow the microphone.' });
  await picture('voice-listening');
  await recogniser(`hear(' who is the top scorer ')`, 'end()');
  await shows({ button: 'Speak', text: 'who is the top scorer', status: 'Check your question, then press Ask.', requests: 0, answers: [] }); // filled in, not sent
  assert.equal(await js(`document.activeElement.getAttribute('aria-label')`), 'Your question about this match');
  await type(' in the first innings');
  await shows({ text: 'who is the top scorer in the first innings', requests: 0 });
  await pressAsk();
  await until('the answer', `document.querySelectorAll('.ask ol li').length === 1`);
  assert.match(await js(`document.querySelector('.ask ol li').textContent`), /^who is the top scorer in the first inningsMost runs in Coastal Kings' innings: /);
  await shows({ text: '', status: READY, requests: 1 });
  await speak();
  await recogniser(`hear('${'a'.repeat(300)}')`, 'end()');
  await shows({ text: 'a'.repeat(200) }); // as much as can be typed
  await openAsk(SPEECH);

  const blocked = 'Your browser blocked the microphone or speech recognition. Allow it in the settings, or type your question.';
  const nothing = 'No words were heard. Try again, or type your question.';
  const failed = 'Speech did not work this time. Try again, or type your question.';
  for (const [does, status] of [[`fail('not-allowed')`, blocked], [`fail('service-not-allowed')`, blocked], [`fail('audio-capture')`, 'No microphone was found. Type your question instead.'], [`fail('no-speech')`, nothing], [`hear(' ')`, nothing], ['on', nothing], [`fail('network')`, failed]] as const) {
    await speak();
    await shows({ button: 'Cancel', error: false }); // the last message is gone
    await recogniser(does, 'end()');
    await shows({ button: 'Speak', text: '', status, error: true, requests: 0 });
  }
  await js('window.broken = true');
  await speak();
  await shows({ button: 'Speak', status: failed, error: true });
  await js('window.broken = false');

  await type('who is batting');
  await speak();
  await speak(); // it says "Cancel" now
  await sleep(LATE);
  await shows({ button: 'Speak', text: 'who is batting', status: READY, error: false });
  const made = await js<number>('sessions.length');
  await js(`for (let i = 0; i < 6; i++) document.querySelector('.voice button').click()`);
  await sleep(LATE);
  assert.equal(await js('sessions.length'), made + 1);
  await speak();
  await tab('Chat');
  await sleep(LATE);
  await tab('Ask');
  await shows({ button: 'Speak', text: '', status: READY });
  await type('what is the score');
  await speak();
  await pressAsk();
  await until('the answer', `document.querySelectorAll('.ask ol li').length === 1`);
  await sleep(LATE);
  await shows({ button: 'Speak', text: '', status: READY, requests: 1 });
  assert.deepEqual(await js(`[sessions.length, most, sessions.filter((s) => s.on).length]`), [made + 3, 1, 0]);

  // The steps of a real person, key by key: type "Who is", press Speak, say "the top scorer".
  const write = async (text: string) => { await js(`document.querySelector('.ask input').select()`); await cdp('Input.insertText', { text }); };
  await openAsk(SPEECH);
  await js(`document.querySelector('.ask input').focus()`);
  for (const key of 'Who is') for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, ...(type === 'keyDown' && { text: key }) });
  await speak();
  await recogniser(`hear('the top', false)`); // not final yet, so not used
  await sleep(LATE);
  await shows({ button: 'Cancel', text: 'Who is' });
  await recogniser(`hear('the top scorer')`);
  await shows({ button: 'Cancel', text: 'Who is the top scorer' });
  await recogniser(`hear('the top scorer')`, 'end()');
  await shows({ button: 'Speak', text: 'Who is the top scorer', status: 'Check your question, then press Ask.', requests: 0 });
  // The question is changed while the browser goes on, first before the final words and then after them.
  await write('Who is');
  await speak();
  await recogniser(`hear('the top', false)`);
  await write('Who was');
  await recogniser(`hear('the top scorer')`, 'end()');
  await shows({ button: 'Speak', text: 'Who was the top scorer', requests: 0 });
  await speak();
  await recogniser(`hear('in the first')`);
  await shows({ button: 'Cancel', text: 'Who was the top scorer in the first' });
  await write('Who was the top scorer in the second innings');
  await recogniser(`hear('in the first innings')`, 'end()');
  await shows({ button: 'Speak', text: 'Who was the top scorer in the second innings', status: 'Check your question, then press Ask.', requests: 0, answers: [] });

  // A session that is over changes nothing any more, however late the browser reports. First one whose start failed.
  const LISTENING = { button: 'Cancel', text: '', status: 'Listening. If your browser asks, allow the microphone.', error: false };
  const late = async (which: number) => { await js(`{ const s = sessions.at(${which}); s.hear('old words'); s.fail('not-allowed'); s.end(); }`); await sleep(LATE); };
  await openAsk(SPEECH);
  await js('window.broken = true');
  await speak();
  await js('window.broken = false');
  await late(-1);
  await shows({ button: 'Speak', text: '', status: failed, error: true });
  await speak();
  await late(-2);
  await shows(LISTENING);
  // Then a cancelled one: no new session before it has ended, and nothing happens when it says so twice.
  await js(`for (let i = 0; i < 2; i++) document.querySelector('.voice button').click()`);
  await shows({ button: 'Speak', status: READY });
  assert.equal(await js('sessions.length'), 2);
  await speak();
  await late(-2);
  await shows(LISTENING);
  // Then one that was stopped by opening another tab, for a person who comes back and presses Speak at once.
  await js(`(async () => {
    for (const name of ['Chat', 'Ask']) { [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === name).click(); await new Promise((r) => setTimeout(r)); }
    document.querySelector('.voice button').click();
  })()`);
  assert.deepEqual(await js('[sessions.length, sessions.at(-1).aborted]'), [3, true]);
  await sleep(LATE);
  await shows({ button: 'Speak', text: '', status: READY });
  await speak();
  await late(-2);
  await shows(LISTENING);

  // Speech is added to what was typed while listening or before, once, also when the browser reports the same words again.
  await type('  who is ');
  await recogniser(`hear('the top')`);
  await shows({ button: 'Cancel', text: 'who is the top' });
  await recogniser(`hear(' the top scorer ')`, 'end()');
  await shows({ button: 'Speak', text: 'who is the top scorer', status: 'Check your question, then press Ask.' });
  await type(' in the ');
  await speak();
  await recogniser(`hear('first innings')`, 'end()');
  await shows({ text: 'who is the top scorer in the first innings', requests: 0, answers: [] });
  await pressAsk();
  await until('the answer', `document.querySelector('.ask ol li')?.textContent.startsWith("who is the top scorer in the first inningsMost runs in Coastal Kings' innings: ")`);
  await shows({ text: '', requests: 1 });
  await type('a'.repeat(195));
  await speak();
  await recogniser(`hear('bcd efg')`, 'end()');
  await shows({ text: `${'a'.repeat(195)} bcd`, requests: 1 }); // 200 at most
  await speak();
  await recogniser(`fail('network')`, 'end()');
  await shows({ text: `${'a'.repeat(195)} bcd`, status: failed, error: true });
  assert.deepEqual(await js('[most, sessions.filter((s) => s.on).length]'), [1, 0]);

  // Typing works as before, also where the browser has no speech recognition.
  await openAsk('delete window.SpeechRecognition; delete window.webkitSpeechRecognition');
  await shows({ button: undefined, status: READY });
  assert.equal(await js(`document.querySelector('.voice')`), null);
  await type('who is the top scorer');
  await pressAsk();
  await until('the answer', `document.querySelector('.ask ol li')?.textContent.startsWith('who is the top scorerMost runs in ')`);
  await js(`document.querySelector('.examples button').click()`);
  await until('the answer to an example', `document.querySelector('.ask ol li').textContent.startsWith('What is the score?Coastal Kings are ')`);
  await server.kill();
  await type('who is batting');
  await pressAsk();
  await shows({ text: 'who is batting', status: 'No connection. Check your network and try again.', error: true });
  console.log('voice: speech is added to the question and never sends it. Refused, silent, failed, cancelled, repeated, late and missing recognition are handled, and typing works as before');

  // 5. Offline. Here that is a server that is gone, because the service worker must notice it too.
  const network: { socket?: string; ball?: number; path?: string; worker?: boolean }[] = [];
  ws.on('message', (m) => {
    const { method, params: p } = JSON.parse(String(m));
    if (method === 'Network.webSocketCreated') network.push({ socket: p.url });
    if (method === 'Network.webSocketFrameReceived') { const b = JSON.parse(p.response.payloadData); if (b.type === 'ball') network.push({ ball: b.seq }); }
    if (method === 'Network.responseReceived') network.push({ path: new URL(p.response.url).pathname, worker: p.response.fromServiceWorker });
  });
  await cdp('Network.enable');
  const KEY = 'krikbuzz-scorecard';
  const pageText = (s: string) => js<string>(`document.querySelector('${s}')?.textContent ?? ''`);
  const bowlUpTo = async (count: number, have: number) => { await saveBalls(played.slice(0, count), NEVER, have); };
  const onScreen = (n: number) => { const b = played[n - 1]!.ball; return until(`ball ${n}`, `document.querySelector('.status').textContent === 'Live' && document.querySelector('.board .score')?.textContent === '${b.score}/${b.wickets}' && document.querySelector('.board .figures span').textContent === '${b.ball === 6 ? `${b.over}.0` : `${b.over - 1}.${b.ball}`} overs'`); };
  /** The saved scorecard against the stored balls, up to ball `seq`, which must be the last one in it. */
  const checkSaved = async (seq: number) => {
    const { rows } = await db.query<Ball & { at: Date }>('SELECT loop, innings, over, ball, striker, non_striker AS "nonStriker", bowler, result, runs, score, wickets, bowled_at AS at FROM balls WHERE seq <= $1 AND loop = (SELECT loop FROM balls WHERE seq = $1) ORDER BY seq', [seq]);
    const last = rows.at(-1)!;
    await until(`ball ${seq} is saved`, `JSON.parse(localStorage.getItem('${KEY}'))?.at === ${last.at.getTime()}`);
    const s = await js<Saved>(`JSON.parse(localStorage.getItem('${KEY}'))`);
    assert.deepEqual([s.version, s.id, s.match, s.finished], [1, 'demo', last.loop, seq === played.length]);
    const plain = (card: ReturnType<typeof scorecard>) => {
      const wicket = (b: Ball | null) => b && [b.innings, b.over, b.ball, b.striker, b.bowler, b.result, b.score, b.wickets];
      return JSON.parse(JSON.stringify({ ...card, batting: card.batting.map((b) => ({ ...b, out: wicket(b.out) })), falls: card.falls.map(wicket) }));
    };
    for (const [i, shown] of s.innings.entries()) {
      const balls = rows.filter((b) => b.innings === i + 1), card = scorecard(balls);
      assert.deepEqual([plain(shown.card), shown.extras, shown.maidens, shown.started], [plain(card), extrasOf(balls), card.bowling.map((b) => maidens(balls, b.player)), balls.length > 0], `ball ${seq}`);
    }
    return s;
  };
  const checkOffline = async (s: Saved, online: string) => {
    await until('the saved scorecard', `!!document.querySelector('.saved')`);
    assert.equal(await pageText('.saved'), online.replace('Batting now', 'Not finished when saved'));
    assert.match(await pageText('.notice'), /^Saved scorecard, not live\. Last updated on .*\d.* Any balls bowled since then are missing\. Trying to reach the match\.$/);
    assert.equal(await js(`document.querySelector('.notice time').dateTime`), new Date(s.at).toISOString());
    assert.deepEqual(await js(`[document.querySelector('.status').textContent, document.querySelectorAll('[role=tab], .board, .predict').length, document.documentElement.scrollWidth <= innerWidth]`), ['Reconnecting', 0, true]);
    assert.equal(await js(`fetch('/api/matches').then(() => 'answered', () => 'failed')`), 'failed'); // nothing stands in for the server
  };
  const reload = async () => { await cdp('Page.reload'); await sleep(300); };
  const serverBack = async () => { server = await startServer({ BALL_MS: String(NEVER), PORT: String(offlinePort) }); };

  let n = played.findIndex((p, i) => i > breakAt + 12 && p.ball.ball === 2 && played[i - 1]!.ball.ball === 1) + 1; // in the middle of an over
  server = await serverAt(n, NEVER);
  const offlinePort = server.port;
  await size(375);
  const { identifier: counting } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.writes = 0; window.before = localStorage.getItem('${KEY}'); const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === '${KEY}') writes++; return set.call(this, k, v); }` });
  await open();
  await tab('Scorecard');
  await checkSaved(n);
  await js(`navigator.serviceWorker.ready.then((r) => new Promise((ok) => { const look = () => (r.active.state === 'activated' ? ok(true) : setTimeout(look, 20)); look(); }))`);
  assert.deepEqual((await cdp('Page.getInstallabilityErrors')).installabilityErrors, []);
  assert.deepEqual((await cdp('Page.getAppManifest')).errors, []);

  // Within an over nothing is written. Leaving the page, going offline and losing the connection each save what is on the screen.
  const loading = await js('writes'); // two when the first balls came in two parts
  await bowlUpTo(n + 1, n++);
  await onScreen(n);
  await sleep(200);
  assert.equal(await js('writes'), loading);
  await open();
  assert.equal(await js('before'), JSON.stringify(await checkSaved(n))); // saved by the page before this one
  await tab('Scorecard');
  await bowlUpTo(n + 1, n++);
  await onScreen(n);
  await sleep(200);
  assert.equal(await js('writes'), 0);
  await js(`dispatchEvent(new Event('offline'))`); // the browser can know it before the connection breaks
  assert.equal(await js('writes'), 1);
  await checkSaved(n);
  await bowlUpTo(n + 1, n++);
  await onScreen(n);
  await sleep(200);
  assert.equal(await js('writes'), 1);
  await server.kill();
  await until('the page notices', `document.querySelector('.status').textContent === 'Reconnecting'`);
  let snapshot = await checkSaved(n);
  assert.match(await pageText('.notice'), /^Connection lost\. This is the match as it was on .*\d.*\. Reconnecting, and any missed balls will be filled in\.$/);
  assert.equal(await js(`document.querySelector('.notice time').dateTime`), new Date(snapshot.at).toISOString());
  let online = await pageText('[role=tabpanel]');
  assert.match(online, /Batting now/);
  await reload();
  await checkOffline(snapshot, online);
  await picture('offline-saved');

  // Back online after 30 more balls: the page that was opened offline loads the whole match, ball by ball.
  await bowlUpTo(n + 30, n);
  n += 30;
  network.length = 0;
  await serverBack();
  await onScreen(n);
  const balls = () => network.slice(network.findLastIndex((x) => x.socket)).filter((x) => x.ball).map((x) => x.ball!);
  const from = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  assert.deepEqual(balls(), from(1, n));
  assert.equal(await js(`document.querySelector('.saved, .notice')`), null);
  await checkSaved(n);
  // The page stays open, and 20 balls are bowled without it: it asks for exactly those.
  await server.kill();
  await until('the page notices', `document.querySelector('.status').textContent === 'Reconnecting'`);
  await bowlUpTo(n + 20, n);
  network.length = 0;
  await serverBack();
  await onScreen(n + 20);
  assert.match(network.findLast((x) => x.socket)!.socket!, new RegExp(`since=${n}$`));
  assert.deepEqual(balls(), from(n + 1, n += 20));
  assert.equal(await js(`document.querySelectorAll('.feed li').length`), n); // every ball of the match, once
  await checkSaved(n);

  // The end of the match, and the first ball of the next one in its place.
  await tab('Scorecard');
  await bowlUpTo(played.length, n);
  await until('the end', `document.querySelector('.result')?.textContent.startsWith('Match over')`);
  snapshot = await checkSaved(played.length);
  online = await pageText('[role=tabpanel]');
  await server.kill();
  await reload();
  await checkOffline(snapshot, online);
  assert.match(await pageText('.saved'), /^Match over\. .*(win|tied)/);
  await serverBack();
  await until('the finished match', `!!document.querySelector('.board')`);
  await bowlNow();
  await until('the next match', `document.querySelector('.board .team').textContent === 'Coastal Kings'`);
  await checkSaved(played.length + 1);
  console.log('offline: the saved scorecard is right, says that it is not live and from when it is. Back online every missed ball came once, and the next match took its place');

  // While balls come: one write for each finished over, and no other.
  await server.kill();
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: counting });
  server = await startServer({ BALL_MS: '120', PORT: String(offlinePort) });
  const { identifier: noting } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `window.wrote = []; const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === '${KEY}') wrote.push(JSON.parse(v).at); return set.call(this, k, v); }` });
  await open();
  await bowlNow(); // and from then on every 120 ms
  await sleep(6_000);
  const wrote = await js<number[]>('wrote');
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: noting });
  const { rows: timed } = await db.query<{ at: Date; ball: number; result: string }>('SELECT bowled_at AS at, ball, result FROM balls WHERE loop > 1 ORDER BY seq');
  const overEnds = timed.filter((b, i) => b.ball === 6 && timed[i - 1]?.ball === 5).map((b) => b.at.getTime()).filter((at) => at > wrote[0]! && at <= wrote.at(-1)!);
  // At this speed the first ball of the next over is sometimes drawn together with the last one.
  assert.ok(overEnds.length >= 4 && wrote.length === overEnds.length + 1 && overEnds.every((at, i) => wrote[i + 1]! - at >= 0 && wrote[i + 1]! - at < 200), `written ${wrote}, overs ended ${overEnds}`);
  await server.kill();
  await until('the page notices', `document.querySelector('.status').textContent === 'Reconnecting'`);

  // No room or no permission to save: the match goes on. Nothing saved, or damaged: the page says what to do.
  await serverBack();
  const { identifier: full } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }` });
  const keptText = await js<string>(`localStorage.getItem('${KEY}')`);
  await open();
  await bowlNow();
  await sleep(500);
  assert.deepEqual(await js(`[document.querySelector('.status').textContent, localStorage.getItem('${KEY}')]`), ['Live', keptText]);
  await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: full });
  await server.kill();
  await reload(); // a page without balls, so it saves nothing
  for (const text of [null, keptText.slice(0, -9), keptText.replace('"version":1', '"version":2'), keptText.replace('"id":"demo"', '"id":"other"')]) {
    await js(text === null ? 'localStorage.clear()' : `localStorage.setItem('${KEY}', ${JSON.stringify(text)})`);
    await cdp('Page.navigate', { url: `http://localhost:${offlinePort}/` });
    await until('the empty state', `document.querySelector('.notice')?.textContent.startsWith('The match cannot be reached right now. Trying again. No scorecard is saved on this device yet: open the match once while you are online')`);
    assert.equal(await js(`document.querySelector('.saved')`), null);
  }
  await picture('offline-empty');
  // A network that takes the request and never answers: the page opens from its saved files after 5 seconds.
  const silent = createTcpServer().listen(offlinePort);
  await cdp('Page.navigate', { url: 'about:blank' });
  const asked = Date.now();
  await cdp('Page.navigate', { url: `http://localhost:${offlinePort}/` });
  await until('the page without an answer', `!!document.querySelector('.status')`);
  const waited = Date.now() - asked;
  assert.ok(waited > 4_500 && waited < 7_000, `${waited} ms`);

  const files = readdirSync('web/dist', { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name !== 'sw.js').map((f) => (f.name === 'index.html' ? '/' : join(f.parentPath, f.name).slice('web/dist'.length))).sort();
  const inCaches = `(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async (name) => [name, (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname).sort()]))))()`;
  assert.deepEqual(Object.values(await js<Record<string, string[]>>(inCaches)), [files]);
  const answered = (start: string) => network.filter((x) => x.path?.startsWith(start));
  assert.ok(answered('/api/').length > 10 && answered('/api/').every((x) => !x.worker) && answered('/assets/').some((x) => x.worker));
  silent.close();
  console.log(`offline: one write an over, full or damaged storage breaks nothing, and only the ${files.length} files of the app are kept, never an answer of the API`);

  // 6. Two real builds, each with one more part that loads later, and an update that fails before one that works.
  await cdp('Page.navigate', { url: 'about:blank' });
  const builds = ['Old', 'New'].map((name) => join(profile, name));
  for (const outDir of builds) {
    const name = outDir.slice(-3);
    await build({ logLevel: 'error', build: { outDir }, plugins: [{
      name: 'version',
      transformIndexHtml: (html) => html.replace('Krikbuzz Live</title>', `${name}</title>`),
      resolveId: (id) => (id === 'virtual:later' ? id : null),
      load: (id) => (id === 'virtual:later' ? `export default '${name}'` : null),
      transform: (code, file) => (file.endsWith('main.tsx') ? `${code}\nwindow.later = () => import('virtual:later').then((m) => m.default);` : null),
    }] });
  }
  let release = builds[0]!, broken = '', refused = 0;
  const site = express();
  site.use((req, res, next) => { if (req.path === broken) { refused++; res.sendStatus(500); } else next(); });
  site.get('/api/matches', (_req, res) => { res.json({ matches: [{ firstSeq: 1, lastSeq: 0 }] }); });
  site.use((req, res, next) => express.static(release)(req, res, next));
  let up = site.listen(0);
  const sitePort = (up.address() as AddressInfo).port;
  const down = async () => { up.closeAllConnections(); await new Promise((r) => up.close(r)); };
  const back = async () => { up = site.listen(sitePort); await new Promise((r) => up.once('listening', r)); };
  const goTo = async (version: string) => { await cdp('Page.navigate', { url: `http://localhost:${sitePort}/` }); await until(version, `document.title === '${version}' && !!window.later`); };
  const worker = (what: string) => `navigator.serviceWorker.getRegistration().then((r) => ${what})`;
  const oldFiles = async () => { const all = await js<Record<string, string[]>>(inCaches); return { names: Object.keys(all), first: all[firstCache] }; };

  await goTo('Old');
  await until('the first version is ready', worker(`r?.active?.state === 'activated'`));
  const [firstCache] = await js<[string]>('caches.keys()');
  const complete = (await oldFiles()).first!;
  assert.equal(complete.filter((f) => f.endsWith('.js')).length, 2);
  await js(`caches.open('someone-else').then((c) => c.put('/theirs', new Response('x')))`);
  await js(`localStorage.setItem('${KEY}', ${JSON.stringify(keptText)})`);
  release = builds[1]!;
  for (broken of ['/icon-512.png', '/sw.js']) {
    await goTo('New'); // online everybody has the new page at once
    refused = 0;
    await js(worker(`r.update().catch(() => {})`));
    await until('the update has failed', worker('!r.installing && !r.waiting'));
    assert.ok(refused > 0);
    assert.deepEqual((await oldFiles()).first, complete);
    await down();
    await goTo('Old'); // and offline the whole old version
    assert.equal(await js('later()'), 'Old');
    await until('the saved scorecard', `!!document.querySelector('.saved table')`);
    await back();
  }
  // Now it works. The old version stays complete while a page may still use it, and goes when none does.
  broken = '';
  await goTo('New');
  await js(worker(`r.update().catch(() => {})`));
  await until('the new version is complete', worker('!!r.waiting'));
  assert.deepEqual((await oldFiles()).first, complete);
  await cdp('Page.navigate', { url: 'about:blank' });
  await sleep(500);
  await goTo('New');
  await until('only the new version is left', `caches.keys().then((names) => names.length === 2 && !names.includes('${firstCache}') && names.includes('someone-else'))`);
  await down();
  await goTo('New');
  assert.equal(await js('later()'), 'New');
  await until('the saved scorecard', `!!document.querySelector('.saved table')`);
  console.log('updates: a failed one leaves the old version complete and working offline, and a good one replaces it without touching the caches of others');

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
