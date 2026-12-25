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

The match starts at once. A ball with no approved AI sentence shows a template line, labelled as such.

### How the AI commentary works

**The AI wrote the sentences before the match, and they are reused. It does not write a new answer for each ball.** A ball is bowled every 2.3 seconds, about
35,500 a day, and Groq's free plan allows 100 requests a day.

1. The AI (`gpt-oss-120b`) was given only a batter, a bowler and a result, and wrote 4,374 lines, each for one such ball.
2. Our code rejects errors a program can prove. A person then reads a selection and approves or rejects each one.
3. Approved lines are in `server/data/commentary.json`, each with the AI's original words. When a ball is bowled, the server
   takes the next sentence for that result and puts in the names of that batter and bowler. No word is changed. The only other
   difference is typographic: in 16 of the 180 sentences the AI typed a curly apostrophe (’), and the app shows a straight one (').
4. The finished words are saved with the ball, together with the id of the AI's line they come from. So live viewers, replays,
   restarts and every server show the same words, also after the sentences change.

**Limits.** Wording comes back during a match: in 1,500 simulated matches with the 180 sentences, 41% of balls repeated a sentence
already used in that match, and many others sound alike. A person can miss a mistake. Nothing can prove that an AI wrote a line, because
Groq does not sign its answers: the release check compares each one with the database the AI's answers were saved in.

`npm run commentary:build` creates `commentary.json` from the list a person marked. It holds 180 sentences.

**If a sentence turns out to be wrong**, mark it `n` in the list, build the catalogue again and deploy it, so new balls stop
using it. Old balls keep it, because history is not rewritten for a matter of taste. For a serious mistake, note the reason in
the commit, make a backup, and run this with the id of the line in this database. Then restart every server, because they keep
recent balls in memory. Those balls then show a labelled template, and `sentence_id` still says which sentence it was:

```sql
UPDATE balls SET text = NULL WHERE sentence_id = 123;
```

### How Ask the match works

`POST /api/matches/:id/ask` with `{"question": "Who is the top scorer?"}` gives `{"answer": "..."}`. No login is needed.

**The AI never gives a figure or writes an answer.** Our code reads the question, and refuses it if there is a word, name or number
it does not know, so a condition can never be ignored in silence. It asks back when only the person can say what was meant, such as
wickets taken or lost. For questions about how the match is going or who the best player is, `gpt-oss-120b` picks one
of the meanings our code found. Our code then works out the figures from the stored balls and writes the answer. A clear question,
such as the top scorer, the teams or which innings it is, never needs the AI. When the AI cannot be asked, an unclear question gets an answer that says it is only partial.
[DESIGN.md](DESIGN.md) lists the supported questions, the limits and the trade-offs.

While changing the web app, also run `npm run dev:web` and open http://localhost:5173 to see edits at once.

Already have a PostgreSQL? Skip `npm run db` and set `DATABASE_URL` in `.env`.

## Tests

```bash
npm run typecheck
npm test                # uses the krikbuzz_test database and empties it
npm run check:release   # fails unless all 15 results have enough approved AI sentences. Needs the database with the AI's lines
npm run test:moderation # asks the real AI models about 20 labelled messages, needs GROQ_API_KEY
npm run test:size       # storage with 1.6 million balls
npm run test:load       # 50 live viewers while 50 replay 1.24 million balls, about 11 minutes
npm run test:browser    # the match page in a real Chrome, on a phone and on a computer, about a minute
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
| AI commentary | Done: 180 human-reviewed AI sentences, written ahead of play and reused, see above |
| WebSocket feed and full replay | Done, load tested locally, not yet on a live link |
| Web app: scoreboard, ball feed, commentary, reconnecting | Done |
| Fan chat, 5 messages per 10 seconds, every message checked by AI before it is posted | Done, see the limits below |
| Ask the match | Built. **Its one test with the real AI did not pass:** 15 of 17 replies were right, but only 2 of 4 for questions the data cannot answer. Our code now refuses those four itself, tested with a fake AI only. See [DESIGN.md](DESIGN.md) |
| Scorecard tab: batting, bowling, extras, fall of wickets and partnerships for both innings, changing with every ball | Done, tested locally, not yet on a live link. See [DESIGN.md](DESIGN.md) |

## Roadmap

1. The live link and the load test on it.
2. Only once those are finished and stable, these good-to-haves. **Planned, not built:**
   - **G1:** two backend servers sharing the live feed through Redis Pub/Sub. Servers already read every ball from
     PostgreSQL, so Redis would only announce a new ball sooner and a lost message could not lose a ball.
   - **G2:** an AI innings summary, using only figures our code calculates from the stored balls.

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 23 Dec 2026 | Claude Code (Opus 5.6) | Architecture planning, server, web app and tests |
| 23 Dec 2026 | Groq, `gpt-oss-120b` | Wrote the commentary sentences ahead of play, each checked by our code before it was saved |
| 24 Dec 2026 | Claude Code (Opus 5.6) | Ask the match, the scorecard calculations and the shared visitor limits, with their tests |
| 24 Dec 2026 | Groq, `gpt-oss-120b` | Picks the meaning of an unclear question in Ask the match, while the app runs. One test of 17 questions: 15 right, not passed |
| 25 Dec 2026 | Claude Code (Opus 5.6) | The Scorecard tab, with its tests |
| 23 Dec 2026 | Groq, `gpt-oss-20b`, `qwen3.8-27b`, `gpt-oss-safeguard-20b` | Check chat messages for abuse while the app runs |
