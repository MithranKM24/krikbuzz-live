import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from './api.ts';
import { Microphone } from './icons.tsx';

export type Asked = { id: number; question: string; answer: string };
const EXAMPLES = ['What is the score?', 'Who is the top scorer?', 'Who has the best bowling figures?', 'What happened in the last over?'];

// TypeScript knows the events but not the recogniser. Chrome and Safari also have it under the older webkit name.
type Recogniser = {
  lang: string; start(): void; abort(): void;
  onresult: ((e: SpeechRecognitionEvent) => void) | null; onerror: ((e: SpeechRecognitionErrorEvent) => void) | null; onend: (() => void) | null;
};
const { SpeechRecognition, webkitSpeechRecognition } = window as unknown as Record<string, (new () => Recogniser) | undefined>;
const Speech = SpeechRecognition ?? webkitSpeechRecognition;
/** The one that is listening. It stays until the browser says it has ended, so there are never two. */
let session: Recogniser | null = null;

const BLOCKED = 'Your browser blocked the microphone or speech recognition. Allow it in the settings, or type your question.';
const VOICE_ERRORS: Record<string, string> = {
  'not-allowed': BLOCKED,
  'service-not-allowed': BLOCKED,
  'audio-capture': 'No microphone was found. Type your question instead.',
  'no-speech': 'No words were heard. Try again, or type your question.',
};

/** The answers are kept by the page and not here, because a hidden tab forgets what it holds. */
export function Ask({ asked, onAnswer }: { asked: Asked[]; onAnswer: (a: Omit<Asked, 'id'>) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [voice, setVoice] = useState<'off' | 'listening' | 'heard'>('off');
  const input = useRef<HTMLInputElement>(null);

  /** Whatever was said is dropped, also when it arrives late. */
  const cancel = () => {
    const s = session;
    if (!s) return;
    s.onresult = s.onerror = null;
    s.onend = () => {
      if (session !== s) return;
      session = null;
      setVoice('off');
    };
    s.abort();
  };
  useEffect(() => cancel, []); // another tab was opened

  /** Only adds to the question. The person reads it, changes it and sends it. A session that is no longer the active one changes nothing. */
  const speak = () => {
    if (busy) return;
    if (session) return cancel();
    const s = (session = new Speech!());
    let before: string | undefined; // the question without this speech, so words that are reported twice are added once
    let after: string; // and with it
    let problem = 'no-speech'; // some browsers just stop when nobody speaks
    const ended = () => {
      if (session !== s) return;
      session = null;
      setVoice(before === undefined ? 'off' : 'heard');
      if (before === undefined) setError(VOICE_ERRORS[problem] ?? 'Speech did not work this time. Try again, or type your question.');
    };
    s.lang = 'en-IN'; // Ask understands English only, and many of the names are Indian
    s.onresult = (e) => {
      const result = e.results[0];
      const words = result?.[0]?.transcript.trim();
      if (session !== s || !result?.isFinal || !words) return;
      const now = input.current!.value;
      if (before !== undefined && now !== after) return; // changed by the person since, which counts more
      before ??= now;
      after = `${before} ${words}`.replace(/\s+/g, ' ').trimStart().slice(0, 200).trimEnd();
      setText(after);
      input.current!.focus();
    };
    s.onerror = (e) => { problem = e.error; };
    s.onend = ended;
    setError('');
    setVoice('listening');
    try {
      s.start();
    } catch {
      problem = 'not started';
      ended();
    }
  };

  const send = async (question: string) => {
    if (busy || !question.trim()) return;
    cancel();
    setVoice('off');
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
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} aria-label="Your question about this match" placeholder="Ask about this match" required maxLength={200} autoComplete="off" readOnly={busy} />
        <button type="submit" aria-disabled={busy}>Ask</button>
      </form>
      <p role="status" className={error ? 'error' : 'hint'}>{error || (busy ? 'Looking it up' : voice === 'listening' ? 'Listening. If your browser asks, allow the microphone.' : voice === 'heard' ? 'Check your question, then press Ask.' : 'Every figure is worked out from the stored balls of this match.')}</p>
      {Speech && (
        <div className="voice">
          <button type="button" className="plain" aria-describedby="voice-note" aria-disabled={busy} onClick={speak}>{voice === 'listening' ? 'Cancel' : <><Microphone />Speak</>}</button>
          <p id="voice-note" className="hint">Your browser may send your voice to an outside speech service. We never receive or store it.</p>
        </div>
      )}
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
