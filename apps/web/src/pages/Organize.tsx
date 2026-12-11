import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { formatBytes, formatDate } from '../lib/format';
import type { DuplicateGroup, Suggestion } from '../lib/types';
import { ConfirmDialog, EmptyState, Spinner, errorToast, toast } from '../components/Bits';
import { Icon } from '../components/Icons';

const KIND_META: Record<Suggestion['kind'], { icon: string; label: string; className: string }> = {
  move: { icon: 'move', label: 'Ranger', className: 'kind-folder' },
  rename: { icon: 'pencil', label: 'Renommer', className: 'kind-doc' },
  tag: { icon: 'star', label: 'Taguer', className: 'kind-audio' },
};

export function Organize() {
  const navigate = useNavigate();
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ path: string; name: string } | null>(null);

  const load = () => {
    api<{ suggestions: Suggestion[] }>('/api/insights/suggestions')
      .then((data) => setSuggestions(data.suggestions))
      .catch((error) => {
        setSuggestions([]);
        errorToast(error);
      });
    api<{ groups: DuplicateGroup[] }>('/api/insights/duplicates')
      .then((data) => setDuplicates(data.groups))
      .catch(() => setDuplicates([]));
  };

  useEffect(load, []);

  const apply = async (suggestion: Suggestion) => {
    setBusy(suggestion.id);
    try {
      await api('/api/insights/apply', { method: 'POST', body: JSON.stringify({ id: suggestion.id }) });
      toast(
        suggestion.kind === 'move'
          ? 'Fichier rangé.'
          : suggestion.kind === 'rename'
            ? 'Fichier renommé.'
            : 'Tag ajouté.',
      );
      load();
    } catch (error) {
      errorToast(error);
    } finally {
      setBusy(null);
    }
  };

  const ignore = async (suggestion: Suggestion) => {
    try {
      await api('/api/insights/ignore', { method: 'POST', body: JSON.stringify({ id: suggestion.id }) });
      setSuggestions((current) => (current ?? []).filter((item) => item.id !== suggestion.id));
    } catch (error) {
      errorToast(error);
    }
  };

  const trashDuplicate = async () => {
    if (!confirm) return;
    setBusy(confirm.path);
    try {
      await api('/api/fs/trash', { method: 'POST', body: JSON.stringify({ paths: [confirm.path] }) });
      setConfirm(null);
      toast('Copie mise à la corbeille.');
      load();
    } catch (error) {
      errorToast(error);
    } finally {
      setBusy(null);
    }
  };

  const preview = (path: string) => {
    const parent = path.split('/').slice(0, -1).join('/');
    navigate(`/files?path=${encodeURIComponent(parent)}&select=${encodeURIComponent(path)}`);
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">Organisation</div>
          <h1 className="h1" style={{ fontSize: 30 }}>
            L'ordre, sans rien casser.
          </h1>
          <p className="sub">Des propositions calculées depuis tes fichiers. Rien n'est déplacé sans ton accord.</p>
        </div>
      </div>

      <div className="notice">
        <Icon name="info" size={16} />
        <div>
          Les suggestions viennent du nom et du texte indexé. Chaque action est réversible via la corbeille et
          journalisée. Aucun classement automatique.
        </div>
      </div>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">
            Suggestions <span>{suggestions?.length ?? '…'}</span>
          </h2>
          <button className="section-action" onClick={load}>
            Recalculer
          </button>
        </div>

        {suggestions === null ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 30, color: 'var(--faint)' }}>
            <Spinner size={20} />
          </div>
        ) : suggestions.length === 0 ? (
          <EmptyState
            icon="check"
            title="Rien à proposer"
            text="Tes fichiers déjà rangés ou déjà tagués n'apparaissent pas. Lance une indexation pour analyser le contenu des nouveaux documents."
          />
        ) : (
          <div className="suggestion-list">
            {suggestions.map((suggestion) => {
              const meta = KIND_META[suggestion.kind];
              return (
                <article key={suggestion.id} className="suggestion">
                  <div className={`suggestion-icon ${meta.className}`}>
                    <Icon name={meta.icon} size={18} />
                  </div>
                  <div className="suggestion-body">
                    <div className="suggestion-top">
                      <strong>{suggestion.name}</strong>
                      <span className="badge">{meta.label}</span>
                      <span className="suggestion-confidence">{Math.round(suggestion.confidence * 100)} %</span>
                    </div>
                    <div className="suggestion-target">
                      <span className="mono">{suggestion.path}</span>
                      {suggestion.kind === 'move' && (
                        <>
                          <Icon name="chevronRight" size={12} />
                          <span className="target">{suggestion.target}</span>
                        </>
                      )}
                      {suggestion.kind === 'rename' && (
                        <>
                          <Icon name="chevronRight" size={12} />
                          <span className="target">{suggestion.target}</span>
                        </>
                      )}
                      {suggestion.kind === 'tag' && (
                        <>
                          <Icon name="chevronRight" size={12} />
                          <span className="target">{suggestion.tag}</span>
                        </>
                      )}
                    </div>
                    <p>{suggestion.reason}</p>
                  </div>
                  <div className="suggestion-actions">
                    <button className="btn small primary" onClick={() => apply(suggestion)} disabled={busy === suggestion.id}>
                      {busy === suggestion.id ? <Spinner size={13} /> : 'Appliquer'}
                    </button>
                    <button className="btn small ghost" onClick={() => ignore(suggestion)}>
                      Ignorer
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">
            Doublons <span>{duplicates?.length ?? '…'}</span>
          </h2>
          <span className="file-count">Comparaison par empreinte SHA-256</span>
        </div>

        {duplicates === null ? (
          <div style={{ display: 'grid', placeItems: 'center', padding: 30, color: 'var(--faint)' }}>
            <Spinner size={20} />
          </div>
        ) : duplicates.length === 0 ? (
          <EmptyState icon="check" title="Aucun doublon détecté" text="Les fichiers de même taille et même empreinte apparaîtront ici." />
        ) : (
          <div className="duplicate-list">
            {duplicates.map((group) => (
              <article key={group.hash} className="duplicate-group">
                <header>
                  <strong>
                    {group.items.length} copies · {formatBytes(group.size)}
                  </strong>
                  <span className="mono">{group.hash.slice(0, 12)}…</span>
                </header>
                {group.items.map((item, index) => (
                  <div key={item.path} className="duplicate-item">
                    <button className="duplicate-name" onClick={() => preview(item.path)} title={item.path}>
                      <Icon name="file" size={14} />
                      <span>{item.name}</span>
                      <em>{item.path.split('/').slice(0, -1).join('/') || '/'}</em>
                    </button>
                    <span className="file-count">{formatDate(item.mtime)}</span>
                    {index === 0 ? (
                      <span className="badge ok">garder</span>
                    ) : (
                      <button className="btn small danger" onClick={() => setConfirm({ path: item.path, name: item.name })}>
                        Corbeille
                      </button>
                    )}
                  </div>
                ))}
              </article>
            ))}
          </div>
        )}
      </section>

      {confirm && (
        <ConfirmDialog
          title="Mettre cette copie à la corbeille ?"
          text={`« ${confirm.name} » sera déplacé dans .nexus-trash sur le stockage. L'autre copie reste intacte.`}
          confirmLabel="Mettre à la corbeille"
          danger
          busy={busy === confirm.path}
          onConfirm={trashDuplicate}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
