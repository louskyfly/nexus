import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatBytes, greeting, today } from '../lib/format';
import type { FileEntry, HomeData, Suggestion } from '../lib/types';
import { EmptyState, Spinner, StorageRing, errorToast, toast } from '../components/Bits';
import { FileTile } from '../components/FileViews';
import { Icon } from '../components/Icons';

export function Home() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<HomeData | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);

  const load = () => {
    api<HomeData>('/api/home')
      .then(setData)
      .catch((error) => !(error?.status === 401) && errorToast(error));
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!data?.index.running) return;
    const timer = window.setInterval(load, 2500);
    return () => window.clearInterval(timer);
  }, [data?.index.running]);

  useEffect(() => {
    if (!data?.counts.indexed) {
      setSuggestions([]);
      return;
    }
    api<{ suggestions: Suggestion[] }>('/api/insights/suggestions')
      .then((result) => setSuggestions(result.suggestions.slice(0, 3)))
      .catch(() => setSuggestions([]));
  }, [data?.counts.indexed]);

  const spaceName = data?.space.name ?? (session?.space === 'lucas' ? 'Lucas' : 'Papa');

  const open = (file: FileEntry) => {
    if (file.isDir) {
      navigate(`/files?path=${encodeURIComponent(file.path)}`);
      return;
    }
    const parent = file.path.split('/').slice(0, -1).join('/');
    navigate(`/files?path=${encodeURIComponent(parent)}&select=${encodeURIComponent(file.path)}`);
  };

  const toggleFavorite = async (file: FileEntry) => {
    try {
      await api('/api/fs/favorite', {
        method: 'POST',
        body: JSON.stringify({ path: file.path, favorite: !file.favorite }),
      });
      load();
    } catch (error) {
      errorToast(error);
    }
  };

  const startIndex = async () => {
    setBusy(true);
    try {
      await api('/api/index/scan', { method: 'POST' });
      toast('Indexation lancée en arrière-plan.');
      load();
    } catch (error) {
      errorToast(error);
    } finally {
      setBusy(false);
    }
  };

  const switchSpace = (space: 'papa' | 'lucas') => {
    logout();
    navigate(`/login?space=${space}`);
  };

  const used = data?.storage.used ?? 0;
  const total = data?.storage.total ?? 0;
  const percent = total > 0 ? Math.round((used / total) * 100) : 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">Espace {spaceName}</div>
          <h1 className="h1">
            {greeting()}, <em>{spaceName}</em>.
          </h1>
          <p className="sub">
            {today()} ·{' '}
            {data?.source.isNas
              ? 'tes fichiers restent sur ton NAS.'
              : 'source locale de test, rien ne part dans le cloud.'}
          </p>
        </div>
      </div>

      <form
        className="hero-search"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim()) navigate(`/search?q=${encodeURIComponent(query.trim())}`);
        }}
      >
        <Icon name="search" size={21} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Rechercher « facture EDF septembre »…"
          aria-label="Recherche"
        />
        <span className="kbd">Entrée</span>
      </form>

      {data && !data.status.online && (
        <div className="notice warn">
          <Icon name="info" size={16} />
          <div>
            <strong>{data.source.label} hors ligne.</strong> Les fichiers ne sont pas accessibles pour le moment.
            L'interface ne présente aucune donnée comme à jour.
          </div>
        </div>
      )}

      <div className="quick-grid">
        <button className="glass space-card papa" onClick={() => navigate('/files')}>
          <div className="space-top">
            <div>
              <div className="space-name">Papa</div>
              <div className="space-tag">
                {session?.space === 'papa'
                  ? `${data?.counts.indexed ?? 0} fichiers indexés`
                  : 'Espace privé'}
              </div>
            </div>
            <div className="space-monogram">P</div>
          </div>
          <div className="space-bottom">
            <Icon name="folder" size={14} />
            <span>
              {session?.space === 'papa' ? (
                <>Ouvrir <strong>l'espace</strong></>
              ) : (
                <>Changer d'espace</>
              )}
            </span>
            <Icon name="chevronRight" size={14} style={{ marginLeft: 'auto' }} />
          </div>
        </button>

        <button
          className="glass space-card lucas"
          onClick={() => (session?.space === 'lucas' ? navigate('/files') : switchSpace('lucas'))}
        >
          <div className="space-top">
            <div>
              <div className="space-name">Lucas</div>
              <div className="space-tag">
                {session?.space === 'lucas'
                  ? `${data?.counts.indexed ?? 0} fichiers indexés`
                  : 'Espace privé'}
              </div>
            </div>
            <div className="space-monogram">L</div>
          </div>
          <div className="space-bottom">
            {session?.space === 'lucas' ? <Icon name="folder" size={14} /> : <Icon name="lock" size={14} />}
            <span>{session?.space === 'lucas' ? <>Ouvrir <strong>l'espace</strong></> : <>Changer d'espace</>}</span>
            <Icon name="chevronRight" size={14} style={{ marginLeft: 'auto' }} />
          </div>
        </button>

        <div className="glass storage-card">
          <StorageRing used={used} total={total} />
          <div className="storage-info">
            <h3>Stockage</h3>
            <p>
              {total > 0 ? `${formatBytes(data?.storage.free ?? 0)} encore disponibles.` : 'Capacité indisponible : source hors ligne.'}
            </p>
            <div className="storage-legend">
              <span>
                Utilisé <b>{formatBytes(used)}</b> · {percent} %
              </span>
              <span>
                Total <b>{formatBytes(total)}</b>
              </span>
              <span>
                Source <b>{data?.source.label ?? '—'}</b>
              </span>
            </div>
          </div>
        </div>
      </div>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">
            Récents <span>{data?.recents.length ?? 0}</span>
          </h2>
          <button className="section-action" onClick={() => navigate('/files')}>
            Tout voir <Icon name="chevronRight" size={13} />
          </button>
        </div>
        {data && data.recents.length > 0 ? (
          <div className="tile-grid">
            {data.recents.slice(0, 8).map((file) => (
              <FileTile key={file.path} file={file} selected={false} onOpen={open} onToggleFavorite={toggleFavorite} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon="clock"
            title="Rien de récent pour l'instant"
            text="Les fichiers que tu ouvres apparaîtront ici. Importe un document ou explore ton espace."
            action={
              <button className="btn small" onClick={() => navigate('/files')}>
                Ouvrir les fichiers
              </button>
            }
          />
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">
            Favoris <span>{data?.favorites.length ?? 0}</span>
          </h2>
        </div>
        {data && data.favorites.length > 0 ? (
          <div className="tile-grid">
            {data.favorites.slice(0, 8).map((file) => (
              <FileTile key={file.path} file={file} selected={false} onOpen={open} onToggleFavorite={toggleFavorite} />
            ))}
          </div>
        ) : (
          <div className="empty" style={{ padding: '28px 20px' }}>
            <p style={{ margin: 0 }}>
              Ajoute une étoile à un fichier depuis l'explorateur pour le retrouver ici.
            </p>
          </div>
        )}
      </section>

      {suggestions.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">
              Suggestions <span>{suggestions.length}</span>
            </h2>
            <button className="section-action" onClick={() => navigate('/organize')}>
              Tout voir <Icon name="chevronRight" size={13} />
            </button>
          </div>
          <div className="suggestion-list">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion.id}
                className="suggestion home-suggestion"
                onClick={() => navigate('/organize')}
              >
                <span
                  className={`suggestion-icon ${
                    suggestion.kind === 'move' ? 'kind-folder' : suggestion.kind === 'rename' ? 'kind-doc' : 'kind-audio'
                  }`}
                >
                  <Icon
                    name={suggestion.kind === 'move' ? 'move' : suggestion.kind === 'rename' ? 'pencil' : 'star'}
                    size={18}
                  />
                </span>
                <span className="suggestion-body">
                  <span className="suggestion-top">
                    <strong>{suggestion.name}</strong>
                  </span>
                  <span className="suggestion-target">
                    {suggestion.reason}
                    {suggestion.target ? ` → ${suggestion.target}` : suggestion.tag ? ` → ${suggestion.tag}` : ''}
                  </span>
                </span>
                <Icon name="chevronRight" size={15} style={{ color: 'var(--faint)', alignSelf: 'center' }} />
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="section">
        <div className="glass card index-card">          <div style={{ flex: 1 }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 14.5, fontWeight: 600 }}>
              Recherche dans le contenu
            </h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.55 }}>
              {data?.index.running
                ? `Indexation en cours : ${data.index.scanned}/${data.index.total} fichiers.`
                : `${data?.counts.withText ?? 0} documents ont du texte indexé sur ${data?.counts.indexed ?? 0} fichiers.`}
            </p>
          </div>
          <button className="btn" onClick={startIndex} disabled={busy || data?.index.running}>
            {busy || data?.index.running ? <Spinner /> : <Icon name="sparkles" size={15} />}
            {data?.index.running ? 'Indexation…' : 'Indexer maintenant'}
          </button>
        </div>
      </section>
    </div>
  );
}
