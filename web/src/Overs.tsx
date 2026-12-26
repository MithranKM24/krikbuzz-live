import { BUCKETS, isWicket, OVERS, type Bucket, type LiveBall, type Prediction } from '../../shared/cricket.ts';
import { byOver, nick, openFor, plural } from './view.ts';

const TOP = 18; // runs. Fewer than one over in a hundred has more, and says so with its number.
const height = (runs: number) => `${(Math.min(runs, TOP) / TOP) * 100}%`;
/** Where each range lies on the same scale. The three buttons beside the bars are as high as these. */
const RANGE: Record<Bucket, [from: number, to: number]> = { '0-5': [0, 5.5], '6-10': [5.5, 10.5], '11+': [10.5, TOP] };

/** Runs in each over of the innings on the scoreboard, with the first innings behind them in a chase, and what the fan said. */
export function Overs({ balls, mine }: { balls: LiveBall[]; mine: Prediction[] }) {
  const { match, innings } = balls.at(-1)!, open = openFor(balls), groups = byOver(balls);
  const overOf = (which: number, n: number) => groups.find((g) => g.innings === which && g.over === n);
  const picks = mine.filter((p) => p.match === match && p.innings === innings);
  return (
    <>
      <div className="key">
        <h3>Runs in each over</h3>
        <p aria-hidden="true">
          <span className="ours">{nick(innings)}</span>{innings === 2 && <span className="theirs">{nick(1)}</span>}<span className="fall">Wicket</span>
          {picks.some((p) => p.status === 'scored') && <span className="mark10">Points</span>}
        </p>
      </div>
      <ol className="bars">
        {Array.from({ length: OVERS }, (_, i) => i + 1).map((n) => {
          const now = overOf(innings, n), then = innings === 2 ? overOf(1, n) : undefined, pick = picks.find((p) => p.over === n);
          const wickets = now?.balls.filter((b) => isWicket(b.result)).length ?? 0;
          const range = pick?.status === 'pending' && RANGE[pick.bucket], points = pick?.status === 'scored' ? pick.points : null;
          const says = [`Over ${n}: ${now ? plural(now.runs, 'run') + (wickets ? `, ${plural(wickets, 'wicket')}` : '') : 'not bowled'}`, then && `${nick(1)} ${then.runs}`, pick && `you said ${pick.bucket}`, points !== null && plural(points, 'point')].filter(Boolean).join('. ');
          return (
            <li key={n} className={open.match === match && open.innings === innings && open.over === n ? 'next' : undefined}>
              <span className="sr">{says}</span>
              <div aria-hidden="true" title={says}>
                {now && <i className="ours" style={{ height: height(now.runs) }}>{now.runs > TOP && now.runs}</i>}
                {then && <i className="theirs" style={{ bottom: height(then.runs) }} />}
                {range && <i className="said" style={{ bottom: height(range[0]), height: height(range[1] - range[0]) }} />}
                {wickets > 0 && <span className="falls" style={{ bottom: `min(${height(now!.runs)}, 100% - ${Math.min(wickets, 3) * 0.75}rem)` }}>{Array.from({ length: Math.min(wickets, 3) }, (_, i) => <i key={i} />)}</span>}
              </div>
              <span aria-hidden="true">{n}{points !== null && <b>{points > 0 && <span className="plus">+</span>}{points}</b>}</span>
            </li>
          );
        })}
      </ol>
      {/* on a wide window the buttons stand here and are the scale */}
      <p className="scale" aria-hidden="true">{BUCKETS.toReversed().map((b) => <span key={b}>{b}</span>)}</p>
    </>
  );
}
