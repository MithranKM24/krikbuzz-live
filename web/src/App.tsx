import { useEffect, useState, type FocusEvent, type MouseEvent } from 'react';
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
/** A phone on its side. The width and height are the same as in style.css. */
const SIDEWAYS = '(width >= 35rem) and (height < 30rem) and (pointer: coarse)';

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

/**
 * Writing in Ask or Chat on a phone on its side. The keyboard leaves about 40 px there, and Chrome on Android reports another number.
 * So the form gets the window to itself at a fixed place, in full screen if the browser allows it, until the person sends, closes it, leaves the field or turns the phone.
 * `from` is how far the page was scrolled before, and undefined while nobody writes like this.
 */
function useWriting() {
  const sideways = useMedia(SIDEWAYS);
  const [from, setFrom] = useState<number>();
  const stop = () => setFrom(undefined);
  useEffect(() => {
    if (!sideways) stop();
    else if (document.activeElement?.matches('.chat form input')) setFrom(scrollY); // turned while writing: without a tap no browser gives full screen
  }, [sideways]);
  useEffect(() => {
    if (from === undefined) return;
    // Chrome can make the full screen narrower while a finger is on Send. The buttons keep their place, or the tap would hit Close.
    document.querySelector<HTMLElement>('.writing')!.style.setProperty('--wide', `${innerWidth}px`);
    // The keyboard lies over the page and changes no size, so the browser does not move the field to where it believes there is room.
    const viewport = document.querySelector<HTMLMetaElement>('meta[name=viewport]')!, before = viewport.content;
    viewport.content += ', interactive-widget=overlays-content';
    document.activeElement?.scrollIntoView({ block: 'nearest' }); // turned while writing, the visual viewport is still where the field was
    const changed = () => { if (!document.fullscreenElement) stop(); };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      viewport.content = before;
      document.removeEventListener('fullscreenchange', changed);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      const active = document.activeElement?.closest<HTMLElement>('.chat form *');
      if (!matchMedia(SIDEWAYS).matches) return active?.scrollIntoView({ block: 'nearest' }); // upright there is room to go on writing
      active?.blur();
      const back = () => scrollTo({ top: from, behavior: 'instant' }), signal = AbortSignal.timeout(600);
      back();
      for (const size of [window, window.visualViewport]) size?.addEventListener('resize', back, { signal }); // the bars of the browser come back in steps, and Chrome moves the page with them
    };
  }, [from]);
  return {
    from, stop,
    on: {
      onClick: (e: MouseEvent) => {
        if (!sideways || !(e.target as Element).matches('.chat form input:read-write')) return;
        setFrom(from ?? scrollY);
        // Only during the tap itself. When it is refused, the form stays at the top without it.
        if (!document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.then(() => { if (!document.querySelector('.writing')) void document.exitFullscreen(); }, () => {});
      },
      onBlur: (e: FocusEvent) => { if (document.activeElement !== e.target && !e.relatedTarget?.closest('.chat form')) stop(); }, // not for a tap on Send, nor when another app is opened
      onSubmit: stop,
    },
  };
}

function Match({ balls, status, board, chat, onFinal }: Feed & { onFinal: (shown: boolean) => void }) {
  const [asked, setAsked] = useState<Asked[]>([]); // the newest 20 answers
  const [recent, setRecent] = useState<string[]>([]);
  const tabs = { recent, onChoose: (name: string) => setRecent((old) => [name, ...old.filter((n) => n !== name)]) };
  const [two, three] = [useMedia('(width >= 75rem)'), useMedia('(width >= 100rem)')]; // as in style.css
  const lost = status === 'reconnecting';
  const writing = useWriting();
  // The keyboard makes the window smaller, or lies over the page and makes only the visual viewport smaller. The field that someone is writing in stays in view.
  // Someone who has scrolled away from it to read is left alone: the address bar comes and goes, and that changes the size too.
  useEffect(() => {
    const field = () => document.activeElement?.closest('.chat form input');
    let reading = false;
    const look = () => { const box = field()?.getBoundingClientRect(); reading = !!box && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) !== field(); };
    const show = () => { if (!reading || document.querySelector('.writing')) field()?.scrollIntoView({ block: 'nearest' }); };
    addEventListener('scroll', look);
    addEventListener('resize', show);
    window.visualViewport?.addEventListener('resize', show);
    return () => {
      removeEventListener('scroll', look);
      removeEventListener('resize', show);
      window.visualViewport?.removeEventListener('resize', show);
    };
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
      <div className={writing.from === undefined ? 'tabs' : 'tabs writing'} {...writing.on}>
        {three ? <><Always panel={ballByBall} /><Always panel={card} /></> : two && <Tabs label="The match" panels={[ballByBall, card]} {...tabs} />}
        {/* one and the same list at every width, so nothing that someone is writing in it is lost */}
        <Tabs label={two ? 'Fans' : 'More about the match'} panels={two ? fans : [ballByBall, card, ...fans]} {...tabs} />
        {writing.from !== undefined && <div className="beside"><button type="button" className="plain" onClick={writing.stop}>Close</button><p className="hint">If the keyboard hides this field, turn the phone upright.</p></div>}
      </div>
    </>
  );
}
