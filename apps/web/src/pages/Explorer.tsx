import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, uploadFile } from '../lib/api';
import { useAuth } from '../lib/auth';
import { errorToast, toast } from '../components/Bits';
import { ConfirmDialog, EmptyState, PromptDialog, Spinner, type NasStatus } from '../components/Bits';
import { FileTile, FileRow } from '../components/FileViews';
import { Inspector } from '../components/Inspector';
import { Icon } from '../components/Icons';
import type { FileEntry } from '../lib/types';
import { formatBytes } from '../lib/format';

type ListResponse = { path: string; entries: FileEntry[]; status: NasStatus };
type Upload = { id: number; name: string; progress: number; status: 'up' | 'done' | 'err'; error?: string };

export function Explorer() {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const path = params.get('path') ?? '';
  const selectParam = params.get('select');

  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [status, setStatus] = useState<NasStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('nexus.view') === 'list' ? 'list' : 'grid'));
  const [sort, setSort] = useState<'name' | 'date' | 'size' | 'type'>('name');
  const [selected, setSelected] = useState<FileEntry | null>(null);
  const [modal, setModal] = useState<null | 'newfolder' | 'rename' | 'move' | 'delete'>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const reload = useCallback(() => setReloadKey((value) => value + 1), []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api<ListResponse>(`/api/fs/list?path=${encodeURIComponent(path)}`)
      .then((data) => {
        if (!alive) return;
        setEntries(data.entries);
        setStatus(data.status);
        setError('');
      })
      .catch((cause) => alive && setError(cause instanceof Error ? cause.message : 'Impossible de lister ce dossier.'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [path, reloadKey]);

  useEffect(() => {
    if (!selectParam || loading) return;
    const found = entries.find((entry) => entry.path === selectParam);
    if (found) setSelected(found);
  }, [selectParam, entries, loading]);

  useEffect(() => {
    localStorage.setItem('nexus.view', view);
  }, [view]);

  useEffect(() => {
    document.body.classList.toggle('inspector-open', Boolean(selected));
    return () => document.body.classList.remove('inspector-open');
  }, [selected]);

  const sorted = useMemo(() => {
    const list = [...entries];
    list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      if (sort === 'date') return b.mtime - a.mtime;
      if (sort === 'size') return (b.size ?? 0) - (a.size ?? 0);
      if (sort === 'type') return (a.ext || '0').localeCompare(b.ext || '0') || a.name.localeCompare(b.name, 'fr');
      return a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' });
    });
    return list;
  }, [entries, sort]);

  const go = (next: string) => {
    setSelected(null);
    setParams(next ? { path: next } : {});
  };

  const open = (file: FileEntry) => {
    if (file.isDir) go(file.path);
    else setSelected(file);
  };

  const toggleFavorite = async (file: FileEntry) => {
    try {
      await api('/api/fs/favorite', {
        method: 'POST',
        body: JSON.stringify({ path: file.path, favorite: !file.favorite }),
      });
      setEntries((current) =>
        current.map((entry) => (entry.path === file.path ? { ...entry, favorite: !entry.favorite } : entry)),
      );
      setSelected((current) =>
        current && current.path === file.path ? { ...current, favorite: !current.favorite } : current,
      );
    } catch (cause) {
      errorToast(cause);
    }
  };

  const startUpload = async (files: FileList | File[]) => {
    const list = [...files];
    if (!list.length) return;
    for (const file of list) {
      const id = Date.now() + Math.random();
      setUploads((current) => [...current, { id, name: file.name, progress: 0, status: 'up' }]);
      try {
        await uploadFile(file, path, (sent, total) => {
          setUploads((current) =>
            current.map((item) =>
              item.id === id ? { ...item, progress: total > 0 ? sent / total : 1 } : item,
            ),
          );
        });
        setUploads((current) =>
          current.map((item) => (item.id === id ? { ...item, status: 'done', progress: 1 } : item)),
        );
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'Échec';
        setUploads((current) => current.map((item) => (item.id === id ? { ...item, status: 'err', error: message } : item)));
      }
    }
    toast('Import terminé.');
    reload();
    window.setTimeout(() => setUploads((current) => current.filter((item) => item.status === 'up')), 3000);
  };

  const createFolder = async (name: string) => {
    setBusy(true);
    try {
      await api('/api/fs/mkdir', { method: 'POST', body: JSON.stringify({ path, name }) });
      setModal(null);
      toast('Dossier créé.');
      reload();
    } catch (cause) {
      errorToast(cause);
    } finally {
      setBusy(false);
    }
  };

  const renameSelected = async (name: string) => {
    if (!selected) return;
    setBusy(true);
    try {
      await api('/api/fs/rename', { method: 'POST', body: JSON.stringify({ path: selected.path, name }) });
      setModal(null);
      setSelected(null);
      toast('Fichier renommé.');
      reload();
    } catch (cause) {
      errorToast(cause);
    } finally {
      setBusy(false);
    }
  };

  const moveSelected = async (dest: string) => {
    if (!selected) return;
    setBusy(true);
    try {
      await api('/api/fs/move', {
        method: 'POST',
        body: JSON.stringify({ path: selected.path, dest: dest.replace(/^\/+|\/+$/g, '') }),
      });
      setModal(null);
      setSelected(null);
      toast('Fichier déplacé.');
      reload();
    } catch (cause) {
      errorToast(cause);
    } finally {
      setBusy(false);
    }
  };

  const trashSelected = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await api('/api/fs/trash', { method: 'POST', body: JSON.stringify({ paths: [selected.path] }) });
      setModal(null);
      setSelected(null);
      toast('Fichier placé dans la corbeille.', 'ok');
      reload();
    } catch (cause) {
      errorToast(cause);
    } finally {
      setBusy(false);
    }
  };

  const segments = path ? path.split('/') : [];
  const parent = segments.slice(0, -1).join('/');
  const spaceLabel = session?.name ?? 'Espace';

  return (
    <div
      onDragEnter={(event) => {
        event.preventDefault();
        dragDepth.current += 1;
        if (event.dataTransfer.types.includes('Files')) setDragOver(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragOver(false);
        if (event.dataTransfer.files.length) startUpload(event.dataTransfer.files);
      }}
    >
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Espace {spaceLabel}</div>
          <div className="crumb" style={{ marginTop: 4 }}>
            <button className={segments.length === 0 ? 'current' : ''} onClick={() => go('')}>
              {spaceLabel}
            </button>
            {segments.map((segment, index) => {
              const next = segments.slice(0, index + 1).join('/');
              return (
                <span key={next} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="crumb-sep">/</span>
                  <button className={index === segments.length - 1 ? 'current' : ''} onClick={() => go(next)}>
                    {segment}
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      </div>

      <div className="toolbar">
        {path && (
          <button className="btn small ghost" onClick={() => go(parent)}>
            <Icon name="back" size={14} /> Retour
          </button>
        )}
        <span className="file-count">
          {loading ? 'Chargement…' : `${sorted.length} élément${sorted.length > 1 ? 's' : ''}`}
        </span>
        <div className="toolbar-spacer" />
        <div className="toolbar-group">
          <select className="select" style={{ width: 148, height: 34, fontSize: 12.5 }} value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
            <option value="name">Nom</option>
            <option value="date">Date</option>
            <option value="size">Taille</option>
            <option value="type">Type</option>
          </select>
          <div className="view-toggle">
            <button className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} aria-label="Grille">
              <Icon name="grid" size={15} />
            </button>
            <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} aria-label="Liste">
              <Icon name="list" size={15} />
            </button>
          </div>
          <button className="btn small" onClick={() => setModal('newfolder')}>
            <Icon name="plus" size={14} /> Dossier
          </button>
          <button className="btn small primary" onClick={() => inputRef.current?.click()}>
            <Icon name="upload" size={14} /> Importer
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files) startUpload(event.target.files);
              event.target.value = '';
            }}
          />
        </div>
      </div>

      {status && !status.online && (
        <div className="notice warn">
          <Icon name="info" size={16} />
          <div>
            <strong>Stockage hors ligne.</strong> Impossible de lister ou modifier les fichiers pour le moment.
          </div>
        </div>
      )}

      {error ? (
        <EmptyState icon="info" title="Dossier inaccessible" text={error} action={<button className="btn small" onClick={reload}>Réessayer</button>} />
      ) : loading ? (
        <div style={{ display: 'grid', placeItems: 'center', padding: 60, color: 'var(--faint)' }}>
          <Spinner size={22} />
        </div>
      ) : sorted.length === 0 ? (
        <EmptyState
          icon="folder"
          title={path ? 'Ce dossier est vide' : 'Ton espace est vide'}
          text={
            path
              ? 'Importe des fichiers ou crée un sous-dossier pour commencer.'
              : 'Importe tes premiers documents. Ils resteront sur le NAS, pas dans le cloud.'
          }
          action={
            <button className="btn small primary" onClick={() => inputRef.current?.click()}>
              <Icon name="upload" size={14} /> Importer un fichier
            </button>
          }
        />
      ) : view === 'grid' ? (
        <div className="tile-grid">
          {sorted.map((file) => (
            <FileTile
              key={file.path}
              file={file}
              selected={selected?.path === file.path}
              onOpen={open}
              onToggleFavorite={toggleFavorite}
            />
          ))}
        </div>
      ) : (
        <div className="list-view">
          <div className="list-head">
            <span />
            <span>Nom</span>
            <span className="hide-sm">Type</span>
            <span className="hide-sm">Taille</span>
            <span>Modifié</span>
          </div>
          {sorted.map((file) => (
            <FileRow
              key={file.path}
              file={file}
              selected={selected?.path === file.path}
              onOpen={open}
              onToggleFavorite={toggleFavorite}
            />
          ))}
        </div>
      )}

      {selected && (
        <Inspector
          file={selected}
          onClose={() => setSelected(null)}
          onRefresh={reload}
          onRename={(file) => {
            setSelected(file);
            setModal('rename');
          }}
          onMove={(file) => {
            setSelected(file);
            setModal('move');
          }}
          onDelete={(file) => {
            setSelected(file);
            setModal('delete');
          }}
        />
      )}

      {modal === 'newfolder' && (
        <PromptDialog
          title="Nouveau dossier"
          label="Nom du dossier"
          placeholder="Ex. Factures 2026"
          confirmLabel="Créer"
          busy={busy}
          onSubmit={createFolder}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'rename' && selected && (
        <PromptDialog
          title="Renommer"
          label="Nouveau nom"
          initialValue={selected.name}
          confirmLabel="Renommer"
          busy={busy}
          onSubmit={renameSelected}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'move' && selected && (
        <PromptDialog
          title="Déplacer"
          label="Dossier de destination (chemin depuis la racine)"
          initialValue={selected.path.split('/').slice(0, -1).join('/')}
          placeholder="Ex. Administratif/Factures"
          confirmLabel="Déplacer"
          busy={busy}
          onSubmit={moveSelected}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'delete' && selected && (
        <ConfirmDialog
          title="Mettre à la corbeille ?"
          text={`« ${selected.name} » sera déplacé dans la corbeille du NAS (.nexus-trash). Rien n'est effacé définitivement tout de suite.`}
          confirmLabel="Mettre à la corbeille"
          danger
          busy={busy}
          onConfirm={trashSelected}
          onClose={() => setModal(null)}
        />
      )}

      {dragOver && (
        <div className="drop-overlay">
          <div className="drop-card">
            <strong>Dépose pour importer</strong>
            <span>Vers {path || 'la racine de ton espace'}</span>
          </div>
        </div>
      )}

      {uploads.length > 0 && (
        <div className="upload-stack">
          {uploads.slice(-3).map((item) => (
            <div key={item.id} className="upload-item">
              <div className="upload-item-top">
                <span>{item.name}</span>
                <span>
                  {item.status === 'done'
                    ? 'Terminé'
                    : item.status === 'err'
                      ? item.error ?? 'Erreur'
                      : `${Math.round(item.progress * 100)} %`}
                </span>
              </div>
              <div className="upload-bar">
                <span style={{ width: `${Math.round(item.progress * 100)}%`, opacity: item.status === 'err' ? 0.4 : 1 }} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 18, fontSize: 11.5, color: 'var(--faint)' }}>
        {status?.online ? `${formatBytes(status.free)} libres sur ${formatBytes(status.total)}` : 'NAS indisponible'}
      </div>
    </div>
  );
}
