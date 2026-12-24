// The rules of the match. Pure functions, used by the server and the browser.

export const OVERS = 20;

// Invented teams and players. The last five in each list are the bowlers.
export const TEAMS = [
  {
    name: 'Coastal Kings',
    short: 'CK',
    players: ['Arjun Vale', 'Rohan Pike', 'Dev Marlow', 'Kabir Stone', 'Neel Harper', 'Ishan Crowe', 'Vik Rowan', 'Sameer Holt', 'Tarun Blake', 'Yash Mercer', 'Omar Finch'],
  },
  {
    name: 'Highland Hawks',
    short: 'HH',
    players: ['Leo Anand', 'Max Tiwari', 'Finn Kapoor', 'Jude Menon', 'Cole Bhatt', 'Ravi Lang', 'Eli Sharda', 'Noah Pillai', 'Gus Rathore', 'Theo Nair', 'Zane Iyer'],
  },
] as const;

// '1', '2', '3', '4' and '6' are runs off the bat. A run that is not off the bat always has a result of its own: wide, noball, bye or legbye.
export const RESULTS = ['0', '1', '2', '3', '4', '6', 'wide', 'noball', 'bye', 'legbye', 'bowled', 'caught', 'lbw', 'runout', 'stumped'] as const;
export type Result = (typeof RESULTS)[number];

export const CHANCE: Record<Result, number> = {
  '0': 0.36, '1': 0.33, '2': 0.07, '3': 0.005, '4': 0.105, '6': 0.045,
  wide: 0.025, noball: 0.005, bye: 0.005, legbye: 0.01,
  bowled: 0.012, caught: 0.02, lbw: 0.004, runout: 0.003, stumped: 0.001,
};

export const isWicket = (r: Result) => ['bowled', 'caught', 'lbw', 'runout', 'stumped'].includes(r);
export const isLegal = (r: Result) => r !== 'wide' && r !== 'noball';
/** A 4 or a 6 always means that the ball reached the boundary. This match has no all-run fours, so commentary may say "boundary". */
export const isBoundary = (r: Result) => r === '4' || r === '6';
export const runsFor = (r: Result) => (isWicket(r) ? 0 : /^\d$/.test(r) ? Number(r) : 1);

/** Everything needed to bowl the next ball. Stored on the match row. */
export type State = {
  loop: number;
  innings: 1 | 2;
  over: number; // 1-based
  ball: number; // legal balls bowled in this over
  overRuns: number;
  score: number;
  wickets: number;
  striker: number;
  nonStriker: number;
  target: number | null;
  delivery: number; // deliveries bowled in this match, including wides and no-balls
};

export type Ball = {
  loop: number;
  innings: 1 | 2;
  over: number;
  ball: number;
  striker: number;
  nonStriker: number;
  bowler: number; // 0-4, into the bowling team's last five players
  result: Result;
  runs: number;
  score: number;
  wickets: number;
};

/** One ball as it is sent to the browser. `text` is the commentary, and `ai` says whether an AI wrote it. */
export type LiveBall = Pick<Ball, 'innings' | 'over' | 'ball' | 'result' | 'runs' | 'score' | 'wickets'> & {
  type: 'ball'; seq: number; match: number; batter: string; bowler: string; text: string; ai: boolean; at: number;
};

/** `afterBall` is the last ball it includes, so an older answer can never replace a newer one. */
export type Board = { afterBall: number; leaderboard: { rank: number; userId: number; name: string; points: number; correct: number }[] };
/** Everything the server sends on the socket. Only balls have a `seq`. */
export type LiveMessage = LiveBall | ({ type: 'leaderboard' } & Board) | ({ type: 'chat' } & ChatMessage);
export type ChatMessage = { id: number; userId: number; name: string; text: string; at: number };
export type Prediction = { match: number; innings: 1 | 2; over: number; bucket: Bucket; status: 'pending' | 'scored' | 'void'; points: number };

export type OverRef = { loop: number; innings: 1 | 2; over: number };

