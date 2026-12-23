import type { Board } from '../../../../shared/cricket.ts';
import { db } from '../../db.ts';

/**
 * Every fan's points on this match, best first. `afterBall` says how recent it is. Both come from one query,
 * so they always belong together.
 * shortcut: adds up all predictions each time (14 ms for 200,000), keep totals per fan if that ever gets slow.
 */
export async function leaderboard(matchId: string): Promise<Board> {
  const { rows } = await db.query<Board>(
    `SELECT m.last_seq AS "afterBall", (
       SELECT coalesce(json_agg(t), '[]') FROM (
         SELECT rank() OVER (ORDER BY sum(p.points) DESC, count(*) FILTER (WHERE p.points = 10) DESC)::int AS rank,
                u.id AS "userId", u.name, sum(p.points)::int AS points, count(*) FILTER (WHERE p.points = 10)::int AS correct
         FROM predictions p JOIN users u ON u.id = p.user_id
         WHERE p.match_id = m.id AND p.status <> 'void'
         GROUP BY u.id ORDER BY rank, u.id LIMIT 50) t
     ) AS leaderboard
     FROM matches m WHERE m.id = $1`,
    [matchId],
  );
  return rows[0]!;
}
