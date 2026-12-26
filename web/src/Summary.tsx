import { useEffect, useState } from 'react';
import type { LiveBall } from '../../shared/cricket.ts';
import { oversFrom, perOver } from '../../shared/scorecard.ts';
import { loadFinal, saveFinal, type Final } from './saved.ts';
import { summaries, teamName, type Ended } from './view.ts';

const SHOWN_FOR = 9_000; // ms

/** The first innings, while the second is played. It comes by itself, so its place is above the balls, where nothing that someone is using can be pushed away. */
export function InningsCard({ balls }: { balls: LiveBall[] }) {
  const [first] = summaries(balls);
  return first && <section className="summary" data-batting={1} aria-label="Innings summary"><Text {...first} /></section>;
}

/** Tells a screen reader about the end of each innings. Shows the end of the match for a few seconds, also over the start of the next one, in the place of the scoreboard. */
export function Summary({ balls, onFinal }: { balls: LiveBall[]; onFinal: (shown: boolean) => void }) {
  const [first, second] = summaries(balls);
  const [final, close] = useFinal(second ?? null);
  useEffect(() => onFinal(!!final), [!final]);
  return (
    <>
      <p className="sr" aria-live="polite">{first && say(first)}</p>
      <p className="sr" aria-live="polite">{final && say(final)}</p>
      {final && (
        <section key={final.at} ref={fit} className="summary final" aria-label="Match summary">
          <Text {...final} />
          <button type="button" className="plain" onClick={close}>Close</button>
        </section>
      )}
    </>
  );
}

/** The panel cannot grow without covering the buttons, so a text that is too long for it gets smaller letters: no sentence waits below its edge. */
function fit(panel: HTMLElement | null) {
  if (!panel) return;
  const look = new ResizeObserver(() => {
    for (let size = 100; size >= 70; size -= 2) {
      panel.style.setProperty('--fit', `${size}%`);
      if (panel.scrollHeight <= panel.clientHeight) break;
    }
  });
  look.observe(panel);
  return () => look.disconnect();
}

/** One at a time with one timer, whatever comes in the meantime: more balls, a lost connection or the end of another match. */
function useFinal(ended: Ended | null): [Final | null, () => void] {
  const [final, setFinal] = useState(() => { const f = loadFinal(); return f && f.until > Date.now() ? f : null; });
  const change = (f: Final) => {
    saveFinal(f);
    setFinal(f.until ? f : null);
  };
  const close = () => { if (final) change({ ...final, until: 0 }); };
  useEffect(() => {
    if (ended && loadFinal()?.at !== ended.at) change({ ...ended, until: Date.now() + SHOWN_FOR });
  }, [ended?.at]);
  useEffect(() => {
    if (!final) return;
    const timer = setTimeout(close, Math.min(SHOWN_FOR, final.until - Date.now())); // never longer, also when the clock was set back
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      removeEventListener('keydown', onKey);
    };
  }, [final]);
  return [final, close];
}

const made = ({ innings, score, wickets, legal }: Ended) => `${teamName(innings)} made ${score}/${wickets} in ${oversFrom(legal)} overs, run rate ${perOver(score, legal) ?? '–'}`;
const say = (s: Ended) => `${s.result ? `Match over. ${s.result}` : 'Innings over'}. ${made(s)}. ${s.highlights.join(' ')}`;

const Text = (s: Ended) => (
  <>
    <h2>{s.result ? 'Match over' : 'Innings summary'}</h2> <span className="source">{s.ai ? 'AI' : 'Template'}</span>
    {s.result && <p className="won"><strong>{s.result}</strong></p>}
    <p>{made(s)}</p>
    <ol>{s.highlights.map((h) => <li key={h}>{h}</li>)}</ol>
  </>
);
