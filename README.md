# Krikbuzz Live

A live cricket match centre: every ball within moments, over predictions, fan chat, AI commentary and questions about the match.

**Live on Railway since 25 December 2026.** The live app runs commit `ddf408f` of 27 December, with the new look of the page, [Scoreboard End](DESIGN.md#the-page-scoreboard-end), and [more ways to ask](#ask-the-match-27-december-2026) in Ask the match. It includes the [innings summary](#innings-summary) and two bonus features, [voice input](#voice-input) for Ask the match and the [offline scorecard](#offline-scorecard). On the live link the summary was checked with a script and the two bonus features by hand, all in Chrome on one computer and before the new look.

**The new look was checked on the live link twice on 26 December.** First by a script without a login: the page, the health checks, the live balls, three window sizes and the five tabs. Then by hand by the project lead: a fan login, a prediction, a chat message, one question, and the chat box above the keyboard of a phone held sideways. [Results and limits](#live-link-26-december-2026-redesign)

**The version of 27 December was checked there too:** the deployment by scripts, and four questions to Ask the match by hand. None of the four needed the AI. [Results and limits](#live-link-27-december-2026-ask-the-match)

| | |
|---|---|
| Live link | <https://krikbuzz-live-app-production.up.railway.app> |
| How it works inside | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Questions that Ask the match supports, and the design of the new page | [DESIGN.md](DESIGN.md) |

**Two things to know first**

- **The AI commentary was written before the match and is reused.** The app does not ask an AI for a new line for each ball. [Why](#where-ai-is-used) The sentences of the [innings summary](#innings-summary) were written ahead too.
- **Ask the match scored 15 of 17 in its one test with the real AI, and did not reach its own pass mark.** All figures come from our code and not from the AI.

## A quick tour

1. **Open the page.** The match is already running, and no login is needed to watch.
2. **Scorecard tab:** batting, bowling, extras, fall of wickets and partnerships, changing with every ball.
3. **Ask tab:** try "Who is the top scorer?", then "Who won the toss?", which the data cannot answer.
4. **Log in** with a [test login](#test-logins) or create an account. Pick a range under "Predict over", and see your points in the Leaderboard tab when that over ends.
5. **Chat tab:** post a message. An AI checks it first.
6. **Turn the network off and on again.** The missed balls are filled in.

## Testing the live link

- **Live balls:** `wss://krikbuzz-live-app-production.up.railway.app/ws?matchId=demo`
- **Predictions:** only one over is open. Read `predict` in `GET /api/matches` first.
- **`simulate`** needs the admin login, see [Test logins](#test-logins). `simulate` allows at most one manual ball per second and 2,000 manual balls per UTC day per server process. The daily counter resets when the server restarts. The match's latest ball, including automatically bowled balls, also counts towards the one-second restriction. After a 429, try again after a second, unless the daily limit is reached.
- **Limits a test can reach from one address:** 5 wrong logins in 15 minutes for one email, 100 signups an hour, 300 WebSocket connections.
- **Chat** allows one fan 60 messages a day. All visitors share Groq's free limits for our three chat models: 100 requests a day for each, and 10, 10 and 3 a minute. A message normally uses one request, and more when a model fails. When no model can answer, chat answers 503.

## Feature status

"Built" means that it works and is tested on one computer. On the live link, manual checks before the new look confirmed that three fan accounts could sign up and log in, the scoreboard and ball feed updated live, predictions could be submitted and points appeared on the leaderboard, fan chat worked, and Ask the Match returned a top-scorer answer. The admin login was also checked manually. Voice input and the offline scorecard were separately checked manually on 26 December. Reconnection and the login limit were checked separately. **The G2 production checks were more limited:** a script using headless Chrome inspected two real innings summaries. Signup, predictions, chat and Ask the Match were not part of those G2 checks. **After the new look was deployed,** the project lead checked a fan login, sending a prediction, a chat message and one question again, [by hand on the live link](#live-link-26-december-2026-redesign). On 27 December the project lead also checked the admin side there: the admin login and one `simulate` request both answered 200, and one ball was bowled. After the deployment that day, the project lead checked four questions to Ask the match, [by hand on the live link](#live-link-27-december-2026-ask-the-match).

| Assignment requirement | Status | Good to know |
|---|---|---|
| **M1** Signup, login, fan and admin roles checked on the server | Built | |
| **M2** Every ball stored with a number, scoreboard, scorecard | Built | |
| **M3** Every ball to every fan within 1 second, replay after a lost connection | Built | **Three tests of 3 minutes with 50 viewers on the live link: the first did not meet the 1-second rule, the second and third did.** On 25 December one live ball took 1.16 seconds to reach its last viewer. On 27 December the slowest live deliveries took 0.71 and 0.77 seconds. No ball was lost in any of them. [Results](#live-link-27-december-2026-50-viewers-third-run) |
| **M4** Predictions, locking, points, live leaderboard | Built | |
| **M5** Live chat, 5 messages in 10 seconds, AI moderation with 422 | Built | All visitors share Groq's free limits: 100 requests a day for each of three models |
| **M6a** A line of AI commentary for every ball | **Implemented with limitations** | Reuses previously generated and reviewed AI sentences; template fallback is used when no approved sentence is available. No fresh AI generation per ball. |
| **M6b** Ask the match | Built | Real-AI test: 15 of 17, not passed. Changed since then, last on [27 December](#ask-the-match-27-december-2026), and tested with a fake AI. Only one question to the real AI has followed, which is not a new test. [Four questions by hand on the live link](#live-link-27-december-2026-ask-the-match) got the right answer, all without the AI |
| **M7** Mobile layout, loading, empty and error states, keyboard and screen-reader basics | Built | Tested in Chrome from 320 to 1,920 pixels wide. Writing on a phone held sideways was tried on one Android phone with Chrome 159: [Ask and Chat on a test page](#redesign-26-december-2026), and [Chat also on the live link](#live-link-26-december-2026-redesign). Not tested in Safari, Firefox, on an iPhone or in other Android browsers, or with a screen reader |
| **G1** Two servers with Redis (good to have) | Not built | Two servers already share balls through PostgreSQL. Chat does not reach the other server |
| **G2** AI innings summary with 3 highlights (good to have) | **Built and live**, completed and deployed on 26 December | Three highlights with figures from the stored balls, labelled "AI" or "Template". At the end of a match they stay in a panel for 9 seconds. The sentences were written ahead by an AI and reviewed by a person, who corrected 3 of the 13. **No AI is asked when an innings ends.** Checked on the live link in Chrome on one computer only. [Innings summary](#innings-summary) |
| **Bonus** Voice questions | **Built and live** | A "Speak" button in the Ask tab fills the question box. You send the question yourself. Checked by hand in Chrome on one computer only. [Voice input](#voice-input) |
| **Bonus** Offline scorecard, as an installable web app (PWA) | **Built and live** | Without a connection the page opens and shows the last saved scorecard, marked as not live. Checked by hand in Chrome on one computer only. [Offline scorecard](#offline-scorecard) |
| **Bonus** Notifications | Not built | |

**Added by us, not required:** replaying viewers take turns so they cannot delay the next ball, budgets for the free AI plan, a word list before the AI check, a check that balls are really coming, and a security header that blocks foreign scripts. [ARCHITECTURE.md](ARCHITECTURE.md) explains each.

## Technology

| Part | Used |
|---|---|
| Server | Node.js 24, Express 5, `ws` for WebSockets, `pg`, `zod`, `jsonwebtoken`. TypeScript, run directly by Node |
| Database | PostgreSQL 17 |
| Web page | React 19, Vite 8, TypeScript, plain CSS. One font, Sofia Sans Extra Condensed ([SIL Open Font License](web/public/fonts/sofia-sans-extra-condensed-OFL.txt)) |
| AI | Groq's free plan |
| Tests | The test runner built into Node, and headless Chrome |

## Set up

**You need:**

- Node.js 24 or newer, and npm
- PostgreSQL 17, with `initdb`, `pg_ctl` and `createdb` on your PATH
- Google Chrome, only for `npm run test:browser`
- A free key from [console.groq.com](https://console.groq.com), only for chat and for unclear questions

Tested on macOS. The commands need a Unix shell, so on Windows use WSL. Linux and WSL have not been tried.

```bash
# On a Mac with Homebrew, first put PostgreSQL on the PATH:
export PATH="$(brew --prefix postgresql@17)/bin:$PATH"

git clone https://github.com/MithranKM24/krikbuzz-live.git
cd krikbuzz-live
npm install
npm run db              # starts a private PostgreSQL on port 5433, with its data in .pgdata
cp .env.example .env    # then fill in JWT_SECRET and MATCH_SECRET, see below
npm run build           # builds the web page
npm run dev             # http://localhost:3000
```

Make the two secrets with `openssl rand -hex 32`, once for each. The match starts at once.

| Command | What it does |
|---|---|
| `npm run dev` | Runs the server with the settings in `.env`, and restarts it when a file changes |
| `npm run dev:web` | Run it beside `npm run dev` while changing the web page. Open <http://localhost:5173> to see edits at once |
| `npm run build` | Builds the web page into `web/dist` |
| `npm start` | Runs the server for production. **It does not read `.env`:** the settings must be in the environment |
| `npm run db`, `npm run db:stop` | Starts and stops the private PostgreSQL |
| `npm run typecheck` | Checks the types |

**Without a Groq key** the match, commentary, scorecard, predictions and clear questions all work. Chat answers 503, because no message is posted unchecked, and an unclear question gets a partial answer.

**Your own PostgreSQL:** skip `npm run db`, create a database, and put its address in `DATABASE_URL`.

### Settings

All settings in `.env.example`:

| Setting | Needed | What it is |
|---|---|---|
| `DATABASE_URL` | Yes | Address of the database. The example fits `npm run db` |
| `PORT` | No, 3000 | Port of the server |
| `JWT_SECRET` | Yes | Signs the logins. At least 32 characters |
| `MATCH_SECRET` | Yes | Decides every ball. At least 32 characters. **Anyone who has it can predict the match** |
| `ADMIN_EMAIL` | No | Email of the admin. Empty means no admin |
| `ADMIN_PASSWORD` | No | Password of the admin. At least 16 characters |
| `GROQ_API_KEY` | No | Free key for the AI models |

These are in the code but not in `.env.example`, because the app runs without them:

| Setting | Used for |
|---|---|
| `RAILWAY_ENVIRONMENT_ID` | Set by Railway. It tells the app that it can trust the visitor's address from Railway |
| `BALL_MS` | Time between balls, 2,300 ms. Tests use a shorter one |
| `COMMENTARY_FILE` | Another commentary file, for tests |
| `TEST_DATABASE_URL` | Address of a separate database, only for the tests. **They need it and have no default.** Its name must end in `_test`, because the tests empty it |

A missing or weak setting stops the server at the start and is named in the message. Never commit `.env`.

### Database changes

There is no separate migration command. **Starting the server brings the database up to date:** `server/src/schema.sql` runs each time and adds only what is missing. It never deletes or rewrites rows.

- **New database:** nothing to do. The first start creates the tables, the demo match, the admin and the commentary sentences.
- **Database from an earlier version:** make a backup before you start the new version, because it adds two columns to `balls`.

```bash
pg_dump "$DATABASE_URL" > backup.sql
```

## Test logins

| Role | Email | Password |
|---|---|---|
| Fan 1, for evaluators | `fan1@example.com` | `fan1@123` |
| Fan 2, for evaluators | `fan2@example.com` | `fan2@123` |
| Fan 3, for evaluators | `fan3@example.com` | `fan3@123` |
| Admin | Not published | Available to organisers on request through a verified private channel |

- **Anyone can create a fan account** with "Log in", then "I am new here, create an account".
- **Why the admin login is not here:** an admin can bowl balls early, so a public password would let anyone disturb the match for everybody.
- **How the roles are enforced:** the server answers `POST /api/matches/demo/simulate` with 401 without a login, and with 403 for a fan. For the admin it answers 200 and bowls one ball, which the project lead checked once on the live link on 27 December. Signup always creates a fan, even if the request contains `role: admin`. The code and an automatic test show this for signup. The signup part was not tried on the live link.
- **On your own computer** the admin is whatever you put in `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

## The demo match

- The match id is `demo`. It never stops: when one match ends, the next begins with the next ball.
- Coastal Kings play Highland Hawks, 20 overs each. Teams and players are invented.
- A ball comes every 2.3 to 2.5 seconds. Nobody without the secret can know the result in advance.
- Each match is new. All balls are kept, with one number that never starts again.

## Offline scorecard

**On the live link since 26 December 2026, and checked there by hand in Chrome on one computer.** After one visit with a connection, the page also opens without one and shows the last scorecard that was saved in that browser.

- **It is never shown as live.** The page says "Saved scorecard, not live", gives the time of the last ball in it, and says that any balls bowled since then are missing.
- **It can be several balls old.** The page saves after each finished over, when the connection is lost, and when you leave the page. It does not save after every ball.
- **Only one scorecard is kept,** in the browser's `localStorage`: the figures of one match, usually about 3 kB and at most about 9 kB in simulated matches. It has no ball by ball history and nothing personal. A newer one replaces it.
- **Nothing saved yet,** or a saved copy that is damaged or from another version of the app: the page asks you to open the match once while you are online.
- **Back online,** the page connects again by itself, asks for the missed balls and shows the live match.
- **Predictions, chat and Ask need a connection.** When the page is opened offline they are not shown.
- **You can install it as an app** from the menu of a browser that supports this. The app has a manifest and icons, and Chrome's own check finds nothing missing. Installing it by hand has not been tried.

**To try it:** open the [live link](https://krikbuzz-live-app-production.up.railway.app) in Chrome and wait about 10 seconds after the page says "Live". In the developer tools choose Application, then Service workers, tick "Offline" and reload. Untick it, and the live match returns. On your own computer it works the same way at <http://localhost:3000> after `npm run build` and `npm run dev`. Turning off Wi-Fi changes nothing for that local address.

**Not tested:** Safari, Firefox, Edge, iPhone and Android. [WebKit's documentation](https://webkit.org/tracking-prevention/) says that Safari can delete saved data after 7 days of use without a visit to the site, and that an app on the home screen has its own storage. [ARCHITECTURE.md](ARCHITECTURE.md#offline-scorecard) explains how it works.

## API

The address is `http://localhost:3000` on your computer. Requests and answers are JSON. "Login" means the header `Authorization: Bearer <token>`: "Fan" is any account, "Admin" only the admin. Errors look like `{"error": "..."}`.

| Method and path | Login | Send | Answer | Errors |
|---|---|---|---|---|
| `GET /api/health` | | | `{"status":"ok"}` | |
| `POST /api/auth/signup` | | `email`, `password` (6 or more), `name` | 201 `{token, user}` | 400, 409, 429 |
| `POST /api/auth/login` | | `email`, `password` | `{token, user}` | 400, 401, 429 |
| `GET /api/matches` | | | `{matches: [...]}` | |
| `GET /api/matches/:id/balls?since=<seq>` | | | `{balls: [...]}`, every ball after `seq` | 400, 404 |
| `POST /api/matches/:id/predictions` | Fan | `innings`, `over`, `bucket` (`0-5`, `6-10`, `11+`) | 201 `{prediction}` | 400, 401, 404, 409 |
| `GET /api/matches/:id/leaderboard` | | | `{afterBall, leaderboard: [...]}` | 404 |
| `POST /api/matches/:id/chat` | Fan | `text`, up to 300 characters | 201 `{message}` | 400, 401, 404, 422, 429, 503 |
| `POST /api/matches/:id/ask` | | `question`, up to 200 characters | `{"answer": "..."}` | 400, 404, 429 |
| `POST /api/matches/:id/simulate` | Admin | | `{seq}` | 401, 403, 404, 429 |

Those are the paths the assignment asks for. We added:

| Method and path | Login | Answer |
|---|---|---|
| `GET /api/health/match` | | 200 if there was a ball in the last 30 seconds, otherwise 503 |
| `GET /api/matches/:id/chat` | | `{messages: [...]}`, the last 50 |
| `GET /api/matches/:id/predictions` | Fan | `{predictions: [...]}`, your own in this match |
| `GET /api/matches/:id/ai-coverage` | | How many balls of this match have an AI line |

A question the data cannot answer gets status 200, and the answer says why. Only one over is open for predictions, and `GET /api/matches` says which in `predict`.

```bash
curl -X POST localhost:3000/api/matches/demo/ask -H 'content-type: application/json' -d '{"question":"Who is the top scorer?"}'
```

### WebSocket

Connect to `/ws?matchId=demo&since=<seq>`, with `wss://` on an `https://` address. No login is needed.

- `since=120` sends every ball from 121 on, in order, and then the live ones. `since=0` sends the whole history.
- Without `since` you get only new balls.
- After a lost connection, connect again with the last `seq` you have.

```bash
node -e "new WebSocket('ws://localhost:3000/ws?matchId=demo&since=0').onmessage = (e) => console.log(e.data)"
```

```json
{"type":"ball","seq":1,"match":1,"innings":1,"over":1,"ball":1,"batter":"Arjun Vale","bowler":"Eli Sharda","result":"0","runs":0,"score":0,"wickets":0,"text":"Vale faces Sharda and the ball yields a dot ball.","ai":true,"at":1798182774884}
```

`ball` counts legal balls, so a wide has the number of the ball before it. `ai` is `false` when the text is a template. Messages of the types `chat` and `leaderboard` come on the same connection and have no `seq`.

## Tests

**First choose a database for the tests.** They empty it, so use a separate PostgreSQL database that holds nothing else, never the one of the app. Its name must end in `_test`. Put its address in the environment, because the tests do not read `.env`:

```bash
export TEST_DATABASE_URL='postgres://USER:PASSWORD@HOST:PORT/NAME_test'
```

There is no default. If `TEST_DATABASE_URL` is missing or empty, the tests that use a database stop with an error before they connect to anything.

```bash
npm test                # all automatic tests, about two minutes. Run "npm run build" first
npm run typecheck
npm run test:browser    # the match page in a real Chrome, about two minutes
npm run test:load       # 50 live viewers while 50 others replay 1.24 million balls, about 11 minutes
npm run test:size       # disk space for 1.6 million balls
npm run test:moderation # asks the real chat models about 20 messages. Needs GROQ_API_KEY
npm run check:release   # is the commentary complete, and saved from the AI? Needs the author's database
```

`npm test`, `test:browser`, `test:load` and `test:size` **empty the database in `TEST_DATABASE_URL`**, and refuse to empty one whose name does not end in `_test`. They use a fake AI, or none.

### Latest results, 26 December 2026

On one Mac, with Node 24.20 and PostgreSQL 17.11. The automatic checks ran after the innings summary was added, and the two checks by hand before it. Newer results are below: [the redesign](#redesign-26-december-2026) and [Ask the match](#ask-the-match-27-december-2026).

| Check | Result |
|---|---|
| `npm test`, all tests in one run, with an empty database only for them | **134 passed, 0 failed, 0 skipped** |
| `npm run typecheck`, `npm run build` | Passed |
| `npm run test:browser` | Passed: 4 stages of a match at 5 widths, the summaries of an innings and of a match, live balls, the change to the next match, voice input with a simulated recogniser, the offline scorecard, and updates of the app |
| Voice input by hand, with a real microphone in Chrome on a Mac | Worked: "Who is" was typed, "the top scorer" was spoken, and the box had both |
| Offline scorecard by hand, on the local version in Chrome on a Mac, with "Offline" in the developer tools | Worked: after a reload the saved scorecard and its "not live" notice were there, and back online the match went on |

**What the browser test does offline:** it stops the server and reloads the page.

- The saved figures equal the balls in the database, and the page shows the same scorecard as it did online, with the right time.
- When the server is back, the page asks for exactly the balls it missed, and each one comes once.
- The next match replaces the saved one. Full storage and damaged data break nothing.
- Only the files of the app are in the cache, and no answer of the API comes from the service worker.
- An update that fails leaves the old version complete and working offline. One that works replaces it.

The 134 tests cover, among others: two servers on one database, killing the server 20 times, a prediction sent while the over starts, reconnecting with missed balls, 100 questions at once, 120 signups at once, every figure of 300 whole matches, the highlights of 400 matches against a second calculation by PostgreSQL, the sentences of 4,000 innings, and the saved scorecard after every ball of 5 matches.

### Redesign, 26 December 2026

**These results are for the new look, on one Mac before it was deployed.** The checks on the live link are [further down](#live-link-26-december-2026-redesign). The table above is for the version before it. The tests used their own PostgreSQL server. The project's databases, Groq and the internet were blocked for them.

| Check | Result |
|---|---|
| All automatic tests, in two halves at the same time, each with its own database | **135 passed, 0 failed, 0 skipped** |
| `npm run typecheck`, `npm run build` | Passed |
| `npm run test:browser` | On the latest version, 2 of 3 complete browser-test runs passed. One stopped at the existing tab-list timing check (line 618), which was not changed. New in the test: the prediction buttons stay in place for a whole match, the chart can be read at nine sizes, the panel at the end of a match hides nothing, and the two groups of tabs |
| A whole match at 19 window sizes from 320 to 1,920 pixels wide, with a script and made-up balls | The prediction buttons moved 0 times, nothing was wider than the window, and "Closes after" was right for every ball |
| 3,000 texts for the end of a match, at 20 sizes | Every sentence whole, without scrolling. The smallest letters were 12.4 pixels |
| Size of the page, compressed | 121 kB, before 82 kB. 31 kB of the difference is the font |
| Processor time for each ball, slowed down 4 times | **Not measured on the exact final build**, but shortly before the last small CSS changes: phone 17.2 ms, before the redesign 16.8 ms. Wide window 18.1 ms, before the redesign 17.6 ms |

**Tried by hand on one Android phone, with Chrome 159, held sideways (873 × 393 pixels) and with its normal full-width keyboard.** A tap on the box in Ask or Chat opens a small writing view in full screen. The box and its button stayed visible and usable above the keyboard. All 7 taps on "Ask" and "Send" were sent the first time, and afterwards the page was where it had been before. The phone used the real pages of the app with a made-up server, so this checked writing and sending, and not the answers or the AI check of the chat. The chat box was later checked [on the live link](#live-link-26-december-2026-redesign) too.

**Not tested:** Safari, Firefox, iPhones, other Android browsers, the installed app and screen readers. Only one phone and one version of Chrome were used. When full screen opens, Chrome shows a notice for about 4 seconds, and on phones with a lower screen it can cover part of the box for that time.

### Ask the match, 27 December 2026

**Ask the match understands more ways to ask, and handles misspelled names and double questions more safely.** The results in this section are from one Mac, before the change was deployed. The checks on the live link are [further down](#live-link-27-december-2026-ask-the-match). The calculation of the figures and the instructions to the AI did not change.

| Check | Result |
|---|---|
| All automatic tests, in three groups at the same time, each with its own database | **143 passed, 0 failed, 0 skipped.** 8 are new, and the 135 from before are unchanged |
| `npm run typecheck`, `npm run build` | Passed |
| `npm run test:browser` | One complete run, passed |

**243 questions, before and after the change.** Claude Code wrote this list by hand, and also wrote the change. So it is not a sample of what visitors ask, and real questions could do worse. "Understood" means that our code found one meaning, or several for the AI to choose from. No AI was asked.

| Questions | Number | Understood before | Understood now |
|---|---|---|---|
| About the match and its players | 110 | 90 | **106** |
| Misspelled or shortened names of players and teams | 33 | 2 | **31** |
| Unclear, such as "Any update?" | 24 | 11 | 16 |
| Two requests in one | 11 | 2 | 2 |
| About the match, but most of them are not supported yet | 32 | 4 | 4 |
| Not in the data, so they must be refused | 33 | 0 | **0, all 33 refused** |

- **Misspelled names:** "Arjun Vail" is read as Arjun Vale, because "Arjun" is right and "Vail" is close. Two of the 33 are too uncertain, and the app asks back: "Ely Sharda" (one wrong letter in a name of three) gets "Did you mean Eli Sharda?", and "Zane Ayer" (another first letter) gets "Did you mean Zane Iyer?".
- **Several questions in one:** "How many runs did the Kings make? Is Vale out?" used to be answered with Vale's runs. Now the app says "Please ask one thing at a time." If one answer covers every part, it gives that answer: "How is Vale doing? How is Pike doing?" shows both players. [Some double questions still slip through](#known-limitations).
- **The result with the real AI stays 15 of 17, not passed.** This change was tested with a fake AI only.

The list of 243 questions is not in the repository. Its 33 questions that must be refused, and examples of the new wording, are in `tests/ask.test.ts`.

### Load test

**On one computer, with the server, the database and all 100 viewers on it, so there was no internet delay.** It does not prove the 1-second rule for a live link. 50 people watched live for 10 minutes while 50 others replayed all 1,240,000 stored balls. The balls used template commentary.

| Measured on 25 December 2026, commit `f143373` | Result | Our limit |
|---|---|---|
| Balls missing, repeated or out of order, of 62 million delivered | 0 | 0 |
| Live delivery to the 50 watching | median 111 ms, 99% 201 ms, slowest 202 ms | 1 s |
| Live delivery to the other 50 once they had caught up | median 112 ms, 99% 203 ms, slowest 204 ms | 1 s |
| Replaying 1,240,000 balls, 50 people at once | all caught up, slowest 166 s | reported only |
| Connections cut during the replay and resumed | 30 of 30 | all |
| Server memory, highest | 302 MB | 400 MB |
| Longest time between two balls | 2.49 s | 3 s |

### Live link, 25 December 2026

**One run of 3 minutes: 73 balls to 50 viewers, all on one Mac with an unstable connection, probably the hotspot of an Android phone.** Shortly before the run, the Mac's Wi-Fi carried the marking that Android hotspots send. It was not confirmed to be home Wi-Fi. No ball was missing, repeated or out of order, and no viewer was disconnected unexpectedly. Delivery time runs from the moment a ball is bowled until it arrives, and assumes that both clocks agree.

| Deliveries | Number | Later than 1 second |
|---|---|---|
| All: 73 balls to 50 viewers | 3,650 | |
| Replay after reconnecting: 6 missed balls to each of 10 viewers | 60 | Not timed as live balls |
| **Timed: all the others** | **3,590** | **10** |
| The first ball, bowled while viewers were still connecting | 50 of the 3,590 | At least 1, slowest 1,103 ms |
| **Live: the other 72 balls, to viewers already connected** | 3,540 of the 3,590 | **At least 1, slowest 1,161 ms** |

- **The first ball is connection setup and not a live failure.** 34 of the 50 viewers connected only after it was bowled, the last one 1,070 ms after.
- **The 59th ball is a real live delay.** It took 1,161 ms to reach its last viewer, although all 50 had been connected for more than a minute. The cause is not known.
- **The 10 late deliveries were on these two balls only.** The test did not record how they divide, so between 1 and 9 of the 3,540 live deliveries were late. One is enough: **this run did not meet the 1-second rule.** The [second](#live-link-27-december-2026-50-viewers) and [third](#live-link-27-december-2026-50-viewers-third-run) runs, on 27 December, did.
- **Typical delivery time:** median 162 ms, 99% within 339 ms. Both are for the 3,590 timed deliveries, so they include the first ball.
- **Reconnecting:** 10 viewers were cut off for 15 seconds. All got their 6 missed balls within 0.33 seconds of reconnecting.
- **Server:** CPU at most 0.05 of a core, memory at most 266 MB.

**Login limit, a separate check:** after 5 wrong logins a Mac was blocked, and a phone on another network could still try. This shows that visitors on two networks are told apart. It was not a test of the site in a mobile browser.

### Live link, 26 December 2026

Checks during and after the deployment of commit `afe0864`. The first six were made with a script and headless Chrome, which only read data. The last two were made by hand by the project lead.

| Check | Result |
|---|---|
| Page, health checks, scripts, styles, manifest, icons and service worker | All loaded, and the files are identical to the tested build |
| Live balls to one viewer | 12 in 30 seconds, none missing or repeated |
| Reconnecting after 15 seconds | All 6 missed balls within 0.4 seconds of connecting |
| One viewer during the deployment itself | 69 balls, none missing or repeated; the longest interval between consecutive balls was 2.7 seconds. |
| Service worker | Active. It keeps only the 6 files of the app, and no answer of the API came from it |
| "Speak" button | Shown in Chrome, and not shown when speech recognition was removed |
| **Offline scorecard, by hand in Chrome on one computer** | **Passed:** after "Offline" was switched on and the page reloaded, the saved scorecard appeared. Back online the live match went on |
| **Voice input, by hand in Chrome on one computer** | **Passed:** the microphone and speech recognition worked, and the spoken question appeared in the question box |

One viewer says nothing about 50, so these checks do not prove the 1-second rule. Other browsers and phones, signup, predictions, chat and the answers of Ask the match were not part of these checks.

### Live link, 26 December 2026, innings summary

Checks of the deployment of commit `a213283`, at 04:58 IST. **They were made with a script and headless Chrome, which only read data.** They are separate from the automatic tests above, and are not a check by hand.

| Check | Result |
|---|---|
| Homepage, both health checks, scripts, styles, manifest, icons and service worker | All answered, and the files are identical to the tested build |
| Live balls to one viewer | 12 in 30 seconds, none missing or repeated |
| Reconnecting after 15 seconds | All 6 missed balls within 0.4 seconds of connecting |
| One viewer from before the deployment until after it | 118 balls in about 5 minutes, none missing or repeated |
| **Two real innings summaries,** both innings of match 58 | **All six highlights and both scores were right.** They equal a separate calculation from the public ball data, and the Scorecard tab |
| The label | "AI" on both, which is right |
| The panel at the end of the match | Closed by itself after 9.0 seconds |

**What these checks do not show:**

- **The label "Template" has not been seen on the live link yet,** only in the tests.
- **The moment when the first summary appears was not seen.** The page was opened when the second innings had already begun, and the summary was there.
- "Close" and Escape were only used in the browser test and not on the live link.
- The public data does not name the second batter, so the names in the two partnerships could only be compared with the Scorecard tab.
- It was Chrome on one computer, at one window size. Safari, Firefox and real phones have not been tested.
- **These checks do not prove the 1-second rule.** One viewer says nothing about 50. The [tests with 50 viewers](#live-link-27-december-2026-50-viewers) are separate.

**One ball took 1.4 seconds, during the restart of the server.** The viewer was cut off, reconnected, and then got the ball it had missed. It was without a ball for 3.8 seconds. This is the recovery after a restart and not the normal delivery time: the other 117 balls took 0.51 seconds at most.

### Live link, 26 December 2026, redesign

Checks of the deployment of the new look at 22:09 IST: commit `010627a622abd42740eced7b5442bd8af53a16d8`, Railway deployment `841438aa-5c74-4586-990e-0792e5cf58f3`.

**With a script and headless Chrome,** which only read data and did not log in:

| Check | Result |
|---|---|
| Page and health check, asked 37 times before, during and after the switch | Always answered |
| Page, both health checks, scripts, styles, font, manifest, icons and service worker | All answered, and the files are identical to the tested build |
| Live balls to one viewer | 12 in 30 seconds, none missing or repeated, the slowest after 0.4 seconds |
| Reconnecting after 15 seconds | All 6 missed balls within 0.25 seconds of connecting |
| One viewer from before the deployment until after it | 63 balls in about 2.5 minutes, none missing or repeated. The restart cut it off once, and it was connected again after about 1 second |
| The page at 393 × 740, 841 × 352 and 1,440 × 900 pixels | The score changed with the balls, all five tabs opened, the prediction buttons stayed in place, nothing was wider than the window, and there were no errors |

**By hand by the project lead,** on the same version, later that evening:

| Check | Result |
|---|---|
| Login with a fan account | Worked |
| Sending a prediction | Worked |
| Writing in Chat on one Android phone with Chrome 159, held sideways, with its real keyboard | The box stayed visible |
| Sending one normal chat message | It appeared in the live chat |
| "Who is the top scorer?" in Ask the match | The answer was right |

**What these checks do not show:**

- **One question is not a test of Ask the match.** Our code understands this one without asking the AI, so it says nothing about the AI. The result with the real AI stays 15 of 17, not passed.
- **One normal message is not a test of the AI check.** An abusive message was not tried on this version. It was refused in the live app before the new look, and the code for chat has not changed since.
- **It was one phone and one version of Chrome.** Safari, Firefox, iPhones, other Android browsers, the installed app and screen readers have not been tested.
- Signup, the admin login, the points of a prediction, voice input, the offline scorecard and the figures of the innings summary were not part of these checks.
- **These checks do not prove the 1-second rule.** One viewer says nothing about 50.

### Live link, 27 December 2026, 50 viewers

**The second run of the 50-viewer test: every ball reached every connected viewer within 1 second, the slowest after 707 ms.** It ran once, for 3 minutes from 10:10 IST, on the deployment of commit `010627a`. The viewers were on one Mac, connected through the mobile data of a phone. The connections, the times and the way of measuring were the same as in [the first run](#live-link-25-december-2026), and the server code had not changed since then.

| | First run, 25 December | Second run, 27 December |
|---|---|---|
| Viewers connected | 50 of 50 | 50 of 50 |
| Balls | 73 | 74 |
| All deliveries | 3,650 | 3,700 |
| Missing, repeated or out of order | 0 | 0 |
| Timed deliveries | 3,590 | 3,640 |
| **Timed deliveries later than 1 second** | **10, at least 1 of them live** | **0** |
| **Slowest** | **1,161 ms** | **707 ms** |
| Average | Not recorded | 164 ms |
| Median, 95%, 99% | 162, 256, 339 ms | 169, 252, 262 ms |
| Failed connections and unexpected disconnects | 0 | 0 |
| Server, highest CPU and memory | 0.05 of a core, 266 MB | 0.02 of a core, 304 MB |

- **How it works:** 50 viewers connect 30 ms apart and never send anything. After 1 minute, 10 of them are cut off on purpose for 15 seconds and then reconnect.
- **What is timed:** the time from the moment a ball is bowled until it arrives. The balls that the 10 viewers missed are a replay, so these 60 deliveries are not timed. All 10 viewers had them within 0.31 seconds of reconnecting.
- **What was better in the second run:** it recorded every delivery with its viewer. 9 of the 3,640 were a ball bowled just before that viewer had connected, the slowest after 300 ms. The other 3,631 were live.

**What this does not show:**

- **It is not a guarantee.** All [three runs](#live-link-27-december-2026-50-viewers-third-run) were short, and the first had a late live ball. Its cause is still not known. The server was almost idle in every run, so the network is likely.
- **All viewers were on one Mac and one network.** Longer times, viewers on several networks at once and more than 50 viewers have not been tested on the live link.
- **It assumes that both clocks agree.** The clock of the Mac was checked against a time server. The clock of the server could not be checked.
- The script of the runs is not in the repository.

### Live link, 27 December 2026, 50 viewers, third run

**Every live ball reached every connected viewer within 1 second, the slowest after 770 ms.** It ran once, for 3 minutes from 13:54 IST, on the deployment of commit `ddf408f`. The viewers were on one Mac on home Wi-Fi, as the project lead confirmed. The script was the one of the second run.

| | First run, 25 December | Second run, 27 December | Third run, 27 December |
|---|---|---|---|
| Network | Probably the hotspot of an Android phone | Mobile data of a phone | Home Wi-Fi |
| Balls to 50 viewers | 73 | 74 | 73 |
| All deliveries | 3,650 | 3,700 | 3,650 |
| Missing, repeated or out of order | 0 | 0 | 0 |
| Replayed after reconnecting, not timed | 60 | 60 | 70 |
| **Live deliveries, to viewers already connected** | 3,540 | 3,631 | **3,545** |
| **Live, later than 1 second** | **At least 1** | **0** | **0** |
| **Slowest live delivery** | **1,161 ms** | **707 ms** | **770 ms** |
| Live, average | Not recorded | 164 ms | 166 ms |
| Live, median, 95%, 99% | Not recorded | 169, 252, 262 ms | 150, 296, 350 ms |
| All timed deliveries, with the first ball | 3,590 | 3,640 | 3,580 |
| Of these, later than 1 second | 10 | 0 | 3 |
| Of these, the slowest | 1,161 ms | 707 ms | 1,067 ms |
| Of these, median, 95%, 99% | 162, 256, 339 ms | 169, 252, 262 ms | 150, 297, 415 ms |
| **1-second rule for live balls** | **Not met** | **Met** | **Met** |

The first run did not record each delivery with its viewer. So its live deliveries leave out the whole first ball.

- **The 3 deliveries later than 1 second in the third run were not live.** They were the first ball, which was bowled while 35 of the 50 viewers were still connecting. These three viewers connected 1,012 to 1,058 ms after it was bowled, and had it within 9 ms of connecting. The 15 viewers who were already connected got it after 132 to 144 ms.
- **Reconnecting:** 10 viewers were cut off on purpose for about 15 seconds and missed 7 balls each. All 10 got exactly those 7 balls, in the right order, within 0.23 seconds including the time to connect.
- **Connections:** all 50 viewers were connected after 1.64 seconds, and none was disconnected unexpectedly.
- **Server:** CPU at most 0.02 of a core, memory at most 244 MB.
- **Other requests:** besides the viewers, the script made 10 small requests that only read, 2 for the match status and 8 health checks. The script of the earlier runs has the same requests.

**What the three runs do not show:**

- **They are not a guarantee.** Three tests of 3 minutes, each from one Mac on one network, cannot promise the 1-second rule under all conditions. The first run did not meet it.
- **They do not show which network is faster.** The third run had a lower median than the second, but a higher average and a slower slowest delivery.
- **The cause of the slow deliveries is not proven.** In the third run 5 live deliveries, on 4 balls, took longer than half a second. Each of these balls was that slow for only 1 or 2 of the 50 viewers. That points to single connections and not to the server.
- The times assume that the clocks of the Mac and the server agree, as in the runs before.

### Live link, 27 December 2026, Ask the match

Checks of the deployment of commit `ddf408fb9fe90168633f7c4b10dc90b1e940d01d` at 13:08 IST, Railway deployment `0ff37e17-7627-41b3-802d-2658e1e2ed93`. The only app code that changed is the part of Ask the match that reads a question. **These are checks of the live app. They are separate from [the automatic tests](#ask-the-match-27-december-2026), which ran on one Mac before it.**

**With scripts,** which only read data and did not log in:

| Check | Result |
|---|---|
| Railway | Reported success 55 seconds after the request, for this commit |
| Health check, asked 65 times before, during and after the switch | Always `{"status":"ok"}` |
| Page, scripts, styles, font, manifest, icons and service worker | All answered, and identical to the build of the version before, because the page did not change |
| One viewer from before the deployment until after it | 57 balls in about 2.3 minutes, none missing or repeated. The restart cut it off once, and it was connected again after about 1 second |
| Live balls to another viewer | 12 in 30 seconds, none missing or repeated, the slowest after 0.3 seconds |
| Reconnecting after 15 seconds | All 6 missed balls within 0.5 seconds of connecting |
| Server log until 13:15 IST | No errors after the start |

**By hand by the project lead,** on the same version, between 13:10 and 13:14 IST:

| Question, as it was typed | Answer | Result |
|---|---|---|
| "how many wickets are down" | 2 in Coastal Kings' innings | Right |
| "how is arjun vail doing" | Arjun Vale: 38 off 23 balls, 2 fours, 3 sixes, bowled by Noah Pillai | Right, and the name was corrected |
| "ely sharda wickets" | "Did you mean Eli Sharda?" | As intended |
| "what is the core? who is batting" | "Please ask one thing at a time." | As intended. "core" was a typing mistake for "score" |

**The figures were compared with the stored balls.** A separate script calculated them from the public ball data of that match, without the code that writes the answers. The figures of the first two answers were the same. So were those of two more questions from the same check: "what is the score" (Coastal Kings 148/3, Highland Hawks 40/2 after 3.2 overs) and "Eli Sharda wickets" (0).

**What these checks do not show:**

- **They say nothing about the AI.** Our code reads all of these questions without asking it. The result with the real AI stays 15 of 17, not passed, and this version has not been tested with the real AI.
- **Four questions are a small check.** The other new wording, and the 33 questions that must be refused, were tested on one Mac only.
- **"Yes" is not understood.** The project lead typed it after "Did you mean Eli Sharda?" and got a refusal. [Known limitations](#known-limitations)
- Login, predictions and chat were not repeated on this version. Their code has not changed since they were last checked. The test with 50 viewers was [repeated on it](#live-link-27-december-2026-50-viewers-third-run) later that day.

### Chat moderation with the real models, 23 December 2026

| Model, in the order they are asked | Right |
|---|---|
| `openai/gpt-oss-20b` | 20 of 20 |
| `qwen/qwen3.8-27b` | 19 of 20, missed one Tamil insult |
| `openai/gpt-oss-safeguard-20b` | 3 of 3, its limits are too low for more |

**These numbers look better than they should.** Ten messages were abusive and ten were fine, in English, Hindi and Tamil. The first run was worse: 14 and 19 of 20 for the first two models tested, partly because the free limit cut it short. We then improved the instructions using the same 20 messages, and the table shows the last run of each model. New messages could do worse.

## Where AI is used

| Feature | AI | Our code |
|---|---|---|
| Ball results, score, scorecard, leaderboard | No | Everything |
| **Commentary** | `gpt-oss-120b` wrote sentences on 23 December. **None is written while the app runs** | Picks the next approved sentence for the result and puts in the names |
| **Innings summary** | `gpt-oss-120b` wrote sentences on 26 December, and a person corrected 3 of the 13 in use. **None is written when an innings ends** | Works out the highlights and every figure, picks the sentences and puts the facts in |
| **Ask the match** | `gpt-oss-120b` picks one of the meanings our code found, only when a question is unclear | Reads the question, refuses, calculates every figure and writes the answer |
| **Chat moderation** | `gpt-oss-20b`, then `qwen3.8-27b`, then `gpt-oss-safeguard-20b`, for every new message | Word list, rate limit, and refusing when no model answers |

**Why commentary is not written for each ball:** the match has about 35,000 balls a day, and the free plan allows 100 requests a day. So the AI wrote 4,374 lines ahead of play, our code rejected those with provable errors, and a person read a selection and approved 180. The page says once, above the balls, that AI wrote the sentences. Only a line from a template is marked, with "Template".

**Ask the match with the real AI, 24 December:** 17 questions, one run, 15 right.

| Group | Right | Needed |
|---|---|---|
| How the match stands | 8 of 8 | 7 |
| Best player | 5 of 5 | 4 |
| Not in the data | **2 of 4** | 3 |

Every group had to reach its mark, so the test was **not passed**. The AI answered "How much is the match?" with the score and "What is the match on?" with a summary. Our code now refuses both without asking the AI. That was checked with a fake AI only.

**One real question came later,** on 25 December in a local check: "How are the Hawks doing?" The AI picked the right meaning, and our code's figures matched the database. One question is not a second test, so the result stays 15 of 17.

### Innings summary

**On the live link since 26 December 2026, and [checked there](#live-link-26-december-2026-innings-summary) with a script, in Chrome on one computer.** When an innings ends, the page shows its score, overs, run rate and three highlights. This one was on the live link that day, after Coastal Kings had made 128/5:

> 1. Arjun Vale contributed 37 runs from 32 balls, the most of any batter.
> 2. With 2/35 in 4 overs, Zane Iyer led the bowling.
> 3. Arjun Vale and Rohan Pike put on 48 runs off 38 balls, the top partnership.

- **Where it is.** The summary of the first innings stands above the balls in the "Ball by ball" tab while the second innings is played. At the end of a match a panel shows the result and the highlights for 9 seconds, also over the start of the next match. "Close" or Escape removes it sooner. The panel stands in the place of the score.
- **Every figure is calculated by our own code from the stored balls,** and most by the functions that the Scorecard tab uses. No AI calculates anything.

**The highlights.** The first three that exist are shown, always in this order:

| | Highlight | Exists when |
|---|---|---|
| 1 | Top score | A batter has a run |
| 2 | Best bowling | A bowler has a wicket |
| 3 | Most wickets in an over | An over had two or more |
| 4 | Maiden overs | A bowler has one |
| 5 | Biggest partnership | A pair added a run |
| 6 | Most runs in an over | An over had a run |

When one does not exist, the next one takes its place, so the same balls always give the same three. After these six come "Fours and sixes" and "Dot balls", which always exist. They have no approved sentence, and were not needed in 20,000 simulated innings.

**The words**

- **They were written ahead of play and are reused.** Groq's `openai/gpt-oss-120b` wrote sentences with gaps, such as `{batter} led the batting with {runs} from {balls}.`, in two requests on 26 December. A person reviewed them and approved 13.
- **Not all of them are untouched AI output.** 10 are the model's exact words. A person corrected the other 3, and [ARCHITECTURE.md](ARCHITECTURE.md#innings-summary) shows both versions.
- **No request goes to Groq when an innings ends.** Our code puts the facts into the gaps. The number of the match and the innings decide which sentence is used, so everybody reads the same words, also after a refresh.
- **"AI" or "Template".** The page says "AI" only when all three highlights use sentences from this approved list, and the 3 corrected ones count as well. Otherwise it says "Template".
- **Not every innings gets the label "AI".** When players, pairs or overs are equal, or a highlight has no approved sentence, our own plain text is shown. In 20,000 simulated innings 89% would say "AI" and 11% "Template".

**Limits:** four of the six highlights have only one sentence, so the wording repeats. It is tested in Chrome on one computer only. Safari, Firefox, real phones and screen readers have not been tested.

### Voice input

**On the live link since 26 December 2026, and checked there by hand with a real microphone, in Chrome on one computer.** When the browser has speech recognition, the Ask tab shows a "Speak" button.

- **Speaking never sends a question.** The words are added to the question box as text. You read them, change them if needed, and press Ask yourself.
- **The browser turns speech into text, and may send your voice to an outside speech service.** Chrome normally does. The page says this beside the button. Our app does not receive, record or store audio.
- **It listens for English, one phrase each time you press "Speak".** You have to allow the microphone.
- **Tried with a real microphone in Chrome on one computer only.** Safari, Firefox, Edge and phones have not been tested. Without speech recognition there is no button, and typing works as before.
- **A misheard player name can be refused or asked back.** Ask the match corrects it only when the other half of the full name is right.

## Project Ownership and Development Contribution

**Project Lead and Primary Developer: Mithran K M**

I led Krikbuzz Live from the first analysis of the problem to implementation and release preparation. I was responsible for the overall engineering direction, the technical decisions, the validation and the final outcome. My responsibilities included:

- Defining the project concept, objectives, requirements and feature priorities.
- Making the architecture and technology-stack decisions.
- Planning the frontend, backend, database, REST API and WebSocket architecture.
- Directing development across authentication, live scoring, predictions, chat, AI commentary, Ask the match and the scorecard.
- Reviewing technical decisions and challenging implementation approaches.
- Identifying technical risks, and investigating performance, reliability and security issues.
- Reviewing test results, investigating failures and deciding whether changes were acceptable.
- Deciding about AI usage, data accuracy, security, performance and limited resources.
- Reviewing and understanding the implementation.
- Maintaining the documentation and preparing the project for evaluation.

**This project was built with AI assistance, and I did not write every line by hand.** Claude Code wrote and changed code under my direction, and every commit names it as co-author. The AI tools assisted my work. They did not own the project or make its final engineering decisions.

| Who | Role | Did |
|---|---|---|
| **Mithran K M** | Project Lead and Primary Developer | Product ownership and requirements, architecture and engineering decisions, implementation direction, code and test review, technical validation and release decisions |
| **Claude Code** (Opus 5.6) | Primary coding and repository-execution assistant | Implementation, debugging, testing, code changes and Railway setup, under my direction |
| **ChatGPT** (GPT-6) | Adviser | Planning and architecture discussions, independent engineering reviews, design and security analysis, test strategy, debugging and deployment guidance, documentation review, implementation prompts and release planning |
| **Groq models** | Part of the product | Commentary sentences, sentences for the innings summary, chat moderation, and sorting unclear questions in Ask the match |

## AI usage log

| Date | Tool | Used for |
|---|---|---|
| 21 to 25 Dec 2026 | ChatGPT (GPT-6) | Planning and architecture discussions, engineering and security reviews, test strategy, debugging and deployment guidance, preparing implementation prompts for Claude Code, documentation review and release planning. **It did not directly change repository files, or run the project's tests, commits or deployments** |
| 22 to 23 Dec 2026 | Claude Code (Opus 5.6) | Architecture planning, server, web page and tests |
| 23 Dec 2026 | Groq, `gpt-oss-120b` | Wrote the commentary sentences |
| 23 Dec 2026 | Groq, `gpt-oss-20b` and `qwen3.8-27b` | Tried for commentary. None of their sentences are used |
| 23 Dec 2026 | Groq, the three chat models | Tested on 20 messages |
| 24 Dec 2026 | Claude Code (Opus 5.6) | Fairer replays, commentary catalogue, Ask the match, visitor limits |
| 24 Dec 2026 | Groq, `gpt-oss-120b` | The test of 17 questions |
| 25 Dec 2026 | Claude Code (Opus 5.6) | Scorecard tab, change to the next match, signup limit, documentation |
| 25 Dec 2026 | Groq, `gpt-oss-20b` and `gpt-oss-120b` | Three real requests in a local check: two chat messages and one question |
| 25 Dec 2026 | Claude Code (Opus 5.6) | Railway setup and checks of the live link |
| 26 Dec 2026 | Claude Code (Opus 5.6) | Documentation after the deployment, voice input for Ask the match, the offline scorecard, and the deployment and live checks of both. Then the innings summary: calculation, page, checks of the sentences, tests, deployment and live checks |
| 26 Dec 2026 | Claude Code (Opus 5.6) | The new look of the page, Scoreboard End: design, code, tests and documentation. Then the writing view for a phone held sideways, and the deployment and live checks. Mithran K M chose and approved the look, tested the writing view on an Android phone, and checked the live app by hand |
| 26 Dec 2026 | Groq, `gpt-oss-120b` | Two requests for the sentences of the innings summary, without any match data. A person approved 13 and corrected 3 of these |
| 26 Dec 2026 | Groq, chat moderation | Live Groq-assisted chat moderation testing in the live app, with a fan account for evaluators. 13 messages were tried: 12 were posted, and 1 abusive message was refused with a warning and not posted. These are messages and not requests to Groq: our word list can refuse a message without asking the AI, and one message can need more than one request |
| 26 Dec 2026 | ChatGPT (GPT-6) | Documentation review, deployment verification planning, engineering review and submission preparation. As before, it did not directly change repository files, or run the project's tests, commits or deployments |
| 27 Dec 2026 | Claude Code (Opus 5.6) | The second and third tests with 50 viewers on the live link, each approved by Mithran K M, and documentation |
| 27 Dec 2026 | Claude Code (Opus 5.6) | More ways to ask in Ask the match: code, tests, the list of 243 questions and documentation. Then the deployment and its live checks with scripts. Mithran K M approved the plan, the limits of the change and the deployment, and checked four questions by hand on the live link. The tests sent no request to Groq |
| 27 Dec 2026 | ChatGPT (GPT-6) | Reviewed the second 50-viewer mobile-hotspot test results, assessed the one-second delivery claim, helped prepare documentation-update instructions, and advised not to rerun the already successful admin verification. No repository code was generated or changed by ChatGPT. |

## Known limitations

- **The 1-second rule is not guaranteed on the live link.** In the first of three tests with 50 viewers [one live ball was late](#live-link-25-december-2026). In the [second](#live-link-27-december-2026-50-viewers) and [third](#live-link-27-december-2026-50-viewers-third-run) every live ball reached the connected viewers within 0.71 and 0.77 seconds. Each ran for only 3 minutes, from one Mac on one network.
- **The new look has had only a short check by hand on the live link,** and on one phone with one version of Chrome. [What that does not show](#live-link-26-december-2026-redesign)
- **AI limits of the free plan:** Groq allows 100 requests a day for each model. Chat uses three models and stops when none of them can answer. For unclear questions our own limit is 90 a day, and after that they get a partial answer.
- **Commentary repeats:** 41% of balls use a sentence that was already used in the same match, measured in 1,500 simulated matches.
- **Ask the match is strict.** It refuses fair questions in unusual words or with a typing mistake in an ordinary word, such as "teh", and understands English only.
- **"Did you mean ...?" cannot be answered with "yes".** Every question is read on its own, so "yes" is refused. Ask the whole question again with the suggested name, such as "Eli Sharda wickets".
- **Ask the match can still answer only one of two questions.** It notices two questions when both start with a question word, such as "what" or "who". "Score? Who is the top scorer?" gets only the top scorer.
- **Ask the match can correct a name wrongly.** "Eli Sharma" is answered as Eli Sharda, and an ordinary word can be taken for a surname: "Ravi long" is read as Ravi Lang. The answer shows the full name, so the reader can notice it.
- **A finished scorecard can be read for only about 2.3 seconds,** until the next match starts. The innings summary keeps the result and three highlights on the screen for 9 seconds. Older matches have no screen.
- **The innings summary has few sentences,** and only one for four of its six highlights. Equal players or overs, and highlights without an approved sentence, get plain text and the label "Template". It is [tested in Chrome on one computer only](#innings-summary).
- **Signup is limited to 100 attempts an hour from one visitor address,** and refused attempts count too. This is not a limit for each person: visitors who share a public address share the 100. The count is in the memory of one server, so a restart forgets it and a second server would count separately. It slows down a script on one address, and does not stop an attack from many.
- **Changing the email gets around the login limit.** The 5 wrong logins in 15 minutes are counted for each email and address together. So the limit holds for one account, but a script on one address can go on with other emails. Every attempt needs a slow password check, so very many at once slow down logins and the loading of the page. Measured in three local runs on 27 December, the page took about 3.1 seconds to load instead of a few milliseconds. Balls and match data were not slower. This is not fixed yet.
- **There is no email check and no password reset,** and reading data has no limit.
- **One server.** With two, chat messages would reach only the viewers of one of them, and limits would be counted separately.
- **Chat messages and unclear questions are sent to Groq.**
- **Voice input may send your voice to an outside speech service,** which the browser chooses. It is [tested in Chrome on one computer only](#voice-input).
- **The offline scorecard can be several balls old,** and is only there after one visit with a connection. It is [tested in Chrome on one computer only](#offline-scorecard).

[ARCHITECTURE.md](ARCHITECTURE.md#16-trade-offs-and-known-limits) has the reasons, and what would break first with 100,000 fans.

## What comes next

1. Repeat the 50-viewer test on the live link for longer, and with viewers on several networks at once.
2. Only when that is stable: G1, two servers that share chat through Redis.
