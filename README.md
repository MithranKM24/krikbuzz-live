# Krikbuzz Live

A live cricket match centre: ball-by-ball feed, over predictions, fan chat and AI commentary.

**Work in progress.** See the feature status below.

## Run it locally

You need Node 24 and PostgreSQL 17 with `initdb` and `pg_ctl` on your PATH. On a Mac with Homebrew, run
`export PATH="$(brew --prefix postgresql@17)/bin:$PATH"` first.

```bash
npm install
npm run db              # starts a private PostgreSQL in .pgdata, on port 5433
cp .env.example .env    # then fill in JWT_SECRET and MATCH_SECRET
npm run dev             # http://localhost:3000/api/matches
```

With a `GROQ_API_KEY`, the match waits until every possible ball has an AI line, which takes about a day on Groq's
free plan. To play straight away with labelled template commentary, run `GROQ_API_KEY= npm run dev`.

Already have a PostgreSQL? Skip `npm run db` and set `DATABASE_URL` in `.env`.

## Tests

```bash
npm run typecheck
npm test                # uses the krikbuzz_test database and empties it
npm run test:size       # storage with 1.6 million balls
```

## Feature status

| Feature | Status |
|---|---|
| Login and roles | Server done |
| Match simulator, scoring, crash safety | Done |
| Predictions: next over only, one per fan, scoring | Server done, leaderboard to come |
| AI commentary | Writer works with Groq, lines being written |
| WebSocket feed and full replay | Server done, 50-viewer test to come |
| Chat, Ask the match, web app | Not started |

## Roadmap

1. Live feed and web app, then the leaderboard and chat, then Ask the match and the scorecard. These are the mandatory features.
2. Only once those are finished and stable, these good-to-haves. **Planned, not built:**
   - **G1:** two backend servers sharing the live feed through Redis Pub/Sub. Servers already read every ball from
     PostgreSQL, so Redis would only announce a new ball sooner and a lost message could not lose a ball.
   - **G2:** an AI innings summary, using only figures our code calculates from the stored balls.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 23 Dec 2026 | Claude Code (Opus 5.6) | Architecture planning, Day 1 server code and tests |
| 23 Dec 2026 | Groq, `gpt-oss-120b` | Writes the commentary lines, each checked by our code before it is saved |
