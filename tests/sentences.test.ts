import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bowl, newMatch, pickResult, TEAMS, type Ball } from '../shared/cricket.ts';
import { highlights, type Facts, type Highlight } from '../shared/highlights.ts';
import { inWords, sentenceProblem, SENTENCES, WRITER } from '../shared/sentences.ts';

// The words of the innings summary. tests/highlights.test.ts proves the facts behind them with a second calculation.

function* innings(name: string, count: number): Generator<Ball[]> {
  let state = newMatch(1), balls: Ball[] = [];
  for (let n = 0; count > 0; n++) {
    const { ball, next, inningsOver } = bowl(state, pickResult(createHash('sha256').update(`${name} ${n}`).digest().readUInt32BE(0) / 2 ** 32));
    balls.push(ball);
    state = next;
    if (!inningsOver) continue;
    yield balls;
    balls = [];
    count--;
  }
}
const players = TEAMS.flatMap((t) => [...t.players]);
/** The plain text, made again from the separate facts: so each fact is in its own place, and no two are exchanged. */
const again: Record<string, (f: Facts) => string> = {
  'Top score': (f) => `${f.batter} ${f.runs!.replace(/ runs?$/, '')} off ${f.balls}`,
  'Best bowling': (f) => `${f.bowler} ${f.figures} in ${f.overs}`,
  'Most wickets in an over': (f) => `${f.wickets!.replace(/ wickets$/, '')} in ${f.over} (${f.bowler} bowling)`,
  'Maiden overs': (f) => `${f.bowler} ${f.maidens!.replace(/ maidens?$/, '')}`,
  'Biggest partnership': (f) => `${f.batters}, ${f.runs} off ${f.balls}`,
  'Most runs in an over': (f) => `${f.runs!.replace(/ runs?$/, '')} in ${f.over} (${f.bowler} bowling)`,
};
/** Every number and every full name in a text, in order of size, so that two texts can be compared whatever their wording. */
const factsIn = (text: string) => [...(text.match(/\d+/g) ?? []), ...players.flatMap((p) => Array<string>(text.split(p).length - 1).fill(p))].sort();

test('every sentence in the app passes the checks, and none is there twice', () => {
  const all = Object.entries(SENTENCES).flatMap(([title, list]) => list.map((s) => [title, s] as const));
  assert.ok(all.length > 0);
  for (const [title, s] of all) assert.equal(sentenceProblem(title, s), null, s);
  assert.equal(new Set(all.map(([, s]) => s)).size, all.length);
  if (WRITER !== null) assert.match(WRITER, /^[\w.-]+\/[\w.-]+$/); // the name of a model
});

