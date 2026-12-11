import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, type Session, type SpaceId } from '../lib/api';
import { useAuth } from '../lib/auth';
import { firebaseEnabled, signInWithFirebase } from '../lib/firebase';
import { Icon } from '../components/Icons';

type Health = { ok: boolean; devAutologin: boolean; authMode: string };

export function Login() {
  const { session, login, setSession, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const preset = params.get('space') === 'lucas' ? 'lucas' : 'papa';
  const [space, setSpace] = useState<SpaceId>(preset);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session?.space === space && !firebaseEnabled) navigate('/', { replace: true });
  }, [session, space, navigate]);

  useEffect(() => {
    if (firebaseEnabled) return;
    let alive = true;
    api<Health>('/api/health')
      .then(async (health) => {
        if (!alive || !health.devAutologin) return;
        const as = params.get('as') ?? params.get('space');
        if (as !== 'papa' && as !== 'lucas') {
          // sans parametre : on entre directement dans l'espace Papa
          const fallback = await api<Session>('/api/auth/dev-login?space=papa', { method: 'POST' });
          setSession(fallback);
          navigate('/', { replace: true });
          return;
        }
        const next = await api<Session>(`/api/auth/dev-login?space=${as}`, { method: 'POST' });
        setSession(next);
        navigate('/', { replace: true });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [params, setSession, navigate]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (firebaseEnabled) {
        const idToken = await signInWithFirebase(email.trim(), password);
        const next = await api<Session>('/api/auth/firebase', {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        });
        setSession(next);
        navigate('/', { replace: true });
      } else {
        await login(space, password);
        navigate('/', { replace: true });
      }
    } catch (cause) {
      const code = (cause as { code?: string })?.code;
      const message =
        code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found'
          ? 'E-mail ou mot de passe incorrect.'
          : cause instanceof Error
            ? cause.message
            : 'Connexion impossible.';
      setError(message);
      setBusy(false);
    }
  };

  const canSubmit = firebaseEnabled ? Boolean(email.trim() && password) : Boolean(password);

  return (
    <div className="login">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark" />
          <h1>NEXUS</h1>
          <p>Ton cloud personnel. Tes fichiers restent chez toi.</p>
        </div>

        {firebaseEnabled ? (
          <div className="firebase-note">
            <Icon name="lock" size={15} />
            <span>Connexion sécurisée par Firebase. L'espace est lié à ton compte.</span>
          </div>
        ) : (
          <div className="space-pick" role="radiogroup" aria-label="Espace">
            {(['papa', 'lucas'] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={space === id}
                className={`space-option ${space === id ? 'active' : ''}`}
                onClick={() => {
                  setSpace(id);
                  setError('');
                }}
              >
                <div className="space-option-top">
                  <span className={`space-dot ${id}`} />
                  <strong>{id === 'papa' ? 'Papa' : 'Lucas'}</strong>
                </div>
                <span>Espace personnel</span>
              </button>
            ))}
          </div>
        )}

        <form className="login-form" onSubmit={submit}>
          {firebaseEnabled && (
            <div className="field">
              <label htmlFor="email">Adresse e-mail</label>
              <input
                id="email"
                className="input"
                type="email"
                autoFocus
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="toi@exemple.fr"
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="password">Mot de passe</label>
            <input
              id="password"
              className="input"
              type="password"
              autoFocus={!firebaseEnabled}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
            />
          </div>

          {!firebaseEnabled && session && session.space !== space && (
            <p className="hint">
              Une session {session.space === 'papa' ? 'Papa' : 'Lucas'} est ouverte.{' '}
              <button type="button" className="section-action" onClick={logout}>
                La fermer
              </button>
            </p>
          )}

          {error && <div className="login-error">{error}</div>}

          <button className="btn primary" type="submit" disabled={busy || !canSubmit}>
            {busy ? 'Connexion…' : firebaseEnabled ? 'Se connecter' : `Entrer dans l'espace ${space === 'papa' ? 'Papa' : 'Lucas'}`}
            {!busy && <Icon name="chevronRight" size={15} />}
          </button>
        </form>

        <p className="login-foot">
          {firebaseEnabled
            ? 'Firebase Authentication · aucune clé secrète dans le navigateur.'
            : 'Authentification locale pour le développement.'}
          <br />
          {firebaseEnabled
            ? 'Les fichiers restent sur ton stockage.'
            : 'En production, Firebase Authentication remplace ce formulaire.'}
        </p>
      </div>
    </div>
  );
}
