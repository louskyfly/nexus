import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icons';
import { formatBytes } from '../lib/format';
import { ApiError } from '../lib/api';

export type ToastTone = 'ok' | 'error';

export function toast(message: string, tone: ToastTone = 'ok') {
  window.dispatchEvent(new CustomEvent('nexus:toast', { detail: { message, tone } }));
}

export function errorToast(error: unknown) {
  toast(error instanceof ApiError || error instanceof Error ? error.message : 'Une erreur est survenue.', 'error');
}

export function Toasts() {
  const [items, setItems] = useState<{ id: number; message: string; tone: ToastTone }[]>([]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ message: string; tone: ToastTone }>).detail;
      const id = Date.now() + Math.random();
      setItems((current) => [...current, { id, ...detail }]);
      window.setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), 4200);
    };
    window.addEventListener('nexus:toast', handler);
    return () => window.removeEventListener('nexus:toast', handler);
  }, []);

  return (
    <div className="toasts" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast ${item.tone === 'error' ? 'error' : ''}`}>
          {item.message}
        </div>
      ))}
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <svg className="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M12 3a9 9 0 1 0 9 9" />
    </svg>
  );
}

export type NasStatus = {
  online: boolean;
  latencyMs: number;
  total: number;
  free: number;
  used: number;
  checkedAt: number;
};

export function StatusPill({ status, label }: { status: NasStatus | null; label: string }) {
  if (!status) {
    return (
      <span className="status-pill">
        <span className="status-dot" /> Vérification…
      </span>
    );
  }
  return (
    <span className="status-pill" title={`Vérifié à ${new Date(status.checkedAt).toLocaleTimeString('fr-FR')}`}>
      <span className={`status-dot ${status.online ? 'ok' : 'bad'}`} />
      {status.online ? `${label} · ${status.latencyMs} ms` : `${label} hors ligne`}
    </span>
  );
}

export function StorageRing({ used, total }: { used: number; total: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const ratio = total > 0 ? Math.min(1, Math.max(0, used / total)) : 0;
  const free = Math.max(0, total - used);

  return (
    <div className="ring" role="img" aria-label={`${formatBytes(used)} utilisés sur ${formatBytes(total)}`}>
      <svg width="104" height="104" viewBox="0 0 104 104">
        <circle cx="52" cy="52" r={radius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="7" />
        <circle
          cx="52"
          cy="52"
          r={radius}
          fill="none"
          stroke="url(#ringGradient)"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={`${circumference * ratio} ${circumference}`}
        />
        <defs>
          <linearGradient id="ringGradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#5fe3c0" />
            <stop offset="100%" stopColor="#9b8cff" />
          </linearGradient>
        </defs>
      </svg>
      <div className="ring-center">
        <strong>{total > 0 ? Math.round(ratio * 100) : 0}%</strong>
        <span>utilisé</span>
      </div>
    </div>
  );
}

export function EmptyState({
  icon = 'folder',
  title,
  text,
  action,
}: {
  icon?: string;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={24} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  text,
  confirmLabel = 'Confirmer',
  danger,
  onConfirm,
  onClose,
  busy,
}: {
  title: string;
  text: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
}) {
  return (
    <Modal title={title} onClose={onClose}>
      <p>{text}</p>
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose} disabled={busy}>
          Annuler
        </button>
        <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} disabled={busy}>
          {busy ? <Spinner /> : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function PromptDialog({
  title,
  label,
  initialValue = '',
  placeholder,
  confirmLabel = 'Valider',
  onSubmit,
  onClose,
  busy,
}: {
  title: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
  busy?: boolean;
}) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <Modal title={title} onClose={onClose}>
      <div className="field">
        <label htmlFor="prompt-input">{label}</label>
        <input
          id="prompt-input"
          ref={inputRef}
          className="input"
          value={value}
          placeholder={placeholder}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && value.trim()) onSubmit(value.trim());
          }}
        />
      </div>
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose} disabled={busy}>
          Annuler
        </button>
        <button className="btn primary" disabled={!value.trim() || busy} onClick={() => onSubmit(value.trim())}>
          {busy ? <Spinner /> : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
