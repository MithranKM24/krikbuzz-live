import { useRef, useState, type FormEvent } from 'react';
import { api, setSession, useSession, type Session } from './api.ts';

const OPEN = 'open-login';
/** Any part of the page can ask the fan to log in. */
export const askToLogIn = () => window.dispatchEvent(new Event(OPEN));

export function Account() {
  const session = useSession();
  return session ? (
    <div className="account">
      <span>{session.user.name}</span>
      <button type="button" className="plain" onClick={() => setSession(null)}>Log out</button>
    </div>
  ) : (
    <div className="account"><button type="button" className="plain" onClick={askToLogIn}>Log in</button></div>
  );
}

export function LoginDialog() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const listen = (el: HTMLDialogElement | null) => {
    dialog.current = el;
    const open = () => { setError(''); el?.showModal(); };
    window.addEventListener(OPEN, open);
    return () => window.removeEventListener(OPEN, open);
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError('');
    try {
      setSession(await api<Session>(joining ? '/auth/signup' : '/auth/login', Object.fromEntries(new FormData(form))));
      form.reset();
      dialog.current?.close();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={listen} aria-labelledby="login-title" className="login">
      <form onSubmit={submit}>
        <header>
          <h2 id="login-title">{joining ? 'Create an account' : 'Log in'}</h2>
          <p>Predict overs, climb the leaderboard and chat. Watching needs no account.</p>
        </header>
        <div className="switch" role="group" aria-label="Do you have an account?">
          {[false, true].map((is) => <button key={String(is)} type="button" aria-pressed={joining === is} onClick={() => { setJoining(is); setError(''); }}>{is ? 'I am new here' : 'I have an account'}</button>)}
        </div>
        {joining && <label>Name <span>Shown to other fans</span><input name="name" autoComplete="nickname" required maxLength={40} /></label>}
        <label>Email<input name="email" type="email" autoComplete="email" required maxLength={200} /></label>
        <label>Password {joining && <span>At least 6 characters</span>}
          <input name="password" type="password" autoComplete={joining ? 'new-password' : 'current-password'} required minLength={joining ? 6 : 1} maxLength={128} />
        </label>
        <p role="alert" className="error">{error}</p>
        <div className="actions">
          <button type="submit" disabled={busy}>{busy ? 'One moment' : joining ? 'Create account' : 'Log in'}</button>
          <button type="button" className="plain" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
