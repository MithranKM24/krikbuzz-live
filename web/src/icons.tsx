import type { ReactNode } from 'react';

// Drawn here, so there is nothing to load. All of them stand beside a word that says the same, so none has a name of its own.

const Line = ({ children }: { children: ReactNode }) => (
  <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const Icons = {
  'Ball by ball': <Line><circle cx="12" cy="12" r="9" /><path d="M8.5 4.5q4 7.5 0 15M15.5 4.5q-4 7.5 0 15" /></Line>,
  Scorecard: <Line><path d="M4 4h16v16H4zM4 9h16M10 9v11" /></Line>,
  Leaderboard: <Line><path d="M4 20v-7h5v7M9 20V5h6v15M15 20v-10h5v10" /></Line>,
  Ask: <Line><path d="M4 5h16v11h-9l-5 4v-4H4zM9.8 9a2.2 2.2 0 1 1 3 2l-.8.8M12 13.6v.1" /></Line>,
  Chat: <Line><path d="M3 5h13v9H9l-4 3v-3H3zM19 9h2v8h-2v3l-4-3h-4" /></Line>,
};
export const Microphone = () => <Line><path d="M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" /></Line>;

/** The mark of the app: a cricket ball with its seam. The same drawing is in index.html and in the icons of the installed app. */
export const Mark = () => (
  <svg className="mark" viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="14" fill="#c8202f" />
    <path d="M11 4q6 12 0 24M21 4q-6 12 0 24" stroke="#fff8ee" strokeWidth="2" strokeDasharray="3 2" fill="none" />
  </svg>
);

/** A crown for the Kings and a hawk for the Hawks. */
export const Crest = ({ innings }: { innings: number }) => (
  <svg className="crest" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
    <path d={innings === 1 ? 'M3 25V9l8 7 5-12 5 12 8-7v16q-3.25-4-6.5 0t-6.5 0-6.5 0T3 25' : 'M1 9l10 1 5 5 5-5 10-1-4 4h3l-6 4h2l-7 4-3 7-3-7-7-4h2l-6-4h3z'} />
  </svg>
);
