import { memo, useState } from 'react';
import { describe, isWicket, type LiveBall } from '../../shared/cricket.ts';
import { Badge, Source } from './Scoreboard.tsx';
import { badge, bothInnings, byOver, kind, nick, plural, teamName } from './view.ts';

type Group = ReturnType<typeof byOver>[number];

/** Every ball of the match, the newest over first. */
export function Balls({ balls }: { balls: LiveBall[] }) {
  return (
    <>
      {balls.some((b) => b.ai) && <p className="hint written">AI wrote these commentary sentences before the match. Our code picks one that fits each ball.</p>}
      <div className="feed">{byOver(balls).map((o, i) => <Over key={`${balls[0]!.match}-${o.key}`} over={o} balls={balls} recent={i < 2} />)}</div>
    </>
  );
}

/**
 * The two newest overs are open when the list is, and so is every later one. Older ones are one line that opens with a click.
 * None closes by itself, because someone could be reading it. An over that is over stays the same, so it is drawn once and not after every ball.
 */
const Over = memo(function Over({ over: o, balls, recent }: { over: Group; balls: LiveBall[]; recent: boolean }) {
  const [open] = useState(recent);
  const wickets = o.balls.filter((b) => isWicket(b.result)).length, newest = o.balls[0]!;
  return (
    <section data-batting={o.innings} aria-label={`${teamName(o.innings)}, over ${o.over}`}>
      <details open={open}>
        <summary>
          <h3><span className="sr">Over </span>{o.over}</h3>
          <span className="made">{plural(o.runs, 'run')}{wickets > 0 && `, ${plural(wickets, 'wicket')}`}</span>
          <span className="strip" aria-hidden="true">{o.balls.toReversed().map((b) => <span key={b.seq} className={`badge ${kind(b)}`}>{badge(b)}</span>)}</span>
          <span className="so-far">{nick(o.innings)} {newest.score}/{newest.wickets}</span>
        </summary>
        <ol>
          {o.balls.map((b) => (
            <li key={b.seq} className={b.result === '0' ? 'dot' : kind(b)}>
              <span className="count">{b.over - 1}.{b.ball}</span>
              <Badge ball={b} />
              <p>{isWicket(b.result) && <strong>{fell(b, balls)}</strong>}{b.text} <Source ball={b} /></p>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}, (a, b) => a.over.balls.length === b.over.balls.length && a.over.balls[0] === b.over.balls[0]);

/** "Jude Menon bowled 38 (32)" */
function fell(b: LiveBall, balls: LiveBall[]) {
  const { batting } = bothInnings(balls)[b.innings - 1]!.card;
  const { runs, balls: faced } = batting.find((x) => x.out?.wickets === b.wickets)!;
  return `${b.batter} ${describe(b.result).replace('out, ', '')} ${runs} (${faced})`;
}
