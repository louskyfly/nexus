import { useEffect, useState } from 'react';
import { api, downloadFile, rawUrl } from '../lib/api';
import { errorToast, toast, Modal } from './Bits';
import { formatBytes, formatDate, kindOf } from '../lib/format';
import type { AiAnswer, FileEntry, Tag } from '../lib/types';
import { Icon } from './Icons';
import { KindBadge } from './FileViews';

type StatResponse = {
  file: FileEntry;
  tags: Tag[];
  indexed: boolean;
  textLength: number;
};

export function Inspector({
  file,
  onClose,
  onRefresh,
  onRename,
  onMove,
  onDelete,
}: {
  file: FileEntry;
  onClose: () => void;
  onRefresh: () => void;
  onRename: (file: FileEntry) => void;
  onMove: (file: FileEntry) => void;
  onDelete: (file: FileEntry) => void;
}) {
  const [stat, setStat] = useState<StatResponse | null>(null);
  const [text, setText] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState<{ bytes: number; files: number; folders: number; truncated: boolean } | null>(null);
  const [summary, setSummary] = useState<{ text: string; mode: 'ai' | 'local'; notice?: string } | null>(null);
  const [summaryBusy, setSummaryBusy] = useState(false);

  const kind = kindOf(file);

  useEffect(() => {
    setStat(null);
    setText('');
    api<StatResponse>(`/api/fs/stat?path=${encodeURIComponent(file.path)}`)
      .then(setStat)
      .catch((error) => errorToast(error));
  }, [file.path]);

  useEffect(() => {
    if (!file.isDir) {
      setSize(null);
      return;
    }
    let alive = true;
    setSize(null);
    api<{ size: { bytes: number; files: number; folders: number; truncated: boolean } }>(
      `/api/fs/size?path=${encodeURIComponent(file.path)}`,
    )
      .then((data) => alive && setSize(data.size))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [file.path, file.isDir]);

  useEffect(() => {
    if (kind !== 'text') return;
    let alive = true;
    fetch(rawUrl(file.path))
      .then((response) => (response.ok ? response.text() : ''))
      .then((value) => alive && setText(value.slice(0, 6000)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [file.path, kind]);

  const tags = stat?.tags ?? [];

  const setFavorite = async () => {
    try {
      await api('/api/fs/favorite', {
        method: 'POST',
        body: JSON.stringify({ path: file.path, favorite: !stat?.file.favorite }),
      });
      setStat((current) => (current ? { ...current, file: { ...current.file, favorite: !current.file.favorite } } : current));
      onRefresh();
    } catch (error) {
      errorToast(error);
    }
  };

  const addTag = async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setBusy(true);
    try {
      const next = await api<{ tags: Tag[] }>('/api/fs/tags', {
        method: 'POST',
        body: JSON.stringify({ path: file.path, tags: [...tags.map((tag) => tag.name), clean] }),
      });
      setStat((current) => (current ? { ...current, tags: next.tags } : current));
      setTagInput('');
    } catch (error) {
      errorToast(error);
    } finally {
      setBusy(false);
    }
  };

  const removeTag = async (id: number) => {
    try {
      const next = await api<{ tags: Tag[] }>('/api/fs/tags', {
        method: 'POST',
        body: JSON.stringify({
          path: file.path,
          tags: tags.filter((tag) => tag.id !== id).map((tag) => tag.name),
        }),
      });
      setStat((current) => (current ? { ...current, tags: next.tags } : current));
    } catch (error) {
      errorToast(error);
    }
  };

  const download = async () => {
    try {
      await downloadFile(file.path, file.name);
      toast('Téléchargement lancé.');
    } catch (error) {
      errorToast(error);
    }
  };

  const summarize = async () => {
    setSummaryBusy(true);
    try {
      const result = await api<AiAnswer>('/api/ai/summarize', {
        method: 'POST',
        body: JSON.stringify({ path: file.path }),
      });
      setSummary({ text: result.answer, mode: result.mode, notice: result.notice });
    } catch (error) {
      errorToast(error);
    } finally {
      setSummaryBusy(false);
    }
  };

  return (
    <aside className="inspector" aria-label="Détails du fichier">
      <div className="inspector-head">
        <strong>{file.name}</strong>
        <button className="icon-btn" style={{ width: 30, height: 30 }} onClick={onClose} aria-label="Fermer">
          <Icon name="x" size={15} />
        </button>
      </div>

      <div className="inspector-scroll">
        <div className="preview">
          {kind === 'image' ? (
            <img src={rawUrl(file.path)} alt={file.name} />
          ) : kind === 'pdf' ? (
            <iframe src={rawUrl(file.path)} title={file.name} />
          ) : kind === 'video' ? (
            <video src={rawUrl(file.path)} controls playsInline preload="metadata" />
          ) : kind === 'audio' ? (
            <audio src={rawUrl(file.path)} controls preload="metadata" />
          ) : kind === 'text' ? (
            <pre>{text || 'Chargement…'}</pre>
          ) : (
            <KindBadge file={file} size={64} />
          )}
        </div>

        <div className="meta-grid">
          <div className="meta-item">
            <span>Type</span>
            <b>{file.isDir ? 'Dossier' : file.ext ? file.ext.toUpperCase() : 'Fichier'}</b>
          </div>
          <div className="meta-item">
            <span>Taille</span>
            <b>{file.isDir ? (size ? formatBytes(size.bytes) : 'calcul…') : formatBytes(file.size)}</b>
          </div>
          {file.isDir && (
            <div className="meta-item">
              <span>Contenu</span>
              <b>{size ? `${size.files} fichiers · ${size.folders} dossiers` : 'calcul…'}</b>
            </div>
          )}
          <div className="meta-item">
            <span>Modifié</span>
            <b>{formatDate(file.mtime)}</b>
          </div>
          <div className="meta-item">
            <span>Emplacement</span>
            <b title={file.path}>{file.path.split('/').slice(0, -1).join('/') || '/'}</b>
          </div>
          <div className="meta-item">
            <span>Index</span>
            <b>
              {stat?.indexed
                ? stat.textLength > 0
                  ? `Texte indexé (${Math.round(stat.textLength / 1000)} k)`
                  : 'Métadonnées seules'
                : 'Pas encore indexé'}
            </b>
          </div>
        </div>

        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>Tags</div>
          <div className="chips">
            {tags.map((tag) => (
              <span key={tag.id} className="chip">
                {tag.name}
                <button onClick={() => removeTag(tag.id)} aria-label={`Retirer ${tag.name}`}>
                  <Icon name="x" size={10} />
                </button>
              </span>
            ))}
            <span className="chip add" style={{ padding: 0, border: 0 }}>
              <input
                className="input"
                style={{ height: 26, width: 118, fontSize: 11.5, padding: '0 8px', borderRadius: 8 }}
                value={tagInput}
                placeholder="+ tag"
                onChange={(event) => setTagInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') addTag(tagInput);
                }}
                disabled={busy}
              />
            </span>
          </div>
        </div>

        <div className="actions">
          {!file.isDir && (
            <button className="btn" onClick={() => window.open(rawUrl(file.path), '_blank', 'noopener')}>
              <Icon name="arrowUpRight" size={15} /> Ouvrir
            </button>
          )}
          {!file.isDir && (
            <button className="btn" onClick={download}>
              <Icon name="download" size={15} /> Télécharger
            </button>
          )}
          {!file.isDir && (stat?.textLength ?? 0) > 0 && (
            <button className="btn" onClick={summarize} disabled={summaryBusy}>
              <Icon name="sparkles" size={15} /> {summaryBusy ? 'Synthèse…' : 'Résumer'}
            </button>
          )}
          <button className="btn" onClick={() => onRename(file)}>
            <Icon name="pencil" size={15} /> Renommer
          </button>
          <button className="btn" onClick={() => onMove(file)}>
            <Icon name="move" size={15} /> Déplacer
          </button>
          <button className="btn" onClick={setFavorite}>
            <Icon name="star" size={15} /> {stat?.file.favorite ? 'Retirer' : 'Favori'}
          </button>
        </div>

        <div className="danger-zone">
          <button className="btn danger" style={{ width: '100%' }} onClick={() => onDelete(file)}>
            <Icon name="trash" size={15} /> Mettre à la corbeille
          </button>
        </div>
      </div>

      {summary && (
        <Modal title={`Synthèse — ${file.name}`} onClose={() => setSummary(null)}>
          <p style={{ marginBottom: 10 }}>
            <span className={`badge ${summary.mode === 'ai' ? 'warn' : ''}`}>
              {summary.mode === 'ai' ? 'Synthèse IA' : 'Extraits locaux'}
            </span>
          </p>
          <p style={{ whiteSpace: 'pre-wrap', maxHeight: 340, overflowY: 'auto', fontSize: 13, lineHeight: 1.65, color: 'var(--text)' }}>
            {summary.text}
          </p>
          {summary.notice && (
            <p className="hint">
              {summary.notice === 'no_provider'
                ? 'Aucun fournisseur IA configuré : le texte brut est affiché.'
                : summary.notice === 'no_consent'
                  ? "L'envoi externe n'est pas autorisé pour cet espace."
                  : summary.notice}
            </p>
          )}
          <div className="modal-actions">
            <button className="btn" onClick={() => setSummary(null)}>
              Fermer
            </button>
          </div>
        </Modal>
      )}
    </aside>
  );
}
