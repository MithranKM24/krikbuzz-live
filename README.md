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
npm run build           # builds the web app
npm run dev             # http://localhost:3000
```

The match starts at once. With a `GROQ_API_KEY`, AI lines are written in the background, and a ball with no AI line
yet shows a template line, labelled as such. Writing every line takes over a day on Groq's free plan.

AI lines ship with the app in `server/data/commentary.json`, and a new database loads them when the server starts.
**That file is not there yet, because the lines are still being written.** `npm run commentary:export` creates it, but
only once all 1,650 possible balls have a valid AI line.

While changing the web app, also run `npm run dev:web` and open http://localhost:5173 to see edits at once.

Already have a PostgreSQL? Skip `npm run db` and set `DATABASE_URL` in `.env`.

## Tests

```bash
npm run typecheck
npm test                # uses the krikbuzz_test database and empties it
npm run check:release   # fails unless every possible ball has a valid AI line in the project
npm run test:moderation # asks the real AI models about 20 labelled messages, needs GROQ_API_KEY
npm run test:size       # storage with 1.6 million balls
npm run test:load       # 50 live viewers while 50 replay 1.24 million balls, about 11 minutes
```

### Replay load test, 23 Dec 2026

**A local test: server, database and all 100 viewers on one Mac, so there was no internet delay.** It has not been run
on a live link yet. It took 10 minutes with 1,240,000 stored balls, which used template commentary.

| Measured | Result | Limit |
|---|---|---|
| Balls missing, repeated or out of order, of 62 million delivered | 0 | 0 |
| Live delivery to 50 viewers while 50 others replayed | median 137 ms, 99% 346 ms, slowest 396 ms | 1 s |
| Live delivery to the other 50 once they had caught up | median 114 ms, 99% 203 ms, slowest 204 ms | 1 s |
| Replaying all 1,240,000 balls, 50 viewers at once | all caught up, 163 s | reported only |
| Connections cut during replay and resumed | 30 of 30 | all |
| Server memory, highest | 279 MB | 400 MB |
| Longest gap between balls | 2.78 s | 3 s |

### Chat moderation, 23 Dec 2026

`npm test` uses a fake AI. This separate check asked the real models about 10 abusive and 10 fine messages in English,
Hindi and Tamil, some of them disguised or telling the AI to ignore its rules.

| Model, in the order they are asked | Right | Median time |
|---|---|---|
| `openai/gpt-oss-20b` | 20 of 20 | 436 ms |
| `qwen/qwen3.8-27b` | 19 of 20, missed one Tamil insult | 518 ms |
| `openai/gpt-oss-safeguard-20b` | 3 of 3, its limits are too low for more | 190 ms |

Twenty messages show that it works, not how often it will be wrong. **Groq's free plan allows 100 requests a day for each
model, so chat can check about 300 messages a day.** After that, or if Groq is down, a message gets a 503 and is not
posted. Nothing is ever posted unchecked.

## Feature status

| Feature | Status |
|---|---|
| Login, signup and roles | Done |
| Match simulator, scoring, crash safety | Done |
| Predictions: next over only, one per fan, scoring, live leaderboard | Done |
| AI commentary | **Incomplete.** Writer, checks and packaging work, lines still being written |
| WebSocket feed and full replay | Done, load tested locally, not yet on a live link |
| Web app: scoreboard, ball feed, commentary, reconnecting | Done |
| Fan chat, 5 messages per 10 seconds, every message checked by AI before it is posted | Done, see the limits below |
| Ask the match, scorecard | Not started |

## Roadmap

1. Ask the match, the scorecard and the rest of the AI commentary. These are mandatory.
2. Only once those are finished and stable, these good-to-haves. **Planned, not built:**
   - **G1:** two backend servers sharing the live feed through Redis Pub/Sub. Servers already read every ball from
     PostgreSQL, so Redis would only announce a new ball sooner and a lost message could not lose a ball.
   - **G2:** an AI innings summary, using only figures our code calculates from the stored balls.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 23 Dec 2026 | Claude Code (Opus 5.6) | Architecture planning, server, web app and tests |
| 23 Dec 2026 | Groq, `gpt-oss-120b` | Writes the commentary lines, each checked by our code before it is saved |
| 23 Dec 2026 | Groq, `gpt-oss-20b`, `qwen3.8-27b`, `gpt-oss-safeguard-20b` | Check chat messages for abuse while the app runs |
