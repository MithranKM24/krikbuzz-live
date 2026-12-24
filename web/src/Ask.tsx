import { useState, type FormEvent } from 'react';
import { api } from './api.ts';

export type Asked = { id: number; question: string; answer: string };
const EXAMPLES = ['What is the score?', 'Who is the top scorer?', 'Who has the best bowling figures?', 'What happened in the last over?'];

/** The answers are kept by the page and not here, because a hidden tab forgets what it holds. */
export function Ask({ asked, onAnswer }: { asked: Asked[]; onAnswer: (a: Omit<Asked, 'id'>) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (question: string) => {
    if (busy || !question.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { answer } = await api<{ answer: string }>('/matches/demo/ask', { question });
      onAnswer({ question, answer });
      setText('');
    } catch (err) {
      setError((err as Error).message); // what was typed stays, so it can be sent again
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void send(text); };

  return (
    <div className="chat ask">
      <form onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Your question about this match" placeholder="Ask about this match" required maxLength={200} autoComplete="off" readOnly={busy} />
        <button type="submit" aria-disabled={busy}>Ask</button>
      </form>
      <p role="status" className={error ? 'error' : 'hint'}>{error || (busy ? 'Looking it up' : 'Every figure is worked out from the stored balls of this match.')}</p>
      <div className="examples" role="group" aria-label="Example questions">
        {EXAMPLES.map((q) => <button key={q} type="button" className="plain" aria-disabled={busy} onClick={() => void send(q)}>{q}</button>)}
      </div>
      <ol aria-label="Answers, newest first" aria-live="polite">
        {asked.map((a) => (
          <li key={a.id}>
            <strong>{a.question}</strong>
            <p>{a.answer}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
