import { batterName, bowlerName, describe, type Ball, type LiveBall } from '../../shared/cricket.ts';
import { oversFrom, perOver, strikeRate } from '../../shared/scorecard.ts';
import { figures, teamName } from './view.ts';

type Shown = ReturnType<typeof figures>;
type Innings = Shown['innings'][number];

export const Scorecard = ({ balls }: { balls: LiveBall[] }) => <Figures {...figures(balls)} />;

/** Newest innings first, like the ball by ball list. `saved` is one from the past, so it must not say what happens now. */
export function Figures({ result, innings: both, saved }: Pick<Shown, 'result' | 'innings'> & { saved?: boolean }) {
  const [first, second] = both as [Innings, Innings];
  return (
    <div>
      {result && <p className="result">Match over. {result}.</p>}
      {(second.started ? [second, first] : both).map((i) => <Card key={i.innings} {...i} afterBreak={first.over} saved={saved} />)}
    </div>
  );
}

function Card({ innings, started, card, extras, maidens, over, target, afterBreak, saved }: Innings & { afterBreak: boolean; saved?: boolean }) {
  const team = teamName(innings);
  const most = Math.max(...card.batting.map((b) => b.runs)), longest = Math.max(...card.stands.map((s) => s.runs));
  if (!started) {
    return (
      <section className="innings" data-batting={innings} aria-label={`${team} innings`}>
        <h2>{team}</h2>
        <p>{afterBreak ? `Innings break. ${team} need ${target} to win.` : `${team} have not batted yet.`}</p>
      </section>
    );
  }
  return (
    <section className="innings" data-batting={innings} aria-label={`${team} innings`}>
      <h2>{team} <span>{over ? 'Innings over' : saved ? 'Not finished when saved' : 'Batting now'}</span></h2>
      <table>
        <caption>Batting</caption>
        <Head names={[['Batter'], ['R', 'Runs'], ['B', 'Balls faced'], ['4s', 'Fours'], ['6s', 'Sixes'], ['SR', 'Strike rate']]} />
        <tbody>
          {card.batting.map((b) => (
            <tr key={b.player}>
              <th scope="row" className={b.out || over ? undefined : 'in'}>{batterName(innings, b.player)} <small>{b.out ? howOut(b.out) : 'not out'}</small><Share of={b.runs} most={most} /></th>
              <td className="main">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{strikeRate(b.runs, b.balls) ?? '–'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><th scope="row">Extras <small>Wides {extras.wides}, no-balls {extras.noballs}, byes {extras.byes}, leg byes {extras.legbyes}</small></th><td className="main">{card.extras}</td><td colSpan={4} /></tr>
          <tr><th scope="row">Total <small>{oversFrom(card.legal)} overs, run rate {perOver(card.score, card.legal) ?? '–'}</small></th><td className="main">{card.score}/{card.wickets}</td><td colSpan={4} /></tr>
        </tfoot>
      </table>

      <table>
        <caption>Bowling</caption>
        <Head names={[['Bowler'], ['O', 'Overs'], ['M', 'Maidens'], ['R', 'Runs conceded'], ['W', 'Wickets'], ['Econ', 'Economy rate']]} />
        <tbody>
          {card.bowling.map((b, i) => (
            <tr key={b.player}>
              <th scope="row">{bowlerName(innings, b.player)}</th>
              <td>{oversFrom(b.legal)}</td><td>{maidens[i]}</td><td>{b.runs}</td><td className="main">{b.wickets}</td><td>{perOver(b.runs, b.legal) ?? '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Fall of wickets</h3>
      {card.falls.length ? (
        <ol className="falls">
          {card.falls.map((b) => <li key={b.wickets}><span className="main">{b.score}/{b.wickets}</span> <span>{batterName(innings, b.striker)}</span> <span>ball {b.over - 1}.{b.ball}</span></li>)}
        </ol>
      ) : <p>No wicket has fallen.</p>}

      <table>
        <caption>Partnerships</caption>
        <Head names={[['Batters'], ['R', 'Runs'], ['B', 'Balls']]} />
        <tbody>
          {card.stands.map((s, i) => (
            <tr key={i}>
              <th scope="row">{s.batters.map((p) => batterName(innings, p)).join(' and ')} <small>{s.ended ? `Wicket ${i + 1}` : 'Not broken'}</small><Share of={s.runs} most={longest} /></th>
              <td className="main">{s.runs}</td><td>{s.balls}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** A line under a name, as long as its runs beside the most in the list. The number itself stands in the next column. */
const Share = ({ of, most }: { of: number; most: number }) => (of ? <span className="share" style={{ width: `${(of / most) * 100}%` }} /> : null);

/** Short on the screen, in full for a screen reader. */
const Head = ({ names }: { names: [short: string, full?: string][] }) => (
  <thead><tr>{names.map(([short, full]) => <th key={short} scope="col">{full ? <><span aria-hidden="true">{short}</span><span className="sr">{full}</span></> : short}</th>)}</tr></thead>
);

/** Fielders are not recorded, so a catch names only the bowler. */
const howOut = (b: Ball) => describe(b.result).replace('out, ', '') + (b.result === 'runout' ? '' : ` (bowler ${bowlerName(b.innings, b.bowler)})`);
