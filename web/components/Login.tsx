import { useId, useRef, useState, type FormEvent } from 'react';
import { login, type LoginResult } from '../api';

const ERRORS: Record<Exclude<LoginResult, 'ok'>, string> = {
  invalid: 'Mot de passe incorrect',
  'rate-limited': 'Trop de tentatives, réessaie dans 15 minutes',
  unreachable: 'Serveur injoignable, réessaie dans un instant',
};

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState('');
  const [shared, setShared] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const passwordId = useId();
  const sharedId = useId();
  const hintId = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !password) return;
    setPending(true);
    setError(null);
    const result = await login(password, shared);
    setPending(false);
    if (result === 'ok') { onSuccess(); return; }
    setError(ERRORS[result]);
    if (result === 'invalid') { setPassword(''); input.current?.focus(); }
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={submit} noValidate>
        <p className="brand login-brand" aria-hidden="true">
          <span className="brand-cursor">▍</span>kevin<span className="brand-at">@</span><span className="brand-host">hub</span>
        </p>
        <h1 className="login-title">Connexion</h1>

        <label className="field-label" htmlFor={passwordId}>Mot de passe</label>
        <input
          ref={input}
          id={passwordId}
          className="field-input"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={error === ERRORS.invalid}
        />

        <div className="check">
          <input id={sharedId} type="checkbox" checked={shared}
            onChange={(e) => setShared(e.target.checked)} aria-describedby={hintId} />
          <label htmlFor={sharedId}>Ordinateur partagé</label>
          <p id={hintId} className="check-hint">Session de 12 h, oubliée à la fermeture du navigateur.</p>
        </div>

        <div className="login-error-slot">
          {error && <p className="login-error" role="alert">{error}</p>}
        </div>

        <button className="btn-primary" type="submit" disabled={pending}>
          {pending ? 'Connexion…' : 'Se connecter'}
        </button>
      </form>
    </main>
  );
}