test('a sentence that could say something false is refused, each for its own reason', () => {
  const bad: [title: string, sentence: string, why: string][] = [
    ['Top score', '{batter} top-scored with {runs}.', 'facts missing, repeated or not known'],
    ['Top score', '{batter} top-scored with {runs} and {runs} off {balls}.', 'facts missing, repeated or not known'],
    ['Top score', '{batter} top-scored with {runs} off {balls} for {team}.', 'facts missing, repeated or not known'],
    ['Top score', '{bowler} top-scored with {runs} off {balls}.', 'facts missing, repeated or not known'],
    ['Top score', 'Somebody made the highest score.', 'facts missing, repeated or not known'],
    ['Top score', '{batter} top-scored with {runs} off {balls} and 4 sixes.', 'not one clean sentence'],
    ['Top score', '{batter} passed fifty to top-score, {runs} off {balls}.', 'a word that is not allowed: passed'],
    ['Top score', '{batter} top-scored with fifty, {runs} off {balls}.', 'a word that is not allowed: fifty'],
    ['Top score', '{batter} top-scored with {runs} off {balls}', 'not one clean sentence'],
    ['Top score', '{batter} top-scored. It was {runs} off {balls}.', 'not one clean sentence'],
    ['Top score', '{batter} top-scored with <b>{runs}</b> off {balls}.', 'not one clean sentence'],
    ['Top score', 'Top score: {batter}, {runs} off {balls}.', 'not one clean sentence'], // a heading
    ['Top score', 'With a {runs} score off {balls}, {batter} made the highest.', 'does not fit the facts'],
    ['Top score', '{batter} top-scored with {runs} runs off {balls}.', 'does not fit the facts'],
    ['Most wickets in an over', '{wickets} fell in over {over}, the most of all, with {bowler} bowling.', 'does not fit the facts'],
    ['Top score', '{batter} top-scored with {runs} off {balls} against Pillai.', 'not one clean sentence'],
    ['Top score', 'For the hawks, {batter} top-scored with {runs} off {balls}.', 'a word that is not allowed: hawks'],
    ['Top score', '{batter} top-scored with his {runs} off {balls}.', 'a word that is not allowed: his'],
    ['Top score', '{batter} top-scored with a brilliant {runs} off {balls}.', 'a word that is not allowed: brilliant'],
    ['Biggest partnership', '{batters} put on {runs} off {balls}, the biggest stand of the chase.', 'a word that is not allowed: chase'],
    ['Top score', '{batter} top-scored with an unbeaten {runs} off {balls}.', 'a word that is not allowed: unbeaten'],
    ['Most wickets in an over', '{bowler} took {wickets} in {over}, the most in any over.', 'a word that is not allowed: took'], // one can be a run out
    ['Most wickets in an over', '{over} brought {wickets} for {bowler}, the most of any over.', 'not what the facts mean'],
    ['Most wickets in an over', '{bowler} bowled {wickets} in {over}, the most in any over.', 'not what the facts mean'],
    ['Most runs in an over', '{over} brought {runs} off {bowler}, the most in any over.', 'not what the facts mean'],
    ['Biggest partnership', '{batters} scored {runs} off {balls}, the biggest stand.', 'a word that is not allowed: scored'], // extras count too
    ['Most runs in an over', '{bowler} conceded {runs} in {over}, the most in any over.', 'a word that is not allowed: conceded'], // byes count too
    ['Top score', '{batter} made {runs} off {balls}.', 'does not say what it is'],
    ['Best bowling', '{bowler} finished with {figures} in {overs}.', 'does not say what it is'],
    ['Biggest partnership', '{batters} put on {runs} off {balls} together, and this was the biggest stand of all.', 'too long'],
    ['Dot balls', '{batter} top-scored with {runs} off {balls}.', 'no such highlight'],
    ['Top score', '{batter} top-scored with {balls} off {runs}.', 'facts in the wrong place'],
    ['Best bowling', '{bowler} had the best figures, {overs} in {figures}.', 'facts in the wrong place'],
    ['Most runs in an over', 'The most came in {runs}, {over} with {bowler} bowling.', 'facts in the wrong place'],
    ['Top score', '{batter} made the highest score of the match, {runs} off {balls}.', 'a word that is not allowed: match'], // it is the highest of the innings
    ['Top score', '{batter} top-scored with just {runs} off {balls}.', 'a word that is not allowed: just'],
    ['Top score', '{batter} opened and top-scored, {runs} off {balls}.', 'a word that is not allowed: opened'],
    ['Maiden overs', '{bowler} bowled {maidens} in a row.', 'a word that is not allowed: row'],
    ['Biggest partnership', '{batters} added {runs} off {balls} for the third wicket, the biggest stand.', 'a word that is not allowed: third'],
    ['Best bowling', '{bowler} was the leading wicket-taker, {figures} in {overs}.', 'a word that is not allowed: wicket-taker'], // another can have as many
    ['Most wickets in an over', '{bowler} with {wickets} in {over}, the most in any over.', 'not what the facts mean'],
    ['Most wickets in an over', '{wickets} in {over} was the most by any bowler, {bowler} bowling.', 'a word that is not allowed: bowler'],
    ['Maiden overs', '{bowler} bowled {maidens} without a run.', 'a word that is not allowed: without'], // a bye is a run, and not the bowler's
  ];
  for (const [title, s, why] of bad) assert.equal(sentenceProblem(title, s), why, s);
});

test('these are the approved sentences and no others, with the longest names in every kind of highlight', () => {
  const batter = 'Kabir Stone', batters = 'Kabir Stone and Neel Harper', bowler = 'Noah Pillai';
  assert.equal(Math.max(...players.map((p) => p.length)), batter.length);
  const approved: [title: string, facts: Facts, said: string[]][] = [
    ['Top score', { batter, runs: '199 runs', balls: '120 balls' }, [
      'Top scorer Kabir Stone made 199 runs from 120 balls.',
      'Kabir Stone led the batting with 199 runs from 120 balls.',
      'Kabir Stone topped the scores with 199 runs from 120 balls.',
      'Kabir Stone contributed 199 runs from 120 balls, the most of any batter.',
      'With 199 runs off 120 balls, Kabir Stone recorded the top score.',
      'Kabir Stone recorded 199 runs from 120 balls, the highest tally.']],
    ['Best bowling', { bowler, figures: '10/38', overs: '3.5 overs' }, ['With 10/38 in 3.5 overs, Noah Pillai led the bowling.']],
    ['Most wickets in an over', { wickets: '2 wickets', over: 'over 20', bowler }, ['2 wickets fell in over 20, the most in any over, with Noah Pillai bowling.']], // and never that the bowler took them: one can be a run out
    ['Maiden overs', { bowler, maidens: '1 maiden' }, ['Noah Pillai bowled 1 maiden.', 'Noah Pillai sent down 1 maiden.', 'Noah Pillai bowled 1 maiden in the innings.']],
    ['Biggest partnership', { batters, runs: '199 runs', balls: '120 balls' }, ['Kabir Stone and Neel Harper put on 199 runs off 120 balls, the top partnership.']], // and never that the two scored them: extras count too
    ['Most runs in an over', { runs: '18 runs', over: 'over 20', bowler }, ['The most runs in an over came in over 20: 18 runs, bowled by Noah Pillai.']], // and never that the bowler conceded them: byes count too
  ];
  assert.deepEqual(approved.map(([title]) => title), Object.keys(SENTENCES));
  for (const [title, facts, said] of approved) {
    const all = Array.from({ length: 24 }, (_, n) => inWords([{ title, text: 'plain', facts }], Math.floor(n / 2), n % 2 ? 2 : 1));
    assert.deepEqual(new Set(all.flatMap((a) => a.highlights)), new Set(said));
    assert.equal(SENTENCES[title]!.length, said.length);
    assert.ok(all.every((a) => a.ai) && said.every((s) => s.length <= 80), title);
  }
  assert.equal(WRITER, 'openai/gpt-oss-120b');
});

