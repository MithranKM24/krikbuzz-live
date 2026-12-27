# Design notes

## Ask the match

```text
question ─► limits ─► one read of the match ─► understand() ─► one meaning ───────────► answer() ─► {"answer"}
                                                  │              ▲
                                                  ├─ several ─► choose() ─► AI picks one ─┘
                                                  │                 └─ no usable reply ─► partial answer
                                                  ├─ taken or lost, bowled or faced ─► asks back, without AI
                                                  └─ none ─► refusal
```

| Step | File | What it does |
|---|---|---|
| `understand()` | `server/src/modules/ask/question.ts` | Finds what a question can mean. No AI, no database |
| `choose()` | `server/src/modules/ask/choose.ts` | Asks the AI to pick one of those meanings. The only use of AI |
| `answer()` | `server/src/modules/ask/answer.ts` | Works out the figures and writes the sentence |
| `scorecard()` | `shared/scorecard.ts` | Batting, bowling, extras and partnerships from stored balls |

**Why code reads the question first.** An AI that reads "Who scored most for India against Australia?" can return "top scorer" and
forget the rest. So every word must be on a list, and every name, number and over must end up in the meaning. One unknown word
means a refusal. The AI's reply must be equal to a meaning our code offered, otherwise it is thrown away.

**Common words are not enough.** "How much is the match?" has only words we know, and is not about the match. So a question must show that
it asks how things stand: "how are the Hawks doing", "what is happening", "tell me about the match". Without that it is refused, and no
meaning is offered that the AI could choose. Prices, TV channels and the rules of cricket get a refusal that says so. The same goes for cricket
words in their everyday meaning, such as who "made" the game. The AI is now asked in two cases only: how the match or a team is doing, and
who the best player is.

**Some questions only the person asking can settle.** "Wickets for Hawks" can be wickets taken or lost, and "dots by Sharda" can be bowled
or faced. The answer then asks which one is meant. No figure is given and the AI is not asked, because it could only guess.

**The price of that.** Fair questions in unusual words are refused, and the AI does less than it could. The list is easy to extend.
This was chosen because a refusal is better than a confident answer to another question.

**Other words for the same question.** Whole phrases are replaced by words the code already knows: "wickets down" becomes "wickets fallen", and "came off the
last over" becomes "in the last over". They are whole phrases because a single word that is skipped could hide a condition. Everything after that step
is the same as for the plain question.

**Misspelled names.** A name is corrected without asking only if all of this is true. Otherwise the app asks "Did you mean ...?" or refuses.

- The other half of the full name is exactly right. No two players share a name, so it can only be one person.
- The wrong half has the same first letter and is close: one letter wrong, two letters swapped, or only the vowels different.
- The right spelling has more than three letters. In "Eli" one letter is too much, so "Ely Sharda" is asked back.
- The wrong half is no word we know, and no other player's name. "Rohan Stone" is nobody, because both halves are right.

The price: "Eli Sharma" is answered as Eli Sharda, and "Ravi long" is read as Ravi Lang. The answer always shows the full name.

**"Did you mean ...?" cannot be answered with "yes".** Nothing is remembered from one question to the next, so "yes" is refused like any other word that
is not a question about the match. The whole question has to be asked again with the suggested name.

**Several questions in one.** Parts that start with a question word are read one by one. If all have the same meaning, or if there are two and each
asks how one player is doing, one answer covers them. Otherwise the app says "Please ask one thing at a time." **Not noticed:** parts without a
question word. "Score? Who is the top scorer?" gets only the top scorer.

### Supported questions

| Type | Example |
|---|---|
| `score` | What is the score? How many runs do Hawks need? Who won? What was the score after 5 overs? |
| `at_crease` | Who is batting? Who is bowling? Who is still in? |
| `over` | What happened in over 5? In the last 3 overs? |
| `ball` | What happened on ball 5.3? On the last ball? |
| `wickets` | Who got out? How did the last wicket fall? |
| `top` | Who is the top scorer? Top 3 scorers? Hawks' best bowler? Who hit the most sixes in the last 5 overs? |
| `player` | How is Kabir Stone doing? Vale v Stone |
| `count` | Runs, fours, sixes, boundaries, dot balls, wickets, extras, wides, no-balls, byes or leg byes, for the match, an innings, some overs, a batter, a bowler, or a batter against a bowler |
| `partnership` | Current partnership? Biggest partnership? |
| `summary` | Summarise the first innings |
| `innings` | Which innings is it? How many innings are there? |
| `teams` | What are the teams? |
| `squads` | Who are the players? Who is in the Hawks team? |
| `cannot_answer` | Only for the AI, when none of the meanings fits |

### Not supported, and refused

- Anything outside the match on the screen: other and earlier matches, teams and players that are not in it, tournaments and years.
  **The two teams of this match and their players are supported**, see `teams`, `squads` and `player` above.
