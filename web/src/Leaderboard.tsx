import { useSession } from './api.ts';
import type { Feed } from './feed.ts';

export function Leaderboard({ board }: { board: Feed['board'] }) {
  const me = useSession()?.user.id;
  if (board === undefined) return <p aria-busy="true">Loading the leaderboard</p>;
  if (board === null) return <p>The leaderboard did not load. Trying again.</p>;
  if (!board.leaderboard.length) return <p>Nobody has predicted an over yet. Pick a range for the next one and you will be the first name here.</p>;
  return (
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
  );
}
