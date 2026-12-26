import { memo, useState, type FormEvent } from 'react';
import type { ChatMessage, LiveBall } from '../../shared/cricket.ts';
import { askToLogIn } from './Account.tsx';
import { api, ApiError, useSession } from './api.ts';
import type { Feed } from './feed.ts';
import { overs } from './view.ts';

export function Chat({ messages, balls }: { messages: Feed['chat']; balls: LiveBall[] }) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/matches/demo/chat', { text: new FormData(form).get('text') });
      form.reset(); // the message itself arrives like everyone else's
    } catch (err) {
      setError((err as Error).message); // what was typed stays, so it can be changed or sent again
      if ((err as ApiError).status === 401) askToLogIn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="chat">
      {session ? (
        <form onSubmit={send}>
          <input name="text" aria-label="Your message" placeholder="Say something about the match" required maxLength={300} autoComplete="off" readOnly={busy} />
          <button type="submit" aria-disabled={busy}>Send</button>
        </form>
      ) : (
        <button type="button" onClick={askToLogIn}>Log in to chat</button>
      )}
      <p role="status" className={error ? 'error' : 'hint'}>{error || (busy ? 'Checking your message' : 'AI checks every message before it is posted.')}</p>
      {messages === undefined && <p aria-busy="true">Loading the chat</p>}
      {messages === null && <p>The chat did not load. Trying again.</p>}
      {messages?.length === 0 && <p>No messages yet. Yours can be the first.</p>}
      <ol aria-label="Messages, newest first" aria-live="polite">
        {messages?.toReversed().map((m) => <Message key={m.id} message={m} mine={m.userId === session?.user.id} over={overAt(balls, m.at)} />)}
      </ol>
    </div>
  );
}

/** The newest ball when it was sent, or null when that was in another match. */
function overAt(balls: LiveBall[], at: number) {
  const ball = balls.findLast((b) => b.at <= at);
  return ball ? overs(ball) : null;
}

/** On its own, so that a ball does not draw 200 messages again. */
const Message = memo(({ message: m, mine, over }: { message: ChatMessage; mine: boolean; over: string | null }) => (
  <li className={mine ? 'me' : undefined}>
    <strong>{m.name}{mine && ' (you)'}</strong>
    {over && <span className="when">over {over}</span>}
    <time dateTime={new Date(m.at).toISOString()}>{new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
    <p>{m.text}</p>
  </li>
));
