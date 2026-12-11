import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { formatBytes, formatDate, kindOf, splitSnippet } from '../lib/format';
import type { SearchResponse } from '../lib/types';
import { EmptyState, Spinner, errorToast } from '../components/Bits';
import { Icon, KIND_ICON } from '../components/Icons';

export function Search() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const current = params.get('q') ?? '';
  const [query, setQuery] = useState(current);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setQuery(current);
    if (current.trim().length < 2) {
      setData(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setError('');
    api<SearchResponse>(`/api/search?q=${encodeURIComponent(current)}`)
      .then((response) => alive && setData(response))
      .catch((cause) => alive && setError(cause instanceof Error ? cause.message : 'Recherche impossible.'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [current]);

  const open = (path: string, isDir: boolean) => {
    if (isDir) {
      navigate(`/files?path=${encodeURIComponent(path)}`);
      return;
    }
    const parent = path.split('/').slice(0, -1).join('/');
    navigate(`/files?path=${encodeURIComponent(parent)}&select=${encodeURIComponent(path)}`);
  };

  return (
    <div className="search-page">
      <div className="page-head" style={{ marginBottom: 18 }}>
        <div>
          <div className="eyebrow">Recherche</div>
          <h1 className="h1" style={{ fontSize: 30 }}>
            Trouver, même sans le nom.
          </h1>
          <p className="sub">Noms, dossiers, tags et contenu indexé — sans copier les documents dans le cloud.</p>
        </div>
      </div>

      <form
        className="search-box"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim().length >= 2) setParams({ q: query.trim() });
        }}
      >
        <Icon name="search" />
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="« facture EDF septembre », « assurance », « travaux »…"
          aria-label="Rechercher"
        />
        <button className="btn small primary" type="submit" disabled={query.trim().length < 2}>
          Chercher
        </button>
      </form>

      {loading && (
        <div style={{ display: 'grid', placeItems: 'center', padding: 40, color: 'var(--faint)' }}>
          <Spinner size={20} />
        </div>
      )}

      {error && <div className="notice warn">{error}</div>}

      {!loading && data && (
        <>
          <div className="section-head" style={{ marginBottom: 14 }}>
            <span className="file-count">
              {data.total} résultat{data.total > 1 ? 's' : ''} pour « {data.query} »
            </span>
            <span className="file-count">
              {data.counts.withText} documents avec texte indexé · {data.counts.indexed} fichiers
            </span>
          </div>

          {data.results.length === 0 ? (
            <EmptyState
              icon="search"
              title="Aucun résultat"
              text="Essaie un autre mot, ou lance une indexation depuis l'accueil pour ajouter le contenu des documents."
              action={
                <button className="btn small" onClick={() => navigate('/')}>
                  Retour à l'accueil
                </button>
              }
            />
          ) : (
            <div className="results">
              {data.results.map((hit) => {
                const kind = kindOf(hit);
                return (
                  <button key={hit.path} className="result" onClick={() => open(hit.path, hit.isDir)}>
                    <span className={`result-icon kind-${kind}`}>
                      <Icon name={KIND_ICON[kind]} size={19} />
                    </span>
                    <span className="result-body">
                      <span className="result-title">{hit.name}</span>
                      <span className="result-meta">
                        {hit.path.split('/').slice(0, -1).join('/') || '/'} ·{' '}
                        {hit.mtime ? formatDate(hit.mtime) : 'Dossier'} ·{' '}
                        {hit.isDir ? 'Dossier' : formatBytes(hit.size)}
                      </span>
                      {hit.snippet && (
                        <span className="result-snippet">
                          {splitSnippet(hit.snippet).map((part, index) =>
                            part.hit ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>,
                          )}
                        </span>
                      )}
                    </span>
                    <Icon name="chevronRight" size={15} style={{ color: 'var(--faint)', alignSelf: 'center' }} />
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {!loading && !data && !error && (
        <EmptyState
          icon="search"
          title="Cherche dans tout ton espace"
          text="L'index contient les noms et, après indexation, le texte des PDF, DOCX, TXT et CSV. Les scans d'images seront ajoutés par OCR."
        />
      )}
    </div>
  );
}
