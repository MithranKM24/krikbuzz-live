import { emptyDatabase } from './setup.ts';
import { playMatches } from './seeded.ts';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { bowl, newMatch, TEAMS, type Ball, type Result, type State } from '../shared/cricket.ts';
import { highlights } from '../shared/highlights.ts';
import { applySchema, db, feedDb } from '../server/src/db.ts';
import { ensureDemoMatch } from '../server/src/modules/feed/bowl.ts';

after(() => Promise.all([db.end(), feedDb.end()]));

const times = (n: number, ...results: Result[]) => Array<Result[]>(n).fill(results).flat();
/** The real rules bowl exactly one whole innings: not a ball less, and none after its end. */
function innings(results: Result[], from: State = newMatch(1)) {
  let state = from;
  const balls = results.map((r, i) => {
    const { ball, next, inningsOver } = bowl(state, r);
    assert.equal(inningsOver, i === results.length - 1, `the innings ${inningsOver ? 'ended early' : 'did not end'} at ball ${i + 1}`);
    state = next;
    return ball;
  });
  return { balls, next: state };
}
const read = (balls: Ball[]) => highlights(balls).map((h) => `${h.title}: ${h.text}`);
const chase = (target: number): State => ({ ...newMatch(1), innings: 2, target });

test('all out, by hand', () => {
  // Over 1, Sharda: Vale 4 and 1, Pike 6 and out, Marlow out, Stone 0.  Over 2, Pillai: Vale 2, then out, and the rest follow.
  const { balls } = innings(['4', '1', '6', 'bowled', 'caught', '0', '2', ...times(5, 'lbw'), ...times(3, 'stumped')]);
  assert.deepEqual([balls.at(-1)!.score, balls.at(-1)!.wickets], [13, 10]);
  assert.deepEqual(read(balls), [
    'Top score: Arjun Vale 7 off 4 balls',
    'Best bowling: Noah Pillai 5/2 in 1 over',
    'Most wickets in an over: 5 in over 2 (Noah Pillai bowling)',
  ]);
});

test('20 overs, by hand: the last ball counts, and a maiden comes before a partnership', () => {
  // A single on the last ball of an over keeps the same batter on strike. So Vale has overs 1 (5 runs) and 2 (a maiden),
  // and Pike all the others: 17 times 5 runs, and 6 from the last ball of the innings.
  const over: Result[] = ['0', '0', '0', '0', '4', '1'];
  const { balls } = innings([...over, ...times(6, '0'), ...times(17, ...over), '0', '0', '0', '0', '0', '6']);
  assert.deepEqual(read(balls), [
    'Top score: Rohan Pike 91 off 108 balls',
    'Maiden overs: Noah Pillai 1',
    'Biggest partnership: Arjun Vale and Rohan Pike, 96 runs off 120 balls',
  ]);
});

test('a target passed by any ball that scores: that ball is in the figures, and extras are never the batter\'s', () => {
  // Highland Hawks need 9: Anand hits 4 and 4, then one more run comes in each possible way.
  const last: [Result, string][] = [
    ['1', 'Top score: Leo Anand 9 off 3 balls'],
    ['wide', 'Top score: Leo Anand 8 off 2 balls'],
    ['noball', 'Top score: Leo Anand 8 off 3 balls'],
    ['bye', 'Top score: Leo Anand 8 off 3 balls'],
    ['legbye', 'Top score: Leo Anand 8 off 3 balls'],
  ];
  for (const [r, top] of last) {
    assert.deepEqual(read(innings(['4', '4', r], chase(9)).balls), [
      top,
      `Biggest partnership: Leo Anand and Max Tiwari, 9 runs off ${r === 'wide' ? 2 : 3} balls`,
      'Most runs in an over: 9 in over 1 (Vik Rowan bowling)',
    ], r);
  }
});

test('who pays for an extra: wides and no-balls the bowler, byes and leg byes nobody', () => {
  const figures = (r: Result) => read(innings(['bowled', r, '6'], chase(7)).balls)[1];
  assert.equal(figures('wide'), 'Best bowling: Vik Rowan 1/7 in 0.2 overs');
  assert.equal(figures('noball'), 'Best bowling: Vik Rowan 1/7 in 0.2 overs');
  assert.equal(figures('bye'), 'Best bowling: Vik Rowan 1/6 in 0.3 overs');
  assert.equal(figures('legbye'), 'Best bowling: Vik Rowan 1/6 in 0.3 overs');
});

