import { useState } from 'react';
import { describe, isWicket, type LiveBall } from '../../shared/cricket.ts';
import { Account, LoginDialog } from './Account.tsx';
import { Ask, type Asked } from './Ask.tsx';
import { Chat } from './Chat.tsx';
import type { Feed, Status } from './feed.ts';
import { Leaderboard } from './Leaderboard.tsx';
import { Predict } from './Predict.tsx';
import { load, useSaving } from './saved.ts';
import { Figures, Scorecard } from './Scorecard.tsx';
import { InningsCard, Summary } from './Summary.tsx';
import { Tabs } from './Tabs.tsx';
import { useFeed } from './useFeed.ts';
import { badge, byOver, kind, overs, scoreboard, teamName } from './view.ts';

const STATUS: Record<Status, string> = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting' };

export function App() {
  const { balls, status, board, chat } = useFeed();
  useSaving(balls, status);
  return (
    <>
      <header className="top">
        <h1>Krikbuzz Live</h1>
        <p className={`status ${status}`} role="status">{STATUS[status]}</p>
        <Account />
      </header>
      <LoginDialog />
      <main>
        {status === 'reconnecting' && balls.length > 0 && <p className="notice">Connection lost. This is the match as it was on <When at={balls.at(-1)!.at} />. Reconnecting, and any missed balls will be filled in.</p>}
        {balls.length ? <Match balls={balls} board={board} chat={chat} /> : status === 'reconnecting' ? <Offline /> : <Waiting status={status} />}
      </main>
    </>
  );
}

const When = ({ at }: { at: number }) => <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' })}</time>;

/** The page was opened without a connection. */
function Offline() {
  const [saved] = useState(load);
  if (!saved) return <p className="notice">The match cannot be reached right now. Trying again. No scorecard is saved on this device yet: open the match once while you are online, and it will be here offline.</p>;
  return (
    <>
      <p className="notice"><strong>Saved scorecard, not live.</strong> Last updated on <When at={saved.at} />. Any balls bowled since then are missing. Trying to reach the match.</p>
      <section className="saved" aria-label="Saved scorecard"><Figures {...saved} saved /></section>
    </>
  );
}

const Waiting = ({ status }: { status: Status }) => (
  <section className="board" aria-busy={status === 'connecting'}>
    <p className="team">Coastal Kings v Highland Hawks</p>
    <p className="score dim">–/–</p>
    <p>{status === 'connecting' ? 'Loading the match' : 'Waiting for the next ball'}</p>
  </section>
);

function Match({ balls, board, chat }: Omit<Feed, 'status'>) {
  const s = scoreboard(balls);
  const [asked, setAsked] = useState<Asked[]>([]); // the newest 20 answers
  return (
    <>
      <section className="board" aria-label="Scoreboard">
        {s.firstInnings && <p className="earlier">{teamName(1)} {s.firstInnings.score}/{s.firstInnings.wickets}</p>}
        <p className="team">{teamName(s.latest.innings)}</p>
        <p className="score">{s.latest.score}<span>/{s.latest.wickets}</span></p>
        <p className="figures">
          <span>{overs(s.latest)} overs</span>
          <span>Run rate {s.runRate}</span>
          {s.target !== null && <span>Target {s.target}</span>}
        </p>
        {s.chase && <p className="chase">{s.chase}</p>}
        <div className="over">
          <span>This over</span>
          <ol>{s.over.map((b) => <li key={b.seq}><Badge ball={b} /></li>)}</ol>
        </div>
      </section>

      <section className="now" aria-label="Latest ball">
        <p className="players">{s.latest.bowler} to {s.latest.batter}</p>
        <p className="line">{s.latest.text}</p>
        <Source ball={s.latest} />
      </section>
      <Announcer ball={s.latest} />

      <Predict balls={balls} />
      <Summary balls={balls} />
      <Tabs label="More about the match" panels={[['Ball by ball', <><InningsCard balls={balls} /><Balls balls={balls} /></>], ['Scorecard', <Scorecard balls={balls} />], ['Leaderboard', <Leaderboard board={board} />], ['Ask', <Ask asked={asked} onAnswer={(a) => setAsked((old) => [{ ...a, id: (old[0]?.id ?? 0) + 1 }, ...old].slice(0, 20))} />], ['Chat', <Chat messages={chat} />]]} />
    </>
  );
}

const Balls = ({ balls }: { balls: LiveBall[] }) => (
  <div className="feed">
    {byOver(balls).map((o) => (
      <section key={o.key} aria-label={`${teamName(o.innings)}, over ${o.over}`}>
        <h2><span>Over {o.over}</span> <span>{teamName(o.innings)}</span> <span>{o.runs} {o.runs === 1 ? 'run' : 'runs'}</span></h2>
        <ol>
          {o.balls.map((b) => (
            <li key={b.seq}>
              <span className="count">{b.over - 1}.{b.ball}</span>
              <Badge ball={b} />
              <p>{b.text} <Source ball={b} /></p>
            </li>
          ))}
        </ol>
      </section>
    ))}
  </div>
);

const Badge = ({ ball }: { ball: LiveBall }) => (
  <span className={`badge ${kind(ball)}`}><span aria-hidden="true">{badge(ball)}</span><span className="sr">{describe(ball.result)}</span></span>
);

/** Says honestly where the line came from. */
const Source = ({ ball }: { ball: LiveBall }) => <span className="source">{ball.ai ? 'AI' : 'Template'}</span>;

/** Reads out only the big moments. A ball every 2.4 seconds would never let a screen reader finish. */
function Announcer({ ball }: { ball: LiveBall }) {
  const big = isWicket(ball.result) || kind(ball) === 'boundary' || ball.ball === 6;
  return <p className="sr" aria-live="polite">{big ? `${ball.text} ${teamName(ball.innings)} ${ball.score} for ${ball.wickets}.` : ''}</p>;
}
