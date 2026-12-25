import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { batterName, bowl, bowlerName, newMatch, pickResult, type LiveBall } from '../shared/cricket.ts';
import { load, loadFinal, save, saveFinal, type Final } from '../web/src/saved.ts';
import { figures, summaries } from '../web/src/view.ts';

// The scorecard kept for offline use. tests/browser.ts goes offline with a real browser.

const KEY = 'krikbuzz-scorecard';
let kept = new Map<string, string>(), writes = 0, broken = '';
const refuse = (what: string) => { if (broken.includes(what)) throw new DOMException('full or blocked', 'QuotaExceededError'); };
for (const storage of ['localStorage', 'sessionStorage']) Object.defineProperty(globalThis, storage, { value: {
  getItem: (k: string) => { refuse('read'); return kept.get(k) ?? null; },
  setItem: (k: string, v: string) => { refuse('write'); writes++; kept.set(k, v); },
  removeItem: (k: string) => { refuse('write'); kept.delete(k); },
} });
beforeEach(() => { kept = new Map(); writes = 0; broken = ''; });

let vite: ViteDevServer;
let page: typeof import('../web/src/Scorecard.tsx');
before(async () => {
  vite = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error' });
  page = (await vite.ssrLoadModule('/src/Scorecard.tsx')) as never;
});
after(() => vite.close());
const draw = (s: Pick<ReturnType<typeof figures>, 'result' | 'innings'>, saved = false) => renderToStaticMarkup(createElement(page.Figures, { ...s, saved }));

/** Whole matches as the page gets them, one ball every 2.4 seconds. */
function matches(name: string, count: number) {
  const all: LiveBall[][] = [];
  for (let state = newMatch(1), n = 0; state.loop <= count;) {
    const { ball: b, next } = bowl(state, pickResult(createHash('sha256').update(`${name} ${n++}`).digest().readUInt32BE(0) / 2 ** 32));
    (all[b.loop - 1] ??= []).push({ type: 'ball', seq: n, match: b.loop, innings: b.innings, over: b.over, ball: b.ball, result: b.result, runs: b.runs, score: b.score, wickets: b.wickets,
      batter: batterName(b.innings, b.striker), bowler: bowlerName(b.innings, b.bowler), text: 'x', ai: false, at: 1_798_000_000_000 + n * 2_400 });
    state = next;
  }
  return all;
}

test('after every ball of 5 matches it holds the match, the time and exactly the scorecard on the page', () => {
  for (const match of matches('every ball', 5)) {
    for (let n = 1; n <= match.length; n++) {
      const balls = match.slice(0, n), last = balls.at(-1)!;
      save(balls);
      const s = load()!;
      assert.deepEqual(s, { version: 1, id: 'demo', match: last.match, at: last.at, ...figures(balls) });
      assert.equal(s.finished, n === match.length);
      assert.equal(draw(s), renderToStaticMarkup(createElement(page.Scorecard, { balls })));
      assert.doesNotMatch(draw(s, true), /Batting now/); // nobody is batting now in a scorecard from the past
    }
  }
});

test('it stays small, and holds no ball by ball history', () => {
  const sizes = matches('size', 300).map((balls) => { save(balls); return kept.get(KEY)!.length; }).sort((a, b) => a - b);
  assert.ok(sizes.at(-1)! < 10_000, `the largest has ${sizes.at(-1)} characters`);
  const { innings } = load()!;
  assert.ok(innings.every((i) => !('balls' in i) && i.card.falls.length <= 10));
});

test('only newer balls replace it: nothing is written twice, an older tab changes nothing, and a new match takes its place', () => {
  const [first, second] = matches('newer', 2) as [LiveBall[], LiveBall[]];
  save([]);
  assert.equal(writes, 0);
  save(first.slice(0, 50));
  save(first.slice(0, 50));
  save(first.slice(0, 30));
  assert.deepEqual([writes, load()!.at], [1, first[49]!.at]);
  save(second.slice(0, 1));
  save(first);
  assert.deepEqual([writes, load()!.match, load()!.finished], [2, 2, false]);
});

