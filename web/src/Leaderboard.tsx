import type { Board } from '../../shared/cricket.ts';
import { useSession } from './api.ts';
import type { Feed } from './feed.ts';
import { plural } from './view.ts';

export function Leaderboard({ board }: { board: Feed['board'] }) {
  const me = useSession()?.user.id;
  if (board === undefined) return <p aria-busy="true">Loading the leaderboard</p>;
  if (board === null) return <p>The leaderboard did not load. Trying again.</p>;
  if (!board.leaderboard.length) return <p>Nobody has predicted an over yet. Pick a range for the next one and you will be the first name here.</p>;
  return (
    <>
      <Place rows={board.leaderboard} me={me} />
      <table className="leaders">
        <thead><tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Right picks</th><th scope="col">Points</th></tr></thead>
        <tbody>
          {board.leaderboard.map((r) => (
            <tr key={r.userId} className={r.userId === me ? 'me' : undefined}>
              <td>{r.rank}</td><th scope="row">{r.name}{r.userId === me && ' (you)'}</th><td>{r.correct}</td><td>{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** How far it is to the fan above. */
function Place({ rows, me }: { rows: Board['leaderboard']; me?: number }) {
  const mine = rows.find((r) => r.userId === me);
  if (!mine) return null;
  const above = rows.findLast((r) => r.points > mine.points);
  return <p className="hint">{above ? `${plural(above.points - mine.points, 'point')} behind ${above.name}, who is number ${above.rank}.` : 'Nobody has more points than you.'}</p>;
}