- Fielders and catchers, ball speed, shots, weather, pitch, toss, captains: they are not recorded.
- Reasons, predictions, opinions and awards, and where or at what time the match is played.
- Prices, tickets, TV channels, streaming, and the rules of cricket.
- The name of the match, and who a team plays against. The match knows these, but no answer is written yet.
- Two questions in one with different answers, "he" or "they", and questions in languages other than English.
- Unclear player names, and misspelled ones that do not meet the rules above.
- Phases such as "powerplay" and milestones such as "century".
- How wickets fell, as in "How many wickets were bowled?".
- Rankings by economy or strike rate, the most runs *conceded*, a ranking against one player, counting players instead of events,
  and byes or leg byes for one player.

### What the figures mean

They follow the simulator, which is simpler than real cricket.

- **Dot ball:** a legal ball with no run. A wicket is one. Wides, no-balls, byes and leg byes are not.
- Wides, no-balls, byes and leg byes are always one run. A no-ball counts as a ball faced, a wide does not.
- Byes and leg byes are not charged to the bowler. A run out is not the bowler's wicket. The striker is always the one out.
- Partnerships include extras. Players who are equal are all named.
- "Last over" is the last finished one. "Last 3 overs" includes the one being bowled, and the answer says which overs they are.
- A question that names a player is about the innings that player bats or bowls in, also when that innings is over.

### Limits

| Limit | Value |
|---|---|
| Question | 200 characters |
| Questions, for one address or one logged-in user | 300 or 60 a minute |
| AI requests at the same time | 3. The others get the partial answer at once and do not wait |
| AI requests in all | 8 a minute and 90 a day. Groq allows 10 and 100 |
| AI requests, for one address or one logged-in user | 45 or 20 a day. After that, clear questions still work |
| AI timeout | 4 seconds, and never a second try |
| After a 429 from Groq | Nobody asks before the time Groq gave. After another failure, 10 seconds |
| Saved AI choices | 1,000, by match, last ball, language and question with its punctuation. Failures are not saved |

- The last ball is part of the saved choice's name, so an unclear question is asked again after each ball. That uses more of the
  AI budget than saving by question alone, although the meaning of a question does not depend on the ball.
- Limits are counted in the memory of one server. A restart forgets them, and then Groq's own 429 is what stops requests.
- The database connection is given back before the AI is asked. The answer describes the match at the moment of that read.

### Test with the real AI, 24 Dec 2026: not passed

One run with `gpt-oss-120b`: 17 requests, no second tries. The pass marks were fixed before it and every group had to reach its own.

| Group | Right | Needed | |
|---|---|---|---|
| A. How the match stands | 8 of 8 | 7 | Pass |
| B. Best player | 5 of 5 | 4 | Pass |
| D2. Not in the data | **2 of 4** | 3 | **Fail** |
| **All AI replies** | **15 of 17** | every group | **Not passed** |

- It took "How much is the match?" for the score and "What is the match on?" for a summary. It never made up a figure.
- For "best player" it always chose the most runs, never the bowling.
- Median reply 555 ms, slowest 788 ms. 6,107 tokens in all.

**What changed after it:** our code now refuses all four D2 questions, so the AI is not asked. The 17 replies are kept as a test in
`tests/ask.test.ts`. The changed code has been tested with a fake AI.

**One real question later:** on 25 December "How are the Hawks doing?" was answered correctly. That was a single check and not a formal test.
**The only formal test with the real AI is still the one above: 15 of 17, not passed.**
Seventeen questions show that a problem exists, not how often it happens.

