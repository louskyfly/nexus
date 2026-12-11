import { Icon, KIND_ICON } from './Icons';
import { rawUrl } from '../lib/api';
import { extensionLabel, formatBytes, formatRelative, kindOf } from '../lib/format';
import type { FileEntry } from '../lib/types';

export function KindBadge({ file, size = 46 }: { file: { isDir: boolean; ext: string }; size?: number }) {
  const kind = kindOf(file);
  const iconSize = Math.round(size * 0.46);
  return (
    <div className={`kind-badge kind-${kind}`} style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}>
      <Icon name={KIND_ICON[kind]} size={iconSize} strokeWidth={1.55} />
    </div>
  );
}

export function FileTile({
  file,
  selected,
  onOpen,
  onToggleFavorite,
}: {
  file: FileEntry;
  selected: boolean;
  onOpen: (file: FileEntry) => void;
  onToggleFavorite: (file: FileEntry) => void;
}) {
  const kind = kindOf(file);

  return (
    <button
      className={`tile ${selected ? 'selected' : ''}`}
      onClick={() => onOpen(file)}
      onDoubleClick={() => { if (!file.isDir) window.open(rawUrl(file.path), '_blank', 'noopener'); }}
      title={file.name}
    >
      <div className="tile-thumb">
        {kind === 'image' ? (
          <img src={rawUrl(file.path)} alt="" loading="lazy" />
        ) : (
          <Icon name={KIND_ICON[kind]} size={40} strokeWidth={1.35} className={`kind-icon kind-${kind}`} />
        )}
      </div>
      <span className="tile-name">{file.name}</span>
      <span className="tile-meta">
        <span>{extensionLabel(file)}</span>
        <span>{file.isDir ? '—' : formatBytes(file.size)}</span>
      </span>
      <span
        className={`tile-fav ${file.favorite ? 'on' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={file.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        onClick={(event) => {
          event.stopPropagation();
          onToggleFavorite(file);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.stopPropagation();
            onToggleFavorite(file);
          }
        }}
      >
        <Icon name="star" size={13} strokeWidth={1.7} />
      </span>
    </button>
  );
}

export function FileRow({
  file,
  selected,
  onOpen,
  onToggleFavorite,
}: {
  file: FileEntry;
  selected: boolean;
  onOpen: (file: FileEntry) => void;
  onToggleFavorite: (file: FileEntry) => void;
}) {
  return (
    <div
      className={`list-row ${selected ? 'selected' : ''}`}
      onClick={() => onOpen(file)}
      onDoubleClick={() => { if (!file.isDir) window.open(rawUrl(file.path), '_blank', 'noopener'); }}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => event.key === 'Enter' && onOpen(file)}
    >
      <KindBadge file={file} size={28} />
      <div className="list-name">
        <span>{file.name}</span>
      </div>
      <span className="list-col hide-sm">{extensionLabel(file)}</span>
      <span className="list-col hide-sm">{file.isDir ? '—' : formatBytes(file.size)}</span>
      <span className="list-col" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {formatRelative(file.mtime)}
        <button
          className="tile-fav"
          style={{ position: 'static', opacity: file.favorite ? 1 : 0, background: 'transparent', color: file.favorite ? '#ffd479' : undefined }}
          aria-label={file.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          onClick={(event) => {
            event.stopPropagation();
            onToggleFavorite(file);
          }}
        >
          <Icon name="star" size={13} />
        </button>
      </span>
    </div>
  );
}
