import { useEffect, useState } from 'react';
import { BUCKETS, type Bucket, type LiveBall, type Prediction } from '../../shared/cricket.ts';
import { askToLogIn } from './Account.tsx';
import { api, ApiError, useSession } from './api.ts';
import { Overs } from './Overs.tsx';
import { byOver, closes, nick, openFor, teamName } from './view.ts';

type Over = Pick<Prediction, 'match' | 'innings' | 'over'>;
const same = (a: Over, b: Over) => a.match === b.match && a.innings === b.innings && a.over === b.over;

export function Predict({ balls }: { balls: LiveBall[] }) {
  const user = useSession()?.user.id;
  return <Picks key={user} balls={balls} loggedIn={user !== undefined} />; // the key forgets one fan's picks before the next logs in
}

function Picks({ balls, loggedIn }: { balls: LiveBall[]; loggedIn: boolean }) {
  const latest = balls.at(-1)!;
  const open = openFor(balls);
  const [mine, setMine] = useState<Prediction[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picked = mine.find((p) => same(p, open));

  const load = async () => {
    const { predictions } = await api<{ predictions: Prediction[] }>('/matches/demo/predictions');
    // A pick made while this was loading is not in the answer yet, so it is kept.
    setMine((old) => [...old.filter((o) => o.match >= latest.match && !predictions.some((p) => same(p, o))), ...predictions]);
    setLoaded(true);
  };
  useEffect(() => {
    if (loggedIn && (!loaded || mine.some((p) => p.status === 'pending'))) load().catch(() => {}); // tried again at the next over
  }, [loggedIn, `${latest.match} ${latest.innings} ${latest.over} ${latest.ball === 6}`]);
  useEffect(() => setError(''), [open.innings, open.over]);

  const pick = async (bucket: Bucket) => {
    if (!loggedIn) return askToLogIn();
    if (picked || busy) return;
    setBusy(true);
    setError('');
    try {
      const { prediction } = await api<{ prediction: Prediction }>('/matches/demo/predictions', { innings: open.innings, over: open.over, bucket });
      setMine((old) => [prediction, ...old]);
    } catch (e) {
      setError((e as Error).message);
      const { status } = e as ApiError;
      if (status === 401) askToLogIn();
      if (status === 409) load().catch(() => {}); // perhaps picked in another tab
    } finally {
      setBusy(false);
    }
  };

  const runs = (p: Prediction) => byOver(balls).find((o) => o.innings === p.innings && o.over === p.over)?.runs;
  return (
    <section className="predict" aria-labelledby="predict-title">
      <div className="question">
        <h2 id="predict-title">{open.match !== latest.match ? 'Next match, over 1' : open.innings !== latest.innings ? `${nick(open.innings)}, over 1` : `Predict over ${open.over}`}</h2>
        <p className="sr">How many runs will {teamName(open.innings)} score in it?</p>
        <p className="closes">{closes(balls)}</p>
      </div>
      <div className="picks" role="group" aria-labelledby="predict-title">
        {BUCKETS.map((bucket) => (
          // aria-disabled and not disabled, so the keyboard keeps its place after a pick
          <button key={bucket} type="button" aria-pressed={picked?.bucket === bucket} aria-disabled={!!picked || busy} onClick={() => pick(bucket)}>
            {bucket}<span> runs</span>
          </button>
        ))}
      </div>
      <p role="status" className={error ? 'error' : 'hint'}>
        {error || (picked ? `Your pick is ${picked.bucket} runs. It cannot be changed.` : '10 points for the right range, 3 for the one next to it.')}
      </p>
      <Overs balls={balls} mine={mine} />
      <ol className={loggedIn ? 'mine' : 'sr'} aria-label="Your last predictions" aria-live="polite">
        {mine.filter((p) => p.match === latest.match && !same(p, open)).slice(0, 3).map((p) => (
          <li key={`${p.innings}-${p.over}`}>
            <span>Over {p.over}</span>
            <span>You said {p.bucket}{p.status === 'scored' && runs(p) !== undefined && `, it was ${runs(p)}`}</span>
            <strong>{p.status === 'scored' ? `${p.points} points` : p.status === 'void' ? 'Not bowled' : 'In play'}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}