test('a run out is not the bowler\'s wicket, but it is a wicket of the over', () => {
  // Anand and Kapoor are out, so Menon hits the fours with Tiwari at the other end.
  assert.deepEqual(read(innings(['runout', 'runout', '4', '4'], chase(8)).balls), [
    'Top score: Jude Menon 8 off 2 balls',
    'Most wickets in an over: 2 in over 1 (Vik Rowan bowling)',
    'Biggest partnership: Jude Menon and Max Tiwari, 8 runs off 2 balls',
  ]);
});

test('equal players, pairs and overs are all named', () => {
  // Anand and Tiwari make 4 each, Rowan and Holt take one wicket for 4 each.
  const { balls } = innings(['4', 'bowled', '0', '0', '0', '0', '4', 'bowled', '0', '0', '0', '0', '1'], chase(9));
  assert.deepEqual(read(balls), [
    'Top score: Leo Anand 4 off 2 balls; Max Tiwari 4 off 2 balls',
    'Best bowling: Vik Rowan 1/4 in 1 over; Sameer Holt 1/4 in 1 over',
    'Biggest partnership: Leo Anand and Max Tiwari, 4 runs off 2 balls; Finn Kapoor and Max Tiwari, 4 runs off 6 balls',
  ]);
});

test('no balls give nothing, and an innings without a run still has three', () => {
  assert.deepEqual(highlights([]), []);
  assert.deepEqual(read(innings(times(120, '0')).balls), ['Maiden overs: Eli Sharda 4; Noah Pillai 4; Gus Rathore 4; Theo Nair 4; Zane Iyer 4', 'Fours and sixes: 0 fours and 0 sixes', 'Dot balls: 120 of 120 legal balls']);
  // Ten run outs, one in each over: no bowler and no single over has more to show.
  assert.deepEqual(read(innings(times(10, '0', '0', '0', '0', '0', 'runout')).balls), ['Maiden overs: Eli Sharda 2; Noah Pillai 2; Gus Rathore 2; Theo Nair 2; Zane Iyer 2', 'Fours and sixes: 0 fours and 0 sixes', 'Dot balls: 60 of 60 legal balls']);
  // Runs, but none off the bat, no wicket and no maiden.
  assert.deepEqual(read(innings(['wide', '0', 'noball'], chase(2)).balls), ['Biggest partnership: Leo Anand and Max Tiwari, 2 runs off 2 balls', 'Most runs in an over: 2 in over 1 (Vik Rowan bowling)', 'Fours and sixes: 0 fours and 0 sixes']);
});

// The same highlights, worked out a second time by PostgreSQL. It shares no code with shared/, and even writes the texts itself.
const BY_SQL = `
WITH b AS (
  SELECT *, result IN ('bowled', 'caught', 'lbw', 'runout', 'stumped') AS wicket, result NOT IN ('wide', 'noball') AS legal,
         CASE innings WHEN 1 THEN $1::text[] ELSE $2::text[] END AS bat, CASE innings WHEN 1 THEN $2::text[] ELSE $1::text[] END AS field FROM balls
), overs AS (
  SELECT loop, innings, over, bowler, min(field[bowler + 7]) AS name, sum(runs) AS runs, count(*) FILTER (WHERE wicket) AS wickets,
         count(*) FILTER (WHERE legal) = 6 AND coalesce(sum(runs) FILTER (WHERE result NOT IN ('bye', 'legbye')), 0) = 0 AS maiden
  FROM b GROUP BY loop, innings, over, bowler
), batting AS (
  SELECT loop, innings, striker AS nr, min(bat[striker + 1]) AS name, coalesce(sum(runs) FILTER (WHERE result IN ('1', '2', '3', '4', '6')), 0) AS runs, count(*) FILTER (WHERE result <> 'wide') AS faced
  FROM b GROUP BY loop, innings, striker
), bowling AS (
  SELECT loop, innings, bowler AS nr, min(field[bowler + 7]) AS name, coalesce(sum(runs) FILTER (WHERE result NOT IN ('bye', 'legbye')), 0) AS runs, count(*) FILTER (WHERE legal) AS legal, count(*) FILTER (WHERE wicket AND result <> 'runout') AS wickets
  FROM b GROUP BY loop, innings, bowler
), stands AS (
  SELECT loop, innings, wickets - wicket::int AS nr, (array_agg(bat[striker + 1] || ' and ' || bat[non_striker + 1] ORDER BY seq))[1] AS names, sum(runs) AS runs, count(*) FILTER (WHERE result <> 'wide') AS faced
  FROM b GROUP BY loop, innings, wickets - wicket::int
), found AS (
  SELECT loop, innings, 1 AS place, 'Top score' AS title, nr, runs AS value, name || ' ' || runs || ' off ' || faced || CASE faced WHEN 1 THEN ' ball' ELSE ' balls' END AS text FROM batting WHERE runs > 0
  UNION ALL SELECT loop, innings, 2, 'Best bowling', nr, wickets * 1000 - runs, name || ' ' || wickets || '/' || runs || ' in ' || legal / 6 || CASE WHEN legal % 6 = 0 THEN '' ELSE '.' || legal % 6 END || CASE legal WHEN 6 THEN ' over' ELSE ' overs' END FROM bowling WHERE wickets > 0
  UNION ALL SELECT loop, innings, 3, 'Most wickets in an over', over, wickets, wickets || ' in over ' || over || ' (' || name || ' bowling)' FROM overs WHERE wickets > 1
  UNION ALL SELECT loop, innings, 4, 'Maiden overs', bowler, 0, min(name) || ' ' || count(*) FROM overs WHERE maiden GROUP BY loop, innings, bowler
  UNION ALL SELECT loop, innings, 5, 'Biggest partnership', nr, runs, names || ', ' || runs || CASE runs WHEN 1 THEN ' run' ELSE ' runs' END || ' off ' || faced || CASE faced WHEN 1 THEN ' ball' ELSE ' balls' END FROM stands WHERE runs > 0
  UNION ALL SELECT loop, innings, 6, 'Most runs in an over', over, runs, runs || ' in over ' || over || ' (' || name || ' bowling)' FROM overs WHERE runs > 0
), ranked AS (SELECT *, rank() OVER (PARTITION BY loop, innings, place ORDER BY value DESC) AS rank FROM found)
SELECT loop, innings, title || ': ' || string_agg(text, '; ' ORDER BY nr) AS line FROM ranked WHERE rank = 1 GROUP BY loop, innings, place, title ORDER BY loop, innings, place`;