test('storage that is full or blocked breaks nothing, and the scorecard from before stays', () => {
  const [balls] = matches('full', 1) as [LiveBall[]];
  save(balls.slice(0, 50));
  broken = 'write';
  save(balls);
  assert.equal(load()!.at, balls[49]!.at);
  broken = 'read write';
  save(balls);
  assert.equal(load(), null);
});

test('from another version, for another match or damaged anywhere: it is not shown, or can still be drawn, and the next one replaces it', () => {
  const [balls] = matches('damaged', 1) as [LiveBall[]];
  const part = balls.slice(0, 200);
  save(part);
  const good = kept.get(KEY)!;
  for (const text of ['', 'null', '7', '[]', '{}', '"x"', good.slice(0, -1), `${good}}`]) { kept.set(KEY, text); assert.equal(load(), null, text.slice(0, 20)); }
  for (const change of [{ version: 0 }, { version: 2 }, { version: '1' }, { id: 'other' }, { match: null }, { match: 1.5 }, { at: 0 }, { at: 'now' }, { finished: 'no' }, { finished: true }, { result: 'Coastal Kings win' }, { innings: [] }, { innings: null }]) {
    kept.set(KEY, JSON.stringify({ ...JSON.parse(good), ...change }));
    assert.equal(load(), null, JSON.stringify(change));
  }
  let refused = 0, drawn = 0;
  const damage = (path: string[]) => {
    for (const bad of [undefined, null, 'x', -1, {}, []]) {
      const s = JSON.parse(good), end = path.slice(0, -1).reduce((o, k) => o[k], s);
      end[path.at(-1)!] = bad;
      kept.set(KEY, JSON.stringify(s));
      const loaded = load();
      if (loaded) { draw(loaded, true); drawn++; } else refused++;
    }
  };
  const walk = (o: object, path: string[]) => { for (const [k, v] of Object.entries(o)) { damage([...path, k]); if (v && typeof v === 'object') walk(v, [...path, k]); } };
  walk(JSON.parse(good), []);
  assert.ok(refused > 2_000 && drawn > 0, `${refused} refused, ${drawn} drawn`);
  kept.set(KEY, good.replace('"version":1', '"version":2'));
  save(part.slice(0, 100)); // older, but the other one cannot be used
  assert.equal(load()!.at, part[99]!.at);
});

test('the end of a match is kept as it is, and anything else in its place is removed and never used', () => {
  const FINAL = 'krikbuzz-final';
  const good: Final = { ...summaries(matches('final', 1)[0]!)[1]!, until: 1_798_000_009_000 };
  assert.equal(loadFinal(), null);
  for (const f of [good, { ...good, until: 0 }]) { // also one that is over: it must not come back
    saveFinal(f);
    assert.deepEqual(loadFinal(), f);
  }
  const [h] = good.highlights, three = (x: unknown) => ({ ...good, highlights: [h, h, x] });
  const without = (name: string) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== name));
  const wrong: unknown[] = [null, 5, 'text', true, [], {}, [good], { until: Date.now() + 60_000, at: 1 }, ...Object.keys(good).map(without),
    { ...good, innings: 1, result: null }, { ...good, innings: 3 }, { ...good, score: '140' }, { ...good, wickets: null }, { ...good, legal: {} }, { ...good, at: '1' }, { ...good, until: '9' }, { ...good, result: null }, { ...good, result: {} },
    { ...good, highlights: null }, { ...good, highlights: 'abc' }, { ...good, highlights: { 0: h } }, { ...good, highlights: [] }, { ...good, highlights: [h, h] }, { ...good, highlights: [h, h, h, h] }, { ...good, ai: 'yes' }, { ...good, ai: null },
    three(null), three(5), three({}), three({ title: 'Top score', text: 'Arjun Vale 7 off 4 balls' })]; // the last one is how it was before there were sentences
  for (const text of [...wrong.map((w) => JSON.stringify(w)), '', '{oops', JSON.stringify(good).slice(0, -20), 'undefined']) {
    kept.set(FINAL, text);
    assert.equal(loadFinal(), null, text);
    assert.equal(kept.has(FINAL), false, text);
  }
  // Blocked storage: nothing is kept, and nothing fails.
  kept.set(FINAL, '{oops');
  for (broken of ['read', 'write', 'read write']) assert.equal(loadFinal(), null);
  assert.doesNotThrow(() => saveFinal(good));
});
