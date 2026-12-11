export type SpaceId = 'papa' | 'lucas';

export type Session = {
  token: string;
  mediaKey: string;
  space: SpaceId;
  name: string;
  mode: string;
};

const KEY = 'nexus.session';

// Vide en local (même origine). En production : URL de la passerelle derrière le tunnel.
export const API_BASE = String(import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');

export function getSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (!parsed?.token || (parsed.space !== 'papa' && parsed.space !== 'lucas')) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: Session) {
  localStorage.setItem(KEY, JSON.stringify(session));
}

export function clearSession() {
  localStorage.removeItem(KEY);
}

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const session = getSession();
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (session) headers.set('Authorization', `Bearer ${session.token}`);

  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const text = await response.text();
  let payload: any = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (response.status === 401) {
    clearSession();
    if (location.pathname !== '/login') location.assign('/login');
    throw new ApiError(401, 'Session expirée. Reconnecte-toi.');
  }

  if (!response.ok) {
    throw new ApiError(response.status, payload?.error ?? `Erreur ${response.status}`);
  }

  return payload as T;
}

export function rawUrl(path: string): string {
  const session = getSession();
  return `${API_BASE}/api/fs/raw?path=${encodeURIComponent(path)}&mk=${encodeURIComponent(session?.mediaKey ?? '')}`;
}

export async function downloadFile(path: string, name: string) {
  const session = getSession();
  const response = await fetch(`${API_BASE}/api/fs/download?path=${encodeURIComponent(path)}`, {
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(response.status, payload?.error ?? 'Téléchargement impossible.');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function uploadFile(
  file: File,
  dir: string,
  onProgress: (sent: number, total: number) => void,
): Promise<void> {
  const session = getSession();
  if (!session) throw new ApiError(401, 'Session expirée.');

  const init = await api<{ id: string; chunkSize: number; totalChunks: number }>('/api/fs/upload/init', {
    method: 'POST',
    body: JSON.stringify({ path: dir, name: file.name, size: file.size }),
  });

  let sent = 0;
  for (let index = 0; index < init.totalChunks; index += 1) {
    const start = index * init.chunkSize;
    const chunk = file.slice(start, Math.min(file.size, start + init.chunkSize));
    const response = await fetch(`${API_BASE}/api/fs/upload/${init.id}/${index}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${session.token}`,
        'Content-Type': 'application/octet-stream',
      },
      body: chunk,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new ApiError(response.status, payload?.error ?? 'Envoi interrompu.');
    }
    sent += chunk.size;
    onProgress(sent, file.size);
  }

  await api(`/api/fs/upload/${init.id}/complete`, { method: 'POST' });
}
