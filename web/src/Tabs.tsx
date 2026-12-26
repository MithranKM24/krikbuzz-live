import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Icons } from './icons.tsx';

export type Panel = [name: keyof typeof Icons, content: ReactNode];
/** Here the tabs are a bar at the bottom of the window. The same as in style.css. */
const BAR = '(width < 35rem), (width < 44rem) and (height >= 30rem)';

/**
 * The standard tab pattern: Tab reaches the chosen tab, the arrow keys move between them.
 * `recent` has the chosen names of the whole page, the newest first: it stays when a window gets wider and one list becomes two.
 */
export function Tabs({ label, panels, recent, onChoose }: { label: string; panels: Panel[]; recent: string[]; onChoose: (name: string) => void }) {
  const names: string[] = panels.map(([name]) => name);
  const at = Math.max(0, names.indexOf(recent.find((name) => names.includes(name)) ?? ''));
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: panels.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + panels.length) % panels.length;
    onChoose(names[next]!);
    (list.current!.children[next] as HTMLElement).focus();
  };
  /** From the bar a tab opens like a page of its own: at its start, under the header. The first one belongs to the scoreboard, so coming back to it shows that. */
  const choose = (i: number) => {
    flushSync(() => onChoose(names[i]!));
    if (!matchMedia(BAR).matches) return;
    const start = list.current!.parentElement!.getBoundingClientRect().top + scrollY - document.querySelector('.top')!.clientHeight;
    scrollTo({ top: i === 0 && at !== 0 ? 0 : start, behavior: 'instant' });
  };
  return (
    <section className="group">
      <div role="tablist" aria-label={label} ref={list} onKeyDown={move}>
        {panels.map(([name], i) => (
          <button key={name} type="button" role="tab" id={`${id}${i}`} aria-selected={i === at} aria-controls={`${id}panel`} tabIndex={i === at ? 0 : -1} onClick={() => choose(i)}>{Icons[name]}{name}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}panel`} aria-labelledby={`${id}${at}`} tabIndex={0}>{panels[at]![1]}</div>
    </section>
  );
}

/** What would be a tab where there is less room. */
export function Always({ panel: [name, content] }: { panel: Panel }) {
  const id = useId();
  return <section className="group" aria-labelledby={id}><h2 id={id}>{name}</h2><div>{content}</div></section>;
}
