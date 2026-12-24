# Design notes

## Ask the match

```
question ─► limits ─► one read of the match ─► understand() ─► one meaning ───────────► answer() ─► {"answer"}
                                                  │              ▲
                                                  ├─ several ─► choose() ─► AI picks one ─┘
                                                  │                 └─ no usable reply ─► partial answer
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

**The price of that.** Fair questions in unusual words are refused, and the AI does less than it could. The list is easy to extend.
This was chosen because a refusal is better than a confident answer to another question.

### Supported questions

| Type | Example |
|---|---|
| `score` | What is the score? How many runs do Hawks need? Who won? What was the score after 5 overs? |
| `at_crease` | Who is batting? Who is bowling? |
| `over` | What happened in over 5? In the last 3 overs? |
| `ball` | What happened on ball 5.3? On the last ball? |
| `wickets` | Who got out? How did the last wicket fall? |
| `top` | Who is the top scorer? Top 3 scorers? Hawks' best bowler? Who hit the most sixes in the last 5 overs? |
| `player` | How is Kabir Stone doing? Vale v Stone |
| `count` | Runs, fours, sixes, boundaries, dot balls, wickets, extras, wides, no-balls, byes or leg byes, for the match, an innings, some overs, a batter, a bowler, or a batter against a bowler |
| `partnership` | Current partnership? Biggest partnership? |
| `summary` | Summarise the first innings |
| `cannot_answer` | Only for the AI, when none of the meanings fits |

### Not supported, and refused

- Other matches, earlier matches, teams, tournaments and years. Only the match on the screen is covered.
- Fielders and catchers, ball speed, shots, weather, pitch, toss, captains: they are not recorded.
- Reasons, predictions and opinions.
- Two questions in one, "he" or "they", and questions in languages other than English.
- Unclear or misspelled player names. It asks "Did you mean ...?" and never answers for somebody else.
- Phases such as "powerplay" and milestones such as "century".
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

**Not checked yet:** the header on a real Railway link. Railway says these details may change.