export const newMatch = (loop: number): State => ({
  loop, innings: 1, over: 1, ball: 0, overRuns: 0, score: 0, wickets: 0, striker: 0, nonStriker: 1, target: null, delivery: 0,
});

export function pickResult(roll: number): Result {
  for (const r of RESULTS) if ((roll -= CHANCE[r]) < 0) return r;
  return '0';
}

/**
 * Bowls one ball. `finished` is set when this ball ended an over (or the innings during it),
 * with the runs scored in it. `inningsOver` means no later over of that innings will be bowled.
 */
export function bowl(s: State, result: Result): { ball: Ball; next: State; finished: (OverRef & { runs: number }) | null; inningsOver: boolean } {
  const runs = runsFor(result);
  const out = isWicket(result);
  const n: State = {
    ...s,
    ball: s.ball + (isLegal(result) ? 1 : 0),
    overRuns: s.overRuns + runs,
    score: s.score + runs,
    wickets: s.wickets + (out ? 1 : 0),
    delivery: s.delivery + 1,
  };
  const ball: Ball = {
    loop: s.loop, innings: s.innings, over: s.over, ball: n.ball, striker: s.striker, nonStriker: s.nonStriker,
    bowler: (s.over - 1) % 5, result, runs, score: n.score, wickets: n.wickets,
  };
  if (out) n.striker = n.wickets + 1; // the next batter in the list comes to the striker's end
  else if (isLegal(result) && runs % 2) [n.striker, n.nonStriker] = [n.nonStriker, n.striker];

  const overDone = n.ball === 6;
  const inningsOver = n.wickets === 10 || (n.target !== null && n.score >= n.target) || (overDone && s.over === OVERS);
  const finished = overDone || inningsOver ? { loop: s.loop, innings: s.innings, over: s.over, runs: n.overRuns } : null;

  if (inningsOver) {
    const next: State = s.innings === 1
      ? { ...newMatch(s.loop), innings: 2, target: n.score + 1, delivery: n.delivery }
      : newMatch(s.loop + 1);
    return { ball, next, finished, inningsOver };
  }
  if (overDone) Object.assign(n, { over: s.over + 1, ball: 0, overRuns: 0, striker: n.nonStriker, nonStriker: n.striker });
  return { ball, next: n, finished, inningsOver };
}

/** The one over fans can predict: the next one that has not started. */
export function openOver(s: State): OverRef {
  // A wide or no-ball always adds a run, so no legal balls and no runs means nothing was bowled.
  if (s.ball === 0 && s.overRuns === 0) return { loop: s.loop, innings: s.innings, over: s.over };
  if (s.over < OVERS) return { loop: s.loop, innings: s.innings, over: s.over + 1 };
  return s.innings === 1 ? { loop: s.loop, innings: 2, over: 1 } : { loop: s.loop + 1, innings: 1, over: 1 };
}

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];
export const bucketFor = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
/** 10 for the right bucket, 3 for the one next to it. */
export const pointsFor = (guess: Bucket, runs: number) =>
  [10, 3, 0][Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketFor(runs)))]!;

export const batterName = (innings: number, i: number) => TEAMS[innings === 1 ? 0 : 1].players[i]!;
export const bowlerName = (innings: number, i: number) => TEAMS[innings === 1 ? 1 : 0].players[6 + i]!;

const SAID: Record<Result, string> = {
  '0': 'no run', '1': 'one run', '2': 'two runs', '3': 'three runs', '4': 'four runs', '6': 'six runs',
  wide: 'wide', noball: 'no-ball', bye: 'one bye', legbye: 'one leg bye',
  bowled: 'out, bowled', caught: 'out, caught', lbw: 'out, lbw', runout: 'out, run out', stumped: 'out, stumped',
};
export const describe = (r: Result) => SAID[r];
/** Not AI. Only used when there is no AI line, and always labelled as a template. */
export const templateLine = (b: Pick<Ball, 'innings' | 'striker' | 'bowler' | 'result'>) =>
  `${bowlerName(b.innings, b.bowler)} to ${batterName(b.innings, b.striker)}: ${SAID[b.result]}.`;
