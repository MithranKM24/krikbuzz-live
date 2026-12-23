import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

/** The standard tab pattern: Tab reaches the chosen tab, the arrow keys move between them. */
export function Tabs({ label, panels }: { label: string; panels: [name: string, content: ReactNode][] }) {
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: panels.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + panels.length) % panels.length;
    setAt(next);
    (list.current!.children[next] as HTMLElement).focus();
  };
  return (
    <section className="tabs">
      <div role="tablist" aria-label={label} ref={list} onKeyDown={move}>
        {panels.map(([name], i) => (
          <button key={name} type="button" role="tab" id={`tab-${i}`} aria-selected={i === at} aria-controls="panel" tabIndex={i === at ? 0 : -1} onClick={() => setAt(i)}>{name}</button>
        ))}
      </div>
      <div role="tabpanel" id="panel" aria-labelledby={`tab-${at}`} tabIndex={0}>{panels[at]![1]}</div>
    </section>
  );
}