**On 27 December** our code learned more ways to ask. The instructions to the AI did not change, and it was tested with a fake AI only.
[README.md](README.md#ask-the-match-27-december-2026) has the results of 243 questions before and after. The change has been on the live link since
that day. Four questions asked there by hand got the right answer, all without the AI, so they are not a test of it. [Live checks](README.md#live-link-27-december-2026-ask-the-match)

## Who a visitor is

`server/src/visitor.ts` gives one name for each visitor. Failed logins, WebSocket connections and questions all use it.

- **On Railway**, which is recognised by `RAILWAY_ENVIRONMENT_ID`, it is `X-Real-IP`. Railway's public edge replaces what a visitor
  sends in that header. `X-Forwarded-For` is not used, because its last entry can be a CDN that many visitors share.
- **Trust boundary:** other services in the same Railway environment reach the app without the edge and could send any header.
  The app does not believe `X-Real-IP` when the host is `*.railway.internal` or a plain address. That catches mistakes and not
  attacks, because `Host` can be faked too. So only services we trust may run in that environment. Today it is this app and PostgreSQL.
- **Everywhere else**, headers prove nothing and the address of the connection counts.
- IPv4 written as IPv6 is the same visitor. IPv6 addresses are grouped by /64, because one home has that many.
- If the header is missing or wrong on Railway, visitors share the address of the proxy, and the server says so once in its log.

**Checked on the live link:** visitors on two networks are told apart. **Not checked:** a visitor who sends a false `X-Real-IP`.
Railway says these details may change.

## Scorecard

The Scorecard tab needs no endpoint of its own. The page already has every ball of the match, and `shared/scorecard.ts` works out the
figures for both the tab and Ask the match, so the two cannot disagree.

A ball sent to the page does not say who was at the other end. `bothInnings()` in `web/src/view.ts` plays the results again with the
simulator's own rules, which gives the same balls the server saved. A test compares them over 300 matches.

- **Maiden:** six legal balls by one bowler with nothing charged to the bowler. Byes and leg byes do not spoil one. An unfinished over is never one.
- A batter who is out is shown with how and the bowler. Fielders are not recorded, so none is named.
- A new batter is shown from the moment the last one is out.
- **A finished match can be read only until the next one starts, about 2.3 seconds later.** The page keeps one match at a time, so the first ball
  of the next match replaces the scoreboard, the balls and the scorecard. Only the panel of the innings summary stays longer: it shows the
  result and three highlights for 9 seconds, also over the start of the next match. "Close" or Escape removes it sooner.

## The page: Scoreboard End

**Live since 26 December 2026** at <https://krikbuzz-live-app-production.up.railway.app>, first with commit `010627a`. The live app now runs
`ddf408f`, which did not change the page. [README.md](README.md#live-link-26-december-2026-redesign) says what was checked there and what was not.
Nothing changed for the new look in the server, the API, the rules of the match or the database.

The board at the top belongs to the team that is batting, blue for the Coastal Kings and russet for the Highland Hawks. What people read
stands on a plain background below it.

| Window | Layout |
|---|---|
| Phone held upright | One column. The five tabs are one bar at the bottom |
| Phone on its side, tablet | The score on the left, predictions and the chart on the right |
| From 1,200 pixels wide | Two groups of tabs: the match, and Leaderboard, Ask and Chat |
| From 1,600 pixels wide | Three columns, because the scorecard has its own |

**New on the board:** a chart of the runs in each over, the required rate, the partnership, and how long a prediction is still open. All of it is worked out in the page
from the same balls.

**Four things work differently,** compared with the look before it:

| | Before | Scoreboard End |
|---|---|---|
| End of a match | A panel floats over the page for 9 seconds | The same panel stands in the place of the score for 9 seconds. It never covers the prediction buttons |
| AI commentary | A label "AI" beside every ball | One line above the balls: "AI wrote these commentary sentences before the match. Our code picks one that fits each ball." A ball with other words still says "Template" |
| Voice input | A microphone emoji | A drawn microphone |
| Wide window | One list of five tabs | Two groups |

**Rules that the page follows**

- **The prediction buttons never move when a ball arrives.** Every line of the board has its own place, also when it is empty.
- **"Closes after 5 balls" is a promise.** When ten wickets or a won chase could end the innings sooner, it says "within 5 balls". Wides and no-balls are not counted, as in "Need 7 from 6 balls".
- **The chart shows the runs in each over** on the scale of the three ranges that fans choose from. A red dot is a wicket, and in a chase a white line is the first innings.
  A bar ends at 18 runs, and an over with more shows its number.
- **No sentence at the end of a match is hidden.** The panel cannot grow without covering the buttons, so a long text gets smaller letters.
- The page is quiet: the only movement is a number that turns when it changes, and none when the visitor's device asks for less motion.

### Writing on a phone held sideways

The keyboard leaves very little room there: about 40 pixels on the phone we measured, and about 110 in full screen. So a tap on the box in Ask or Chat
opens a small view with nothing but the box, its button and "Close", in full screen where the browser allows it.

- It stands at the very top, because Chrome shows for about 4 seconds, just above the keyboard, how to leave full screen.
- The buttons keep their place when Chrome makes the page narrower during a tap. Otherwise a tap on "Send" could hit "Close".
- After sending, "Close" or a tap beside the box, the page is back where it was. Only sending clears the text. Turned upright, the phone shows the
  ordinary page, and the person can go on writing.
- Without full screen the view stands at the top too, and says "If the keyboard hides this field, turn the phone upright."

**Tried on one Android phone with Chrome 159:** Ask and Chat on a test page with a made-up server, and Chat also on the live link. iPhones, other Android browsers
and the installed app have not been tested. On phones with a lower screen, Chrome's notice can cover part of the box while it is shown.

### Font and files

**Font:** Sofia Sans Extra Condensed for headings and numbers, under the SIL Open Font License 1.1. The licence is in `web/public/fonts`. The file has only the
characters of plain English, 30 kB, and comes from our own server. No package was added.

**Files,** all in `web/src`: `Scoreboard.tsx` (score, batters, newest ball), `Overs.tsx` (chart), `Feed.tsx` (ball by ball), `Tabs.tsx`, `Summary.tsx`, `App.tsx` (writing view), `icons.tsx` and `style.css`.
What the page says is worked out in `view.ts`, without React.

[README.md](README.md#redesign-26-december-2026) has the test results.