test('in 400 matches saved in the database, all three are what PostgreSQL finds in the same balls', async () => {
  await emptyDatabase();
  await applySchema();
  await ensureDemoMatch();
  const played = playMatches('highlights', 400);
  const column = (f: (b: Ball) => unknown) => played.map(({ ball }) => f(ball));
  await db.query(
    `INSERT INTO balls (match_id, seq, loop, innings, over, ball, striker, non_striker, bowler, runs, score, wickets, result)
     SELECT 'demo', * FROM unnest($1::int[], $2::int[], $3::int[], $4::int[], $5::int[], $6::int[], $7::int[], $8::int[], $9::int[], $10::int[], $11::int[], $12::text[])`,
    [played.map((_, i) => i + 1), ...[(b: Ball) => b.loop, (b: Ball) => b.innings, (b: Ball) => b.over, (b: Ball) => b.ball, (b: Ball) => b.striker, (b: Ball) => b.nonStriker, (b: Ball) => b.bowler, (b: Ball) => b.runs, (b: Ball) => b.score, (b: Ball) => b.wickets, (b: Ball) => b.result].map(column)],
  );
  const saved = await db.query<Ball>('SELECT loop, innings, over, ball, striker, non_striker AS "nonStriker", bowler, result, runs, score, wickets FROM balls ORDER BY seq');
  const expected = Object.groupBy((await db.query<{ loop: number; innings: number; line: string }>(BY_SQL, [TEAMS[0].players, TEAMS[1].players])).rows, (r): string => `${r.loop} ${r.innings}`);
  const each = Object.entries(Object.groupBy(saved.rows, (b) => `${b.loop} ${b.innings}`)) as [string, Ball[]][];
  assert.equal(each.length, 800);
  const seen: Record<string, number> = {};
  const saw = (what: string) => { seen[what] = (seen[what] ?? 0) + 1; };
  let first = 0;
  for (const [key, balls] of each) {
    const before = structuredClone(balls);
    const lines = read(balls);
    assert.deepEqual(lines, expected[key]!.slice(0, 3).map((r) => r.line), key);
    assert.equal(new Set(lines.map((l) => l.split(':')[0])).size, 3, key);
    assert.deepEqual([read(balls), balls], [lines, before], 'asking again gives the same, and changes nothing');
    const { innings, score, wickets, result } = balls.at(-1)!;
    const won = innings === 2 && score > first;
    saw(won ? (/^\d$/.test(result) ? 'won with the bat' : 'won with an extra') : wickets === 10 ? 'all out' : '20 overs');
    if (innings === 2 && score === first) saw('tied');
    if (lines.some((l) => l.includes('; '))) saw('equal');
    for (const l of lines) saw(l.split(':')[0]!);
    first = score;
  }
  // Every way an innings can end was among them, so none of this passed by luck.
  for (const what of ['won with the bat', 'won with an extra', 'all out', '20 overs', 'tied', 'equal', 'Top score', 'Best bowling', 'Most wickets in an over', 'Maiden overs', 'Biggest partnership', 'Most runs in an over']) assert.ok(seen[what], `none was ${what}`);
});
