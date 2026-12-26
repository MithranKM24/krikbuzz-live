import { useEffect, useState } from 'react';
import type { LiveBall } from '../../shared/cricket.ts';
import { Account, LoginDialog } from './Account.tsx';
import { Ask, type Asked } from './Ask.tsx';
import { Chat } from './Chat.tsx';
import type { Feed, Status } from './feed.ts';
import { Balls } from './Feed.tsx';
import { Crest, Mark } from './icons.tsx';
import { Leaderboard } from './Leaderboard.tsx';
import { Predict } from './Predict.tsx';
import { load, useSaving } from './saved.ts';
import { Figures, Scorecard } from './Scorecard.tsx';
import { Announcer, Latest, Scoreboard } from './Scoreboard.tsx';
import { InningsCard, Summary } from './Summary.tsx';
import { Always, Tabs, type Panel } from './Tabs.tsx';
import { useFeed } from './useFeed.ts';
import { useMedia } from './useMedia.ts';
import { nick, overs, scoreboard, teamName } from './view.ts';

const STATUS: Record<Status, string> = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting' };
/** The colour of the header, which phones also use around the page. The same as --plate in style.css. */
const PLATE = ['#062540', '#471806'];

export function App() {
  const { balls, status, board, chat } = useFeed();
  useSaving(balls, status);
  const [ended, setEnded] = useState(false); // the match summary stands where the score was
  const batting = balls.at(-1)?.innings ?? 1;
  useEffect(() => document.querySelector('meta[name=theme-color]')?.setAttribute('content', PLATE[batting - 1]!), [batting]);
  return (
    <div className={ended ? 'app ended' : 'app'} data-batting={batting}>
      <Top balls={balls} status={status} />
      <LoginDialog />
      <main>
        {balls.length ? <Match balls={balls} status={status} board={board} chat={chat} onFinal={setEnded} /> : status === 'reconnecting' ? <Offline /> : <Waiting status={status} />}
      </main>
    </div>
  );
}

/** Always in the window. Once the scoreboard is not, the score stands here instead of the name of the app. */
function Top({ balls, status }: { balls: LiveBall[]; status: Status }) {
  const [away, setAway] = useState(false);
  const playing = balls.length > 0;
  useEffect(() => {
    if (!playing) return setAway(false);
    const look = new IntersectionObserver(([score]) => setAway(!score!.isIntersecting), { rootMargin: '-64px 0px 0px' });
    look.observe(document.querySelector('.board .score')!);
    return () => look.disconnect();
  }, [playing]);
  const s = playing ? scoreboard(balls) : null;
  return (
    <header className={away ? 'top away' : 'top'}>
      <h1><Mark /><span>Krikbuzz Live</span></h1>
      {s && <p className="mini" aria-hidden="true"><b>{nick(s.latest.innings)} {s.latest.score}/{s.latest.wickets}</b> {s.chase?.replace(/ balls?$/, '').replace(/^\w+ (?=Kings|Hawks)/, '') ?? `${overs(s.latest)} overs`}</p>}
      <p className={`status ${status}`} role="status">{STATUS[status]}</p>
      <Account />
    </header>
  );
}

const When = ({ at }: { at: number }) => <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' })}</time>;

/** The page was opened without a connection. */
function Offline() {
  const [saved] = useState(load);
  if (!saved) return <p className="notice">The match cannot be reached right now. Trying again. No scorecard is saved on this device yet: open the match once while you are online, and it will be here offline.</p>;
  const { card, innings } = saved.innings.findLast((i) => i.started)!;
  return (
    <>
      <p className="notice"><strong>Saved scorecard, not live.</strong> Last updated on <When at={saved.at} />. Any balls bowled since then are missing. Trying to reach the match.</p>
      <p className="last-seen" aria-hidden="true"><Crest innings={innings} />{teamName(innings)} <b>{card.score}/{card.wickets}</b></p>
      <section className="saved" aria-label="Saved scorecard"><Figures {...saved} saved /></section>
    </>
  );
}

/** The scoreboard with empty plates, as big as the real one. */
const Waiting = ({ status }: { status: Status }) => (
  <div className="stage waiting">
    <section className="board" aria-busy={status === 'connecting'}>
      <p className="team">Coastal Kings v Highland Hawks</p>
      <p className="score" aria-hidden="true"><b /><b /><b /><span>/</span><b className="small" /></p>
      <p className="need">{status === 'connecting' ? 'Loading the match' : 'Waiting for the next ball'}</p>
    </section>
  </div>
);

function Match({ balls, status, board, chat, onFinal }: Feed & { onFinal: (shown: boolean) => void }) {
  const [asked, setAsked] = useState<Asked[]>([]); // the newest 20 answers
  const [recent, setRecent] = useState<string[]>([]);
  const tabs = { recent, onChoose: (name: string) => setRecent((old) => [name, ...old.filter((n) => n !== name)]) };
  const [two, three] = [useMedia('(width >= 75rem)'), useMedia('(width >= 100rem)')]; // as in style.css
  const lost = status === 'reconnecting';
  // Some browsers make the window smaller for the keyboard. The board gets lower then, and the field that someone is writing in would slip under the header.
  useEffect(() => {
    const show = () => { if (document.activeElement?.matches('.tabs input')) document.activeElement.scrollIntoView({ block: 'nearest' }); };
    addEventListener('resize', show);
    return () => removeEventListener('resize', show);
  }, []);
  const ballByBall: Panel = ['Ball by ball', <><InningsCard balls={balls} /><Balls balls={balls} /></>];
  const card: Panel = ['Scorecard', <Scorecard balls={balls} />];
  const fans: Panel[] = [
    ['Leaderboard', <Leaderboard board={board} />],
    ['Ask', <Ask asked={asked} onAnswer={(a) => setAsked((old) => [{ ...a, id: (old[0]?.id ?? 0) + 1 }, ...old].slice(0, 20))} />],
    ['Chat', <Chat messages={chat} balls={balls} />],
  ];
  return (
    <>
      <div className={lost ? 'stage lost' : 'stage'}>
        <Scoreboard balls={balls} />
        <Latest balls={balls} />
        {lost && <p className="notice">Connection lost. This is the match as it was on <When at={balls.at(-1)!.at} />. Reconnecting, and any missed balls will be filled in.</p>}
        <Announcer ball={balls.at(-1)!} />
        <Predict balls={balls} />
        <Summary balls={balls} onFinal={onFinal} />
      </div>
      <div className="tabs">
        {three ? <><Always panel={ballByBall} /><Always panel={card} /></> : two && <Tabs label="The match" panels={[ballByBall, card]} {...tabs} />}
        {/* one and the same list at every width, so nothing that someone is writing in it is lost */}
        <Tabs label={two ? 'Fans' : 'More about the match'} panels={two ? fans : [ballByBall, card, ...fans]} {...tabs} />
      </div>
    </>
  );
}
