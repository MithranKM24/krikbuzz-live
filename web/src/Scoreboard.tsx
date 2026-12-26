import { describe, isWicket, type LiveBall } from '../../shared/cricket.ts';
import { Crest } from './icons.tsx';
import { badge, kind, middle, nick, overs, plural, scoreboard, teamName } from './view.ts';

/** Every line has its own place, also when it is empty, so nothing on the page moves when a ball arrives. */
export function Scoreboard({ balls }: { balls: LiveBall[] }) {
  const s = scoreboard(balls), m = middle(balls), { innings, score, wickets } = s.latest;
  return (
    <section className="board" aria-label="Scoreboard">
      <div className="names">
        <p className="team"><Crest innings={innings} />{teamName(innings)}</p>
        {s.firstInnings && <p className="earlier"><span>{nick(1)} {s.firstInnings.score}/{s.firstInnings.wickets}</span> <span>Target {s.target}</span></p>}
      </div>
      <div className="total">
        <Score score={score} wickets={wickets} />
        <p className="figures"><span><b>{overs(s.latest)}</b> overs</span> <span><b>{s.runRate}</b> run rate</span></p>
      </div>
      {s.chase ? <p className="chase">{s.chase}</p> : <p className="need">{m.over ? `${teamName(2)} need ${score + 1} to win` : m.stand ? `Partnership ${m.stand.runs} from ${plural(m.stand.balls, 'ball')}` : 'New batter at the crease'}</p>}
      <p className="rate">
        {m.required ? <><span>Required rate {m.required}</span> <span>{nick(1)} then {m.then}</span></>
          : m.over ? (innings === 1 ? `${teamName(2)} bat next` : 'The next match starts in a moment')
          : m.onCourse ? `On course for ${m.onCourse} at this rate` : `${teamName(2)} bat second`}
      </p>
      <ul className="middle" aria-label="In the middle">
        {[0, 1].map((i) => m.batters[i]).map((b, i) => (b ? (
          <li key={i} className={b.onStrike ? 'strike' : undefined}>
            <span><Name full={b.name} />{b.onStrike && <small> on strike</small>}</span> <b>{b.runs} ({b.balls})</b>
          </li>
        ) : <li key={i} aria-hidden="true">–</li>))}
        <li className="bowler"><span>{m.bowler.name}<small> bowling</small></span> <b>{m.bowler.wickets}/{m.bowler.runs} in {m.bowler.overs}</b></li>
      </ul>
    </section>
  );
}

/** The number plates of a scoreboard. A plate gets a new number, and so moves, only when its own number changes. They are counted from the right: 99 and 100 end alike. */
function Score({ score, wickets }: { score: number; wickets: number }) {
  const plates = (n: number, size?: string) => [...String(n)].map((digit, i, all) => <b key={all.length - i} className={size}><i key={digit}>{digit}</i></b>);
  return <p className={wickets === 10 ? 'score ten' : 'score'} role="img" aria-label={`${score} for ${wickets}`}>{plates(score)}<span>/</span>{plates(wickets, 'small')}</p>;
}

const Name = ({ full }: { full: string }) => <><span className="first">{full.split(' ')[0]} </span>{full.split(' ')[1]}</>;

/** The over so far and the newest ball. It turns into a coloured band for a wicket, a four and a six. */
export function Latest({ balls }: { balls: LiveBall[] }) {
  const { latest, over } = scoreboard(balls), m = middle(balls), what = kind(latest);
  return (
    <section className={`now ${what}`} aria-label="Latest ball">
      <div className="over">
        <p><span className="this">This over</span><span className="by">{m.bowler.name.split(' ')[1]} {m.bowler.wickets}/{m.bowler.runs}<span className="sr"> bowling</span></span></p>
        <ol>{over.map((b) => <li key={b.seq}><Badge ball={b} /></li>)}</ol>
        {m.out ? <strong>Out {m.out.runs} ({m.out.balls})</strong> : what === 'boundary' && <strong>{latest.result === '4' ? 'Four' : 'Six'}</strong>}
      </div>
      <p className="line">{latest.text} <Source ball={latest} /></p>
      <p className="players">{latest.bowler} to {latest.batter}</p>
    </section>
  );
}

export const Badge = ({ ball }: { ball: LiveBall }) => (
  <span className={`badge ${kind(ball)}`}><span aria-hidden="true">{badge(ball)}</span><span className="sr">{describe(ball.result)}</span></span>
);

/** AI wrote the sentences, and the page says so once, above the balls. Only one that is not from there is marked. */
export const Source = ({ ball }: { ball: LiveBall }) => !ball.ai && <span className="source">Template</span>;

/** Reads out only the big moments. A ball every 2.4 seconds would never let a screen reader finish. */
export function Announcer({ ball }: { ball: LiveBall }) {
  const big = isWicket(ball.result) || kind(ball) === 'boundary' || ball.ball === 6;
  return <p className="sr" aria-live="polite">{big ? `${ball.text} ${teamName(ball.innings)} ${ball.score} for ${ball.wickets}.` : ''}</p>;
}