test('in 4,000 innings: three sentences each, with exactly the numbers and names of the facts, and the right unit after a 1', () => {
  let written = 0, plain = 0;
  const seen = new Set<string>(), labels = new Set<boolean>();
  for (const balls of innings('sentences', 4_000)) {
    const list = highlights(balls), { loop, innings: which } = balls[0]!;
    const { highlights: said, ai } = inWords(list, loop, which);
    assert.equal(said.length, 3);
    for (const [i, h] of list.entries()) {
      const s = said[i]!, where = `${h.title}: ${h.text} | ${s}`;
      assert.deepEqual(factsIn(s), factsIn(h.text), where);
      assert.match(s, /^[A-Z0-9][^{}]*\.$/, where);
      assert.doesNotMatch(s, /\b1 (runs|balls|wickets|maidens)\b|\b(?!1 )\d+ (run|ball|wicket|maiden)\b/, where);
      if (h.facts) assert.equal(again[h.title]!(h.facts), h.text);
      for (const fact of Object.values(h.facts ?? {})) assert.ok(s.toLowerCase().includes(fact.toLowerCase()), where);
      seen.add(h.title);
      // Several equal ones cannot be put into a sentence about one, so our plain text names them all.
      assert.equal(s === `${h.title}: ${h.text}.`, h.facts === null, where);
      if (h.facts) written++; else plain++;
    }
    assert.equal(ai, WRITER !== null && list.every((h) => h.facts !== null));
    labels.add(ai);
  }
  assert.ok(written > 10_000 && plain > 100, `${written} ${plain}`);
  assert.deepEqual([...seen].sort(), Object.keys(SENTENCES).sort()); // every kind was among them
  assert.equal(labels.size, 2);
});

test('it says "AI" only when the AI wrote all three', () => {
  const fact = (title: string, facts: Highlight['facts']): Highlight => ({ title, text: 'plain', facts });
  const list = [fact('A', { x: '1 ball' }), fact('B', { x: '2 balls' }), fact('C', { x: '3 balls' })];
  const sentences = { A: ['{x}, a.'], B: ['{x}, b.'], C: ['{x}, c.'] };
  assert.deepEqual(inWords(list, 1, 1, sentences, 'maker/model'), { highlights: ['1 ball, a.', '2 balls, b.', '3 balls, c.'], ai: true });
  assert.equal(inWords(list, 1, 1, sentences, null).ai, false); // our own sentences
  assert.deepEqual(inWords([...list.slice(0, 2), fact('C', null)], 1, 1, sentences, 'maker/model'), { highlights: ['1 ball, a.', '2 balls, b.', 'C: plain.'], ai: false }); // several equal ones
  for (const c of [undefined, []]) assert.deepEqual(inWords(list, 1, 1, { ...sentences, C: c } as never, 'maker/model'), { highlights: ['1 ball, a.', '2 balls, b.', 'C: plain.'], ai: false }); // none was approved
});

test('everybody gets the same words for an innings, and the next innings gets others until all were used', () => {
  const list: Highlight[] = [{ title: 'A', text: 'plain', facts: { x: 'it' } }];
  for (const size of [1, 2, 3, 5, 6]) {
    const sentences = { A: Array.from({ length: size }, (_, i) => `{x} ${i}.`) };
    const say = (n: number) => inWords(list, Math.floor(n / 2), n % 2 ? 2 : 1, sentences).highlights[0];
    for (let n = 2; n < 40; n++) {
      assert.equal(say(n), say(n));
      assert.equal(new Set(Array.from({ length: size }, (_, i) => say(n + i))).size, size, `${size} sentences`);
    }
  }
});
