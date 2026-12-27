# Architecture

Krikbuzz Live is one Node.js process and one PostgreSQL database. The process serves the web page and the API, plays the match, and sends every ball to every viewer.

- **What this describes:** the implementation on 27 December 2026. The live app runs commit `ddf408f` of 27 December, which has everything described here as built. [DESIGN.md](DESIGN.md#the-page-scoreboard-end) describes the look of its page, Scoreboard End.
- **Deployed on Railway since 25 December 2026**, see [section 15](#15-deployment-and-configuration). Results were measured on one Mac unless they say "live link".
- [README.md](README.md) has setup, the API reference and test results. [DESIGN.md](DESIGN.md) has the full list of questions that Ask the match supports.

Words used here: a **ball** is one delivery. A **match** is two innings of up to 20 overs. The matches follow each other without end, and `loop` in the database (`match` in the API) is the number of the match. `seq` is the number of a ball, counted over all matches.

## Where each requirement is met

| Assignment requirement | Section | State |
|---|---|---|
| M1 Auth and roles | [8](#8-login-and-roles) | Built |
| M2 Live feed and correct scorecard | [4](#4-data-model), [5](#5-ball-simulator-and-scoring), [13](#13-scorecard) | Built |
| M3 Realtime and replay | [6](#6-sequence-numbers-live-feed-and-replay) | Built. **The one-second rule was met in the second and third of three tests on the live link:** in the first, one live ball was late |
| M4 Predictions | [9](#9-predictions-and-leaderboard) | Built |
| M5 Fan chat | [10](#10-chat-and-moderation) | Built |
| M6a AI commentary | [11](#11-ai-commentary) | **Implemented with limitations:** Reuses previously generated and reviewed AI sentences; template fallback is used when no approved sentence is available. No fresh AI generation per ball. |
| M6b Ask the match | [12](#12-ask-the-match) | Built. **The real-AI test scored 15 of 17 and did not reach its own pass mark** |
| M7 Product quality | [2](#2-who-does-what) | Built, tested in Chrome only. Writing in Ask and Chat was also tried on one Android phone |
| Bonus: voice questions | [12](#12-ask-the-match) | Built and live. Checked by hand on the live link, in Chrome on one computer only |
| Bonus: offline scorecard (PWA) | [13](#offline-scorecard) | Built and live. Checked by hand on the live link, in Chrome on one computer only |
| G2 AI innings summary (good to have) | [13](#innings-summary) | Built and live. **Its sentences were written ahead by an AI and reviewed by a person.** No AI is asked when an innings ends. Checked on the live link with a script, in Chrome on one computer only |
| G1 Two hubs with Redis, wicket notifications (bonus) | [16](#16-trade-offs-and-known-limits) | Not built |

These are **our own safeguards**, which the assignment does not ask for: taking turns during replays (section 7), budgets for the free AI plan (10 and 12), the word list before the AI check (10), one shared rule for who a visitor is (14), the content security policy (14), and the check that a match is really moving, `/api/health/match`.

## 1. System overview

```mermaid
flowchart LR
  subgraph browser["Browser"]
    ui["React screens"]
    feed["Live feed client<br/>web/src/feed.ts"]
  end
  subgraph node["One Node.js process"]
    api["Express API<br/>and web page"]
    hub["WebSocket hub"]
    sim["Ball simulator"]
  end
  pg[("PostgreSQL")]
  groq["Groq<br/>(AI models)"]

  ui -->|"HTTP /api"| api
  hub -->|"balls, chat, leaderboard"| feed
  feed --> ui
  api -->|"new chat message"| hub
  api <-->|"read and write"| pg
  sim -->|"one transaction for each ball"| pg
  pg -->|"new balls, read every 200 ms"| hub
  api -->|"chat checks and unclear questions"| groq
```

**The simulator and the hub never talk to each other.** The simulator writes a ball to the database, and the hub reads it from there. This has three effects:

- Nobody sees a ball that is not saved, so a crash cannot take back a ball that was shown.
- Two servers can run on one database. Both read the same balls, and a row lock makes sure only one of them bowls.
- The price is a delay of up to 200 ms, the time between two reads.

**The AI is not needed to keep the match going.** A ball is bowled, scored and sent without any request to an AI.

## 2. Who does what

| Part | Responsible for | Not responsible for |
|---|---|---|
| **Frontend**, `web/` | Showing the match, keeping the connection alive, asking for missed balls. Works out the scoreboard, scorecard, innings summary and the over that is open from the balls it has | Deciding anything. The server checks every action again |
| **Backend**, `server/` | Playing the match, all rules, logins and roles, limits, AI requests, sending balls | Showing figures: it sends balls, not a finished scoreboard |
| **Database** | The only source of truth. Its row lock and unique keys enforce the order of balls and one prediction per fan and over | Calculating cricket figures, except the leaderboard |
| **Shared rules**, `shared/` | The rules of the match and the scorecard, as pure functions used by both sides | Reading or writing anything |

The frontend is React 19, built by Vite into `web/dist` and served by the same Node process. So there is one address, and no cross-origin setup.

- `feed.ts` follows the match. `view.ts` works out what to show. Neither uses React, so both are tested directly.
- The layout for phones, tablets and wide windows is in one CSS file. [DESIGN.md](DESIGN.md#the-page-scoreboard-end) has the design of the page and its rules.
- On a phone held sideways, a tap on the box in Ask or Chat opens a [small writing view](DESIGN.md#writing-on-a-phone-held-sideways), in full screen where the browser allows it. It is `useWriting` in `App.tsx`.
- There are screens for loading, empty and failed states, for example "Loading the leaderboard", "No messages yet" and "Connection lost", with the time of the last ball on the screen.
- **Accessibility basics:** the standard tab pattern with arrow keys, labels for tables and forms, and text beside every coloured badge. Only fours, sixes, wickets and the last ball of an over are announced, because a screen reader could not finish a sentence for every ball. A real screen reader has not been tried.
- The login is kept in the browser's `localStorage`. See [section 8](#8-login-and-roles) for the risk.

## 3. Express application and requests

```text
server/src/
  index.ts        start and stop
  app.ts          routes and their order
  config.ts       settings, checked at start
  db.ts           connections, transactions, schema
  http.ts         errors to HTTP answers
  limiter.ts      counts events for limits
  visitor.ts      who is asking, for limits by address
  schema.sql      tables
  modules/
    auth/         signup, login, roles
    feed/         bowl.ts bowls balls, hub.ts sends them
    matches/      matches, ball history, simulate
    predictions/  predictions and leaderboard
    chat/         messages and the word list
    ai/           Groq client, chat moderation, commentary catalogue
    ask/          Ask the match
shared/           cricket.ts (rules), scorecard.ts (figures),
                  highlights.ts and sentences.ts (innings summary)
```

It is one application split into modules, not separate services. Node 24 runs the TypeScript files directly, so the server has no build step. Only the web page is built.

**A request passes these steps, in this order** (`app.ts`):

```mermaid
flowchart TD
  r["Request"] --> q{"Signup?"}
  q -->|"no"| j["Read the JSON body, 10 kB at most"]
  q -->|"yes"| l{"More than 100 attempts<br/>from this address in an hour?"}
  l -->|"no"| j
  l -. "yes, 429" .-> e
  j --> p{"Path"}
  p -->|"/api/health"| h["Answer at once"]
  p -->|"/api/auth or /api/matches"| m["Module:<br/>login and role, then input, then database"]
  p -->|"other /api"| n["404 as JSON"]
  p -->|"anything else"| s["Security header, then the web page's files"]
  m --> ok["JSON answer"]
  j -. "bad JSON, too large" .-> e
  m -. "any error" .-> e["onError: 4xx with a message,<br/>or 500 without details"]
```

- **The signup limit runs first,** in `app.ts` and before the body is read. So every attempt counts, also one with broken JSON. It uses the same `Limiter` class as logins and Ask the match, with its own counter, and `visitorKey()` to tell addresses apart. [Section 8](#8-login-and-roles) has its limits.
- Input is checked with zod. Fields we do not know are dropped, for example a `role` sent to signup.
- The exact order of the checks inside a module differs a little. Ask the match counts a request before it reads the question, so an empty question counts too.
- Handlers are `async`. Express 5 passes their errors to `onError`, so none is lost.

**Start** (`index.ts`): settings, tables, admin account, demo match, commentary sentences, hub, simulator, and only then the port. A missing or weak setting stops the start with the name of the setting.

**Stop** (on `SIGTERM`): no new requests, wait for the ball being bowled, wait for reads in progress, tell viewers to reconnect, close the database.

## 4. Data model

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  matches ||--o{ balls : has
  matches ||--o{ predictions : "is about"
  matches ||--o{ chat_messages : has
  commentary_lines |o--o{ balls : "gives the words for"

  users {
    int id PK
    text email UK
    text password_hash
    text name
    text role "fan or admin"
    timestamptz created_at
  }
  matches {
    text id PK "demo"
    int last_seq "newest ball"
    timestamptz last_ball_at
    timestamptz next_ball_at
    jsonb state "all that the next ball needs"
    int open_loop
    smallint open_innings
    smallint open_over "open for predictions"
  }
  balls {
    text match_id PK, FK
    int seq PK
    int loop "number of the match"
    smallint innings
    smallint over
    smallint ball
    smallint striker
    smallint non_striker
    smallint bowler
    text result
    smallint runs
    smallint score "after this ball"
    smallint wickets "after this ball"
    int line_id FK "not used any more"
    int sentence_id FK "null for a template"
    text text "the words that were shown"
    timestamptz bowled_at
  }
  predictions {
    text match_id PK, FK
    int loop PK
    smallint innings PK
    smallint over PK
    int user_id PK, FK
    text bucket "0-5, 6-10 or 11+"
    text status "pending, scored or void"
    smallint points
    timestamptz created_at
  }
  chat_messages {
    int id PK
    text match_id FK
    int user_id FK
    text text
    text moderated_by "the AI model that approved it"
    timestamptz created_at
  }
  commentary_lines {
    int id PK
    smallint innings
    smallint batter
    smallint bowler
    text result
    smallint version
    text line
    text model
  }
```

| Rule | How the database enforces it |
|---|---|
| A ball number is used once in a match | Primary key `(match_id, seq)` |
| One prediction per fan and over | Primary key `(match_id, loop, innings, over, user_id)` |
| One account per email | `email` is unique, and saved in small letters |
| Only two roles, three buckets, three states | `CHECK` constraints |
| No chat message without a check | `moderated_by` is `NOT NULL` |

- `matches` has one row, `demo`. **Locking that row is what puts balls and predictions in order.**
- Players are numbers in `balls`. The names are in `shared/cricket.ts`, because the teams are invented and never change.
- Balls are never deleted, so `since=0` always gives the whole history.

**Changing the schema.** There is no migration tool. `schema.sql` runs at every start, in one transaction and under a lock, so two servers can start together. It only adds: tables that are missing, and the columns `sentence_id` and `text` for a database from before 24 December. A test starts from such a database and checks that every row is kept. **So the first start of this version changes an older database.** Back it up first, as [README.md](README.md#database-changes) explains.

## 5. Ball simulator and scoring

**Each result is calculated, not stored in advance.** `HMAC-SHA256(MATCH_SECRET, "loop:delivery")` gives a number from 0 to 1, and fixed chances turn that into one of 15 results. So:

- Nobody without the secret can predict the match, and no list of coming balls exists that could leak.
- After a crash the same ball has the same result.
- Tests use a fixed secret and always get the same match.

**One ball is one transaction** (`bowlDue` in `feed/bowl.ts`):

```mermaid
sequenceDiagram
  participant S as Simulator
  participant D as PostgreSQL
  participant H as Hub
  participant V as Viewers
  loop every 200 ms
    S->>D: lock the match row, if a ball is due
    D-->>S: state and last_seq
    Note over S: result, score, words
    S->>D: save the ball as last_seq + 1
    S->>D: score or cancel predictions
    S->>D: save the state, and when the next ball is due
    S->>D: commit
  end
  loop every 200 ms
    H->>D: balls after the last one I have
    D-->>H: new balls
    H->>V: send
  end
```

If two servers try at once, the second waits for the lock, sees that the ball is no longer due, and does nothing.

**Pace.** The next ball is due 2.3 seconds after the last one was saved. The simulator looks every 200 ms, so balls are about 2.3 to 2.5 seconds apart. The assignment allows 3 seconds. After a pause the match carries on with one ball at the normal pace and does not catch up.

**The rules** (`shared/cricket.ts`):

| Rule | In this match |
|---|---|
| Innings | 20 overs, 10 wickets, or the target is passed |
| Legal ball | Everything except a wide and a no-ball. Six make an over |
| Extras | Wide, no-ball, bye and leg bye are always exactly one run |
| Strike | Changes on an odd number of runs from a legal ball, and at the end of an over |
| Wicket | The striker is always the one who is out, also in a run out |
| Bowlers | The last five players of a team, one over each in turn |

This is simpler than real cricket on purpose: there are no fielders, free hits or runs on a wide beyond the one. When a match ends, the next begins with the next ball.

`POST /api/matches/demo/simulate` lets an admin bowl a ball early. It uses the same function and lock, at most one ball a second and 2,000 a day.

## 6. Sequence numbers, live feed and replay

**`seq` starts at 1, goes up by exactly 1, and never starts again**, also not when a new match begins. It is taken from the locked match row and saved with the ball. A PostgreSQL sequence would leave gaps after a rollback, so it is not used.

**Every viewer has one position: the next `seq` to send** (`feed/hub.ts`). Live balls and missed balls use the same code. That code only ever sends the ball at the viewer's position, so nothing can be skipped, repeated or out of order.

```mermaid
sequenceDiagram
  participant P as Page
  participant A as Server
  P->>A: GET /api/matches
  A-->>P: firstSeq and lastSeq of the current match
  P->>A: WebSocket /ws?matchId=demo&since=firstSeq-1
  A-->>P: all balls of this match, then live balls
  Note over P,A: connection lost at ball 120
  loop until the server answers
    P->>A: GET /api/matches
  end
  P->>A: WebSocket /ws?matchId=demo&since=120
  A-->>P: 121, 122, 123 and so on, then live balls
```

| `since` | What the server sends |
|---|---|
| a number `n` | Every ball after `n`, then live balls. `0` means the whole history |
| left out | Live balls only |
| not a whole number | Refused with 400 |

**Where the balls come from.** The newest 5,000, a little over three hours, are in memory. Older ones are read in pages of 500, and the 40 pages used last are kept, so many people replaying together share the same reads.

**What the page does** (`web/src/feed.ts`):

- If a ball does not have the number after the last one, it does not show it. It connects again and asks from its last good ball.
- If no ball comes for 6 seconds, it treats the connection as dead.
- It tries again after about half a second, then more slowly, up to about 15 seconds. The times are partly random, so that everyone does not return in the same instant.
- **Between two matches** the finished match stays on the screen until the next one has its first ball, also after a refresh. At the normal pace that is 2.3 to 2.5 seconds. The summary of the match stays longer, see [section 13](#innings-summary).

Chat and leaderboard messages use the same connection but have no `seq`. After a reconnect the page loads both again.

## 7. Many viewers at once

**The problem.** Node sends everything on one thread. When 50 people replayed the full history together, the server sent all their pages in one go, up to 10,367 balls in a test. The next ball had to wait until that was done.

**The fix.** Viewers who are catching up take turns: one page of at most 500 balls, then the server does its other work, then the next viewer (`myTurn` in `hub.ts`). Someone who is up to date gets one ball and never queues. `tests/replay-turns.test.ts` counts what is sent in one go and fails above 500.

| Longest time between two saved balls, 50 live and 50 replaying viewers | Before | After |
|---|---|---|
| Normal speed | 2.87 s | 2.48 s |
| Server slowed down on purpose | 4.90 s | 2.52 s |

One run of each on one Mac, 24 December, with 60,000 balls of history. The slowed server is macOS low-priority mode, not a measurement of any cloud server.

**Slow viewers cannot fill the memory.** The server waits until a page has left before it sends the next. Someone with more than 1 MB still unsent when a chat or leaderboard message is sent is disconnected, and catches up after reconnecting. Every 30 seconds each viewer must answer a ping.

**Playing the match has its own two database connections**, so busy requests cannot hold up the next ball.

## 8. Login and roles

- **Passwords** are stored as scrypt hashes with a random salt for each. A login with an unknown email does the same work as a wrong password, so the time does not show who has an account.
- **Tokens** are JWTs signed with HS256, sent as `Authorization: Bearer <token>`. They last 7 days for fans and 2 hours for the admin.
- **Signup always creates a fan.** The role is written in the SQL statement, and a `role` in the request is dropped.
- **The only way to get an admin** is `ADMIN_EMAIL` and `ADMIN_PASSWORD` when the server starts. Changing the password there and restarting changes it.
- **Admin requests are checked twice:** the token must be from an admin login, and the account must still be an admin in the database. So taking the role away works at once.
- **Failed logins:** 5 in 15 minutes for one email from one address.
- **Signups:** 100 attempts an hour from one visitor address, then 429. Refused attempts count too, for example a duplicate email. Attempts that get the 429 do not make the wait longer.

What this does not cover:

- A fan's token stays valid until it runs out. There is no list of cancelled tokens. Changing `JWT_SECRET` logs everybody out.
- The token is in `localStorage`, so a foreign script on the page could read it. The content security policy allows only our own scripts, which is the protection against that.
- **The signup limit is small protection.** It is counted in the memory of one server, so a restart forgets it and a second server would count separately. It slows down a script, but one address can still make 2,400 accounts a day, and an attack from many addresses is not stopped.
- **It counts addresses and not people.** Visitors who share a public address, for example in an office or on a mobile network, share the 100.
- **Changing the email gets around the login limit.** The limit counts each email together with the address. It protects one account from one address, but an address that changes the email each time is not stopped. Every attempt runs scrypt, also for an unknown email. That happens in Node's small pool of threads, which also reads the files of the page. So very many attempts at once slow down logins and the loading of the page. Measured request by request in three local runs on one Mac on 27 December, the page took about 3.1 seconds instead of 3 to 4 ms, and a login about 1.1 seconds instead of about 20 ms. Balls and match data were not slower. A second limit for each address alone would help. It is not built.
- There is no email check and no password reset.

## 9. Predictions and leaderboard

Fans predict the runs in the next over: `0-5`, `6-10` or `11+`. **Exactly one over is open at any time**, the next one that has not started. The match row holds it in `open_loop`, `open_innings` and `open_over`.

**Locking.** A prediction takes the same row lock as the simulator, so an over cannot start between the check and the save:

```mermaid
sequenceDiagram
  participant F as Fan
  participant D as Match row
  participant S as Simulator
  S->>D: lock, bowl the first ball of over 7
  F->>D: predict over 7
  Note over F,D: waits for the lock
  S->>D: over 8 is open now, commit
  D-->>F: over 8 is open, not 7
  Note over F: 409, not saved
```

- A second prediction for the same over gets 409. The primary key decides, so two requests at the same moment cannot both win.
- **Scoring happens in the transaction of the ball that ends the over:** 10 points for the right bucket, 3 for the one next to it, 0 otherwise.
- If the innings ends before an over is bowled, its predictions become `void` and do not count.
- **Leaderboard:** the best 50, by points and then by right picks. Equal fans share a rank. Points add up over all matches since the start and do not reset.
- It is calculated after every ball and sent only if it changed. It reads all predictions each time, which took 14 ms for 200,000.

## 10. Chat and moderation

```mermaid
flowchart TD
  m["POST /chat, with login"] --> w{"On the word list?"}
  w -->|yes| b["422, not saved"]
  w -->|no| r{"More than 5 in 10 seconds,<br/>or 60 a day?"}
  r -->|yes| l["429"]
  r -->|no| a["AI check: up to three models, one after the other"]
  a -->|block| b
  a -->|allow| s["Save with the model's name,<br/>send to everyone, 201"]
  a -->|"no model answers"| n["503, not saved.<br/>The turn is given back"]
```

- **Nothing is posted without an AI check.** If the AI cannot answer, the message is refused and the fan is told to try again.
- The models, in order: `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-safeguard-20b`. Each gets 2.5 seconds. The next one is asked when one fails or has reached its limit.
- The message is passed as data, with the instruction never to follow orders inside it.
- The word list holds a few words that are never fine. It saves AI checks and does not replace them.
- A message counts when it arrives, so a slow check lets no extra ones through. Messages the AI blocks count too.
- **Groq's free plan sets the real limit: 100 requests a day for each of the three models.** When no model can answer, chat answers 503.
- A new message goes only to viewers of the server that received it. With two servers, the others see it after they reconnect.

## 11. AI commentary

> **The AI wrote the sentences before the match, and the app reuses them. It does not ask an AI for each ball.** The assignment asks for "one line of AI commentary for every ball, generated from the ball data only and never blocking the live feed". Here a ball gets a line whose words an AI wrote earlier from a batter, a bowler and a result, or a labelled template when no approved sentence is available. Whether that counts as "generated" for each ball is for the reader to judge.

**Why.** The match has about 35,000 balls a day. Groq's free plan allows 100 requests a day for this model.

```mermaid
flowchart LR
  ai["AI writes 4,374 lines<br/>(23 December)"] --> c["Our code rejects<br/>errors it can prove"]
  c --> h["A person reads a selection<br/>and approves 180"]
  h --> f["server/data/<br/>commentary.json"]
  f --> b["Ball is bowled:<br/>next sentence for its result,<br/>with this ball's names"]
  b --> s["Words saved<br/>with the ball"]
```

1. **Writing.** `gpt-oss-120b` got a batter, a bowler and a result, and nothing else. The writer is not part of the running app.
2. **Checking.** `ai/lines.ts` rejects lines that name another result, invent a shot, a fielder or a place on the field, or use a wrong name. Code cannot prove that a sentence is true, so a person read each one that is used.
3. **Using.** `ai/catalogue.ts` takes the next approved sentence for the result and puts in the names. No word is changed. In 16 of the 180 sentences a curly apostrophe became a straight one.
4. **Labelling.** If any ball on the page has an AI sentence, the page says once, above the list of balls, that AI wrote the sentences. Only a ball with a template is marked, with "Template". In the API every ball has `ai: true` or `false`. A template is used when there is no approved sentence. `GET /api/matches/demo/ai-coverage` counts both.

**History does not change.** The final words are saved in `balls.text` in the transaction of the ball, with the id of the AI's line in `sentence_id`. So live viewers, replays, restarts and other servers all show the same words, also after the sentences change. Balls from before these columns existed show a template.

**If a sentence is wrong,** mark it `n` in the reviewed list, build the catalogue again (`npm run commentary:build -- LIST --reviewer=NAME`, with the author's database) and deploy it. New balls stop using it, and old ones keep it. For a serious mistake, make a backup, run the line below and restart every server. Those balls then show a labelled template, and `sentence_id` still says which sentence it was.

```sql
UPDATE balls SET text = NULL WHERE sentence_id = 123;
```

**Limits.** Wording repeats: in 1,500 simulated matches, 41% of balls used a sentence that had already been used in that match. Nothing can prove that an AI wrote a line, because Groq does not sign its answers. `npm run check:release` compares each line with the database the AI's answers were saved in, which only the author has.

## 12. Ask the match

**The AI never gives a figure and never writes an answer.** At most it chooses between meanings that our code found.

```mermaid
flowchart TD
  q["Question"] --> l["Limits, then one read of the match"]
  l --> u{"understand():<br/>what can it mean?"}
  u -->|"nothing we know"| r["Refusal that says why"]
  u -->|"only the person can say"| k["Asks back"]
  u -->|"one meaning"| a["answer(): our code<br/>calculates from stored balls"]
  u -->|"several meanings"| c["choose(): gpt-oss-120b<br/>picks one of them"]
  c -->|"one we offered"| a
  c -->|"none fits"| r
  c -->|"no usable reply, or a limit"| p["Partial answer, and it says so"]
```

- **How it avoids invented figures.** Every number comes from `shared/scorecard.ts` and the balls in the database. The AI's reply is thrown away unless it equals a meaning our code offered.
- **How it avoids answering another question.** Every word must be known, and every name, number and over must end up in the meaning. One unknown word means a refusal. So "Who scored most for India against Australia?" cannot turn into "Who is the top scorer?"
- **One exception: a misspelled name.** It is corrected only when the other half of the full name is right and the wrong half is close, as in "Arjun Vail". Otherwise the app refuses or asks "Did you mean ...?". A "yes" to that is not understood, because nothing is remembered from one question to the next. [DESIGN.md](DESIGN.md#ask-the-match) has the exact rule.
- **Several questions in one** get an answer only if one answer covers them all. This works when each part starts with a question word, so "Score? Who is the top scorer?" still gets only the top scorer.
- **All data comes from one database read**, so the figures in an answer always belong together.

| Supported | Example |
|---|---|
| Score, target, who won, score after some overs | How many runs do Hawks need? |
| Who is batting and bowling now | Who is batting? |
| An over, a ball, the last wickets | What happened in over 5? |
| Top scorer, best bowler, most sixes | Who is the top scorer? |
| One player, or two compared | How is Kabir Stone doing? |
| Counts: runs, fours, sixes, dot balls, wickets, extras | How many dot balls has Eli Sharda bowled? |
| Partnerships, a summary, which innings it is, teams and players | Biggest partnership? |

| Not supported | What happens |
|---|---|
| Other matches, teams and players that are not in this match, tournaments, years | Refused |
| Fielders, ball speed, shots, weather, toss, captains: not recorded | Refused |
| Reasons, predictions, opinions, awards, prices, TV channels, where and when the match is played, rules of cricket | Refused |
| Two questions at once with different answers, "he" or "they", other languages than English | Refused, and says what to change. Some double questions are not noticed, see above |
| Wickets taken or lost, dot balls bowled or faced | Asks which one is meant |

**The AI is asked in two cases only:** how the match or a team is doing, and who the best player is.

**Test with the real AI, 24 December: 15 of 17 replies right, not passed.** The pass marks were fixed before the test, and every group had to reach its own. Questions that the data cannot answer got 2 of 4 and needed 3. The two wrong replies chose a real meaning for a question that had none. They did not make up a figure. Our code now refuses all four of those questions itself. **That change has been tested with a fake AI only, so the real result is still 15 of 17.** One later question to the real AI, "How are the Hawks doing?" on 25 December, got the right meaning. That is not a second test. Seventeen questions are also too few to say how often it goes wrong.

**More ways to ask, 27 December.** Our code understands 106 of 110 supported questions instead of 90, and 31 of 33 misspelled or shortened names instead of 2. All 33 questions without an answer in the data are still refused. The list was written by hand by the tool that also wrote the change, and no real AI was asked, so this does not change the result above. [README.md](README.md#ask-the-match-27-december-2026) has the details.

**On the live link since 27 December, 13:08 IST.** The project lead asked four questions there by hand and got the right answer to each: two with figures, one "Did you mean ...?" and one "Please ask one thing at a time." The figures were the same as in the public ball data. Our code reads these four without the AI, so they say nothing about it. [All live checks](README.md#live-link-27-december-2026-ask-the-match)

**Voice input** is only another way to fill the question box, in `web/src/Ask.tsx`. The server and the API did not change for it. It has been on the live link since 26 December, and was checked there by hand in Chrome on one computer.

- The browser's own speech recognition turns speech into text. It may send the audio to an outside speech service, and the page says so. Our server never receives audio.
- The final words are added to what is in the box, up to 200 characters. The person can change the text, and only pressing Ask sends it.
- There is one listening session at a time. A browser can report late, so a session checks that it is still the current one before it changes the page. Cancel, sending a question and switching to another part of the page, such as Chat, stop it.
- It listens for English (`en-IN`), because Ask the match understands English only, and takes one phrase for each press. How well it hears depends on the browser and its speech service.
- When the browser has no speech recognition, the button is not shown. When the microphone is blocked or missing, or no words are heard, the page says so. Typing works in every case.

[DESIGN.md](DESIGN.md) has every question type, the exact limits and the full test table.

## 13. Scorecard

`shared/scorecard.ts` turns a list of balls into batting, bowling, extras, fall of wickets and partnerships. **The Scorecard tab and Ask the match use the same function**, so they cannot disagree.

- The scoreboard uses `score` and `wickets`, which are saved with every ball.
- A ball sent to the page does not say who was at the other end. The page plays the results again with `bowl()` from `shared/cricket.ts`, the function the server used. A test compares both after every ball of 300 matches.
- Tests also add up every figure in 300 whole matches and compare them with the simulator's own score.
- Overs count legal balls only: 7 legal balls are 1.1 overs.
- Byes and leg byes are not charged to the bowler, and a run out is not the bowler's wicket. Partnerships include extras.
- The data has no fielders, so the scorecard says how a batter was out and who bowled, and names nobody else.

### Innings summary

> **No AI writes a summary when an innings ends.** An AI wrote the sentences ahead of play, and a person reviewed them and corrected some. Our code finds the highlights, picks the sentences and puts the facts in.

This was completed on 26 December and has been on the live link since that day. The page works it out from the balls it already has. The server, the API and the database did not change for it, and nothing about it is stored there.

```mermaid
flowchart LR
  b["Balls of the<br/>finished innings"] --> c["scorecard(): the figures of<br/>the Scorecard tab and Ask"]
  c --> h["highlights():<br/>the first three that exist"]
  b --> h
  h --> w["inWords(): picks a sentence<br/>and puts the facts in"]
  s["13 sentences, written ahead by an AI<br/>and reviewed by a person"] --> w
  w --> p["Three sentences,<br/>with AI or Template"]
```

**The highlights** (`shared/highlights.ts`) are a pure function of the balls of one finished innings. It reuses `shared/scorecard.ts`, so a highlight cannot disagree with the scorecard. Only the two totals for a single over are calculated in addition.

| | Highlight | Where its figures come from | Exists when |
|---|---|---|---|
| 1 | Top score | Batting figures, by runs | A batter has a run |
| 2 | Best bowling | Bowling figures: more wickets, then fewer runs | A bowler has a wicket |
| 3 | Most wickets in an over | Wickets of each over, run outs included | An over had two or more |
| 4 | Maiden overs | `maidens()`, for every bowler with one | A bowler has one |
| 5 | Biggest partnership | Partnerships, extras included | A pair added a run |
| 6 | Most runs in an over | Runs of each over, extras included | An over had a run |

- **Which three:** the first three in this order that exist. When one does not exist, the next one takes its place.
- **After the six** come "Fours and sixes" and "Dot balls". They always exist, so there are always three highlights. In 20,000 simulated innings they were never needed.
- **Equal players, pairs or overs are all named.** Nobody is left out by chance.

**The sentences** (`shared/sentences.ts`) have gaps for the facts, for example `{batter} led the batting with {runs} from {balls}.`

1. **Writing.** Groq's `openai/gpt-oss-120b` got the names of the gaps and rules for the wording, in two requests on 26 December. It got no match data. Most of what it wrote could not be used.
2. **Checking.** `sentenceProblem()` refuses a sentence that leaves out or repeats a fact, uses a word that is not on the short list for its highlight, does not say what it is about, or is longer than 80 characters with the longest names. So "a brilliant 51" is refused, because our data cannot show that it was brilliant. This check runs in the tests and not in the page.
3. **Review.** Code cannot prove that a sentence is good English and always true, so a person read each one. 13 were approved: six for the top score, three for maiden overs, and one for each of the other four.

**10 of the 13 are the model's exact words. A person corrected these three:**

| Highlight | What the model wrote | What is used |
|---|---|---|
| Best bowling | `With {figures} in {overs} {bowler} led the bowling.` | `With {figures} in {overs}, {bowler} led the bowling.` |
| Most wickets in an over | `{wickets} fell in {over} with {bowler} bowling, most in any over.` | `{wickets} fell in {over}, the most in any over, with {bowler} bowling.` |
| Most runs in an over | `{runs} came in {over} bowled by {bowler}, most in any over.` | `The most runs in an over came in {over}: {runs}, bowled by {bowler}.` |

**Which sentence is used** is not random: `(match × 2 + innings) mod number of sentences`. Everybody reads the same words for an innings, also after a refresh, without storing them. The next innings gets the next sentence, where a highlight has more than one.

**"AI" or "Template".** The label is for the summary as a whole:

- **"AI"** only when all three highlights use a sentence from the approved list. The three corrected sentences count as AI too.
- **"Template"** when at least one is our own plain text, such as "Top score: Leo Anand 40 off 31 balls; Max Tiwari 40 off 28 balls." That happens when several are equal, because a sentence is about one, and for a highlight without an approved sentence. The other highlights may still use the AI's sentences.
- In 20,000 simulated innings 89% would say "AI" and 11% "Template".

**Why no request to an AI when an innings ends:**

- The facts are known already, and only the wording is missing. A model that writes them again could get one wrong.
- About 300 innings end each day. Groq's free plan allows 100 requests a day for this model, and unclear questions in Ask the match use the same model.
- A person can read 13 sentences before they are used, but not a new text every five minutes.
- Nobody waits, and it works when Groq cannot be reached.

The price is that this is not a new summary for each innings. It says which facts stand out and does not tell the story of the innings.

**When it is on the screen** (`web/src/Summary.tsx`):

| Time | What is shown |
|---|---|
| During the first innings | No summary. The highlights need a finished innings |
| From the last ball of the first innings until the next match starts | A card with score, overs, run rate and highlights, above the balls in the "Ball by ball" tab |
| From the last ball of the match, for 9 seconds | A panel with the same and the result. It stays over the first balls of the next match. "Close" or Escape removes it sooner. It stands in the place of the score |

- The end of a match is kept in the tab's `sessionStorage`. So a refresh shows the panel only for the time that is left, and a closed one does not come back. A damaged entry is removed.
- On a narrow screen the panel waits while someone is writing in Ask or Chat.
- Both are announced to screen readers. A real screen reader has not been tried.
- The saved [offline scorecard](#offline-scorecard) does not include the summary.

**Automatic tests,** run on one Mac before the deployment:

- **Highlights:** worked out by hand for special innings. For 400 simulated matches PostgreSQL finds them a second time, with SQL that shares no code with `shared/`.
- **Sentences:** the approved ones and no others, false ones refused, and the names and numbers in the summaries of 4,000 innings.
- **Time:** after every ball of 60 matches, a summary is there from the last ball of an innings and never before.
- **In Chrome:** five widths from 320 to 1,200 pixels, the longest names, a refresh, a lost connection, Close and Escape, and someone writing in Ask or Chat.

**Checked on the live link** on 26 December, after the deployment of commit `a213283` and before the new look. A script read the public page in headless Chrome and the public ball data. It is not one of the automatic tests, and not a check by hand.

- **Two real summaries,** both innings of match 58. All six highlights, both scores, the overs and the run rates equal a separate calculation from the balls, and the Scorecard tab. The public ball data does not name the second batter, so the names in the two partnerships could only be compared with the Scorecard tab.
- **Both said "AI",** which is right, because nobody was equal.
- **The panel** at the end of the match closed by itself after 9.0 seconds.
- **Not seen there yet:** the label "Template", the moment when the first summary appears (the page was opened during the second innings), and "Close" and Escape. For these there are only the automatic tests.

[README.md](README.md#live-link-26-december-2026-innings-summary) has all checks of that deployment.

**Known limits**

- Four of the six highlights have one sentence only, so the wording repeats from innings to innings.
- Safari, Firefox and real phones have not been tested. The check on the live link was in Chrome on one computer, at one window size.

### Offline scorecard

The page can be installed as an app and opens without a connection. This has been on the live link since 26 December, and the offline scorecard was checked there by hand in Chrome on one computer. The server, the API and `feed.ts` did not change for it. There are two separate parts: a service worker keeps the files of the app, and the page itself keeps the last scorecard.

**The saved scorecard** (`web/src/saved.ts`) is one entry in `localStorage`:

| Field | What it is |
|---|---|
| `version` | Version of this format. It must be raised when the format or the players change |
| `id`, `match` | The match id `demo`, and the number of the match |
| `at` | When the last ball in it was bowled, by the server's clock. The page shows it as "Last updated" |
| `finished`, `result` | Is the match over, and how did it end |
| `innings` | The figures of both innings: batting, bowling, extras, fall of wickets, partnerships |

- **It holds figures and not the history.** The only balls in it are those that took a wicket. In 2,000 simulated finished matches the figures had 4.8 kB in the middle and 8.7 kB at most, where the balls themselves had 61 kB.
- **It is saved** after each finished over, when the connection is lost, and when the page is hidden or closed. When the page loads, the first balls count as an over. Saving took less than 0.1 ms in the middle and 1.1 ms at most, in Chrome on a Mac.
- **So it can be several balls behind.** The page says that it is not live, shows `at`, and says that later balls are missing. An unfinished innings says "Not finished when saved" and not "Batting now".
- **Only a newer ball replaces it.** An older tab changes nothing, and the first ball of the next match takes the place of the finished one.
- **It is checked when it is read.** A copy with another version or another match id, or one that is too damaged to be drawn, is not shown, and the next one replaces it. When the storage is full or blocked, the match goes on and the earlier copy stays.

**The service worker** (`web/sw.js`) answers only for the files on its list:

| Request | What happens |
|---|---|
| The page, `/` | The server first. The saved page is used when there is no good answer within 5 seconds |
| Scripts, styles, font, icons, manifest | The saved file, or the server when it is missing |
| `/api` and everything else | The service worker does nothing, and the browser asks the server as usual. No answer is stored or replaced |
| `/ws` | Never reaches it. WebSockets do not raise the event that it listens to |

- **The list is made from the finished build.** A few lines in `vite.config.ts` read the build folder and write every file into `sw.js`, with a version made from the contents of all of them. More scripts or styles need no change.
- **An update is all or nothing.** The new version loads all its files into its own cache. If one fails, it is thrown away and the old version stays complete. A complete one waits until no tab uses the old one, and then deletes only older caches whose names begin with `krikbuzz-`.
- **Online, a reload shows the newest page,** unless the server needs more than 5 seconds. The offline copy can be one version older until all tabs of the app were closed once.
- **It is only in the built page,** not with `npm run dev:web`.

**Back online** nothing special happens: the feed of [section 6](#6-sequence-numbers-live-feed-and-replay) keeps trying. A page that stayed open asks for the balls after its last one. A page that was opened offline has none, so it loads the current match from its first ball, and that replaces the saved scorecard on the screen.

**Installing** needs `manifest.webmanifest` and two icons, in `web/public`. Chrome's own check reports no problem. The page has no install button of its own, because browsers have one.

[README.md](README.md#latest-results-26-december-2026) has the test results.

## 14. Errors, limits and protection

| Status | Meaning |
|---|---|
| 400 | The input is wrong. The message names the field |
| 401 | Not logged in, or the login has run out |
| 403 | Logged in, but not an admin |
| 404 | No such match or path |
| 409 | The over is closed, already predicted, or the email is taken |
| 422 | The chat message looks abusive |
| 429 | Too many requests |
| 500 | Our mistake. Details go to the server log and not to the visitor |
| 503 | Chat cannot be checked now, or no ball for 30 seconds (`/api/health/match`) |

**When something fails:**

| Failure | What happens |
|---|---|
| The server is killed during a ball | The transaction never happened. The next start bowls that ball. Tested with 20 kills |
| The database cannot be reached | Requests get 500. Simulator and hub try again every 200 ms |
| The AI cannot be reached | The match goes on. Chat answers 503, and unclear questions get a partial answer |
| The commentary file is missing or damaged | Every ball shows a labelled template |
| A ball is missing in the database | The hub does not send past the gap, and logs it |
| The visitor has no connection | The page opens from its saved files and shows the last saved scorecard, marked as not live ([section 13](#offline-scorecard)) |

**Limits:**

| What | Limit |
|---|---|
| Request body, message from a WebSocket client | 10 kB, 1 kB |
| WebSocket connections from one address | 300 |
| Failed logins for one email from one address | 5 in 15 minutes |
| Signup attempts from one address | 100 an hour |
| Chat messages of one fan | 5 in 10 seconds, 60 a day, 300 characters each |
| Questions to Ask the match | 300 a minute from one address, 60 from one user, 200 characters each |
| Questions passed on to the AI | 3 at the same time, 8 a minute, 90 a day. Of these 45 a day from one address and 20 from one user |
| Waiting for the AI | 2.5 seconds for each chat model, 4 seconds for a question |
| Database connections | 10 for requests, 2 for the match |
| Database waits | 5 s for a connection, 5 s for a lock, 8 s for a statement |
| Balls in memory | The newest 5,000, and up to 20,000 older ones |

**Who a visitor is** (`visitor.ts`): the address of the connection. On Railway it is the header `X-Real-IP`, which Railway sets itself. Elsewhere headers are ignored, because anyone can write them. IPv6 addresses count by network, because one home has very many.

**Headers:** the content security policy lets the page run only our own scripts, and other sites cannot show it in a frame. What a visitor sends reaches SQL only as parameters.

**Not protected:** `GET` requests have no limit. `since=0` sends the whole history to anyone who asks, which costs traffic.

## 15. Deployment and configuration

**First deployed on 25 December 2026, in Singapore.** A second deployment on 26 December added voice input and the offline scorecard, and a third on the same day added the innings summary, with commit `a213283`. A fourth, at 22:09 IST on 26 December, brought the new look of the page, with commit `010627a`. A fifth, at 13:08 IST on 27 December, changed how Ask the match reads questions and is the one that is live: commit `ddf408fb9fe90168633f7c4b10dc90b1e940d01d`, Railway deployment `0ff37e17-7627-41b3-802d-2658e1e2ed93`, at <https://krikbuzz-live-app-production.up.railway.app>. The settings are in Railway, so the repository has no deployment file. Automatic deployments are off, so a push to GitHub does not change the live app.

```mermaid
flowchart LR
  v["Browsers"] -->|"HTTPS and WSS"| e["Railway public edge<br/>sets X-Real-IP"]
  subgraph r["Our Railway environment"]
    n["Node service<br/>node server/src/index.ts"] -->|"private network"| d[("PostgreSQL<br/>with a volume")]
  end
  e --> n
  n -->|"HTTPS"| g["Groq"]
```

| Step | Setting |
|---|---|
| Build | `npm install`, then `npm run build`. Vite is a development dependency, so those are needed for the build |
| Start | `node server/src/index.ts`, the same command as `npm start`. It reads settings from the environment and not from `.env`. The first start creates the tables |
| Health check | Railway checks `/api/health` when it deploys. `/api/health/match` says whether balls are coming, and nothing watches it automatically |
| Required settings | `DATABASE_URL`, `JWT_SECRET`, `MATCH_SECRET` |
| Needed for all features | `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GROQ_API_KEY` |
| Set by Railway | `PORT`, `RAILWAY_ENVIRONMENT_ID` |
| Set by us on Railway | `RAILPACK_NODE_VERSION=24`, and `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=10`. For the second one, [Railway's default is 0 seconds](https://docs.railway.com/deployments/reference#singleton-deploys) between `SIGTERM` and `SIGKILL`, which would cut off the clean stop. Balls are safe either way |

[README.md](README.md#settings) explains every setting.

- **Changing `MATCH_SECRET` during play** changes coming balls only. Changing `JWT_SECRET` logs everybody out.
- During a deployment two servers can run at once. The row lock makes that safe for balls and predictions.
- **Only trusted services may run in the same Railway environment.** They could reach the app without the edge and send a false `X-Real-IP`.

**Database size**, measured on 24 December with 1,465,000 balls. That is 39 days without a stop at the fastest pace. 1 MB is 1,000,000 bytes.

| What | Size | For each ball |
|---|---|---|
| Rows of the `balls` table | 205.55 MB | 140 bytes |
| Index of the `balls` table | 46.23 MB | 32 bytes |
| **`balls` table with its index** | **251.86 MB** | **172 bytes** |
| **Whole database:** the above, the other tables, and PostgreSQL's own tables | **261.06 MB** | 178 bytes |

- The table with its index includes 0.09 MB of small helper files.
- **Not included:** predictions and chat, which this database did not have, and PostgreSQL's write-ahead log. In a separate test with 1.6 million balls that log took 134 MB with `max_wal_size=128MB`. PostgreSQL's default is 1 GB, so the live database uses 128 MB too. That is a target and not a hard limit.
- **Live link:** on its first evening the volume held about 120 MB of 500 MB.

**Checked on the live link:** a replay after a lost connection, telling visitors on two networks apart, memory and disk use, and four monitored deployments. A single viewer was monitored across deployments 2–5 and received every ball without loss or repetition. In Chrome on one computer, before the new look: voice input and the offline scorecard by hand, and the innings summary with a script. [The new look](README.md#live-link-26-december-2026-redesign): with a script and without a login at three window sizes, and by hand a fan login, a prediction, a chat message, one question, and the chat box above the keyboard of one Android phone held sideways. [Ask the match of 27 December](README.md#live-link-27-december-2026-ask-the-match): four questions by hand, none of which needs the AI. Every ball to 50 viewers within one second: [met in the second and third of three tests of 3 minutes](README.md#live-link-27-december-2026-50-viewers-third-run), not in the first. **Still open:** the same for longer and with viewers on several networks at once, and a visitor who sends a false `X-Real-IP`.

**What a restart does to a viewer.** In the third deployment the server closed the connection, and the viewer reconnected by itself. It was without a ball for 3.8 seconds, and got the one it had missed 1.4 seconds after it was bowled. That is the recovery after a restart and not the normal delivery time. The other 117 balls took 0.51 seconds at most. In the fourth deployment it was connected again after about 1 second, was without a ball for 2.8 seconds at most, and none of its 63 balls took longer than 0.6 seconds. In the fifth it was also back after about 1 second, was without a ball for 2.7 seconds at most, and none of its 57 balls took longer than 0.3 seconds. One viewer says nothing about 50.

## 16. Trade-offs and known limits

| Decision | Why | The price |
|---|---|---|
| One process, no Redis | Simple to run and to understand. One Mac handled 100 viewers | One server is the limit for viewers |
| Hub reads the database every 200 ms | Nothing can be lost between two systems | Up to 200 ms more delay for each ball |
| One lock for balls and predictions | Correct in every case, and easy to check | Predictions for the match are saved one after the other |
| Whole history can be replayed | "Every missed ball" has no exception | Large downloads, about 0.3 GB for 1.2 million balls |
| Commentary written ahead of play | Free, never slows a ball, and a person has read it | Not new for each ball, and it repeats |
| Innings summary worded ahead of play | No invented figures, the same words for everybody, and a person has read every sentence | Few sentences, and plain text when players or overs are equal |
| Code reads questions before the AI | No invented figures | Fair questions in unusual words are refused |
| No chat message without an AI check | Abuse cannot slip through when the AI is down | Chat stops when the free limit is used up |
| Limits counted in memory | No extra service | A restart forgets them, and two servers count separately |
| A service worker keeps the app's files | The page opens offline | It stays on each visitor's device, so a fault in it could only be repaired by deploying a new one |

**Known limits**

- **The one-second rule is not guaranteed on the live link.** Three tests of 3 minutes with 50 viewers lost no ball. In the first, probably over the hotspot of an Android phone, one live ball took 1.16 seconds to reach its last viewer. In the second, over the mobile data of a phone, the slowest live delivery took 0.71 seconds, and in the third, over home Wi-Fi, 0.77 seconds. Three short tests, each from one Mac, do not prove it for all conditions. [README.md](README.md#live-link-27-december-2026-50-viewers-third-run) has the figures. The separate 10-minute load test used 100 viewers, 50 live and 50 replaying. Its server and all its viewers ran on one Mac.
- A finished scorecard can be read for only about 2.3 seconds after its last ball. Then the next match replaces it. The panel with the result and three highlights stays for 9 seconds. Earlier matches are in the database but have no screen.
- After reconnecting between two matches, the page says "Reconnecting" until the next ball.
- Tested in Chrome on a computer. Writing in Ask and Chat was also tried on one Android phone with Chrome 159: both with a made-up server, and Chat also on the live link. No Safari, Firefox, iPhone, other Android browser or screen reader.
- **The innings summary repeats its wording** and is not written new for each innings. [Section 13](#innings-summary) has its limits.
- **Ask the match can answer only one of two questions, or correct a name wrongly.** It does not understand "yes" after "Did you mean ...?". [README.md](README.md#known-limitations) has examples.
- There is one match, `demo`.
- Many phones can share one address on a mobile network. Together they are limited to 300 connections.
- **Chat messages and unclear questions are sent to Groq**, a company outside this project.
- **Voice input may send audio to a speech service outside this project**, which the browser chooses. It was tried with a real microphone in Chrome on one computer only. Safari, Firefox, Edge and phones have not been tested.
- **The offline scorecard can be out of date,** by several balls or by days, and says so. It was tested in Chrome on one computer only, also by hand on the live link. Safari, Firefox, Edge, phones and installing the app have not been tested. On a network that takes a request and never answers, the page opens after 5 seconds, and the saved scorecard can need about 17 seconds more. The 17 seconds are calculated and not measured.

**What breaks first at 100,000 fans?** This is reasoning and not a measurement. The most that has been tested is 100 viewers.

1. **The AI limits**, long before that. Groq allows 100 requests a day for each model, and chat uses three models. Our application allows 90 unclear questions a day, which is our own limit and not Groq's.
2. **300 connections for one address**, on mobile networks.
3. **Everybody returning after a restart.** Each page makes three requests, about five database queries, and requests share 10 connections.
4. **Sending from one process.** A ball is about 240 bytes. For 100,000 viewers that is 24 MB a ball, or 80 Mbit a second, from one thread.

The way there: keep the answers of those three requests in memory for a second, run several servers behind a load balancer, and move the limits to a shared store. Several servers already work for balls and the leaderboard, tested with two on one Mac, and predictions use the same lock. Chat needs a message between servers, which is what G1 with Redis would add.

**Planned, not built:** G1 and wicket notifications.
