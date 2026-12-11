import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatBytes } from '../lib/format';
import type { IndexState, Storage } from '../lib/types';
import { StatusPill, Toasts, type NasStatus } from './Bits';
import { Icon } from './Icons';
import { Assistant } from './Assistant';

type StatusData = {
  nas: NasStatus;
  source: { label: string; isNas: boolean };
  storage: Storage;
  counts: { indexed: number; withText: number; tags: number };
  index: IndexState;
};

const NAV = [
  { to: '/', label: 'Accueil', icon: 'home', end: true },
  { to: '/files', label: 'Fichiers', icon: 'folder', end: false },
  { to: '/search', label: 'Recherche', icon: 'search', end: false },
  { to: '/organize', label: 'Organisation', icon: 'sparkles', end: false },
  { to: '/settings', label: 'Réglages', icon: 'settings', end: false },
];

const TITLES: Record<string, string> = {
  '/': 'Accueil',
  '/files': 'Fichiers',
  '/search': 'Recherche',
  '/organize': 'Organisation',
  '/settings': 'Réglages',
};

export function Shell() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [status, setStatus] = useState<StatusData | null>(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      api<StatusData>('/api/status')
        .then((data) => alive && setStatus(data))
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 30_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submitSearch = () => {
    if (!query.trim()) return;
    navigate(`/search?q=${encodeURIComponent(query.trim())}`);
  };

  const switchSpace = (space: 'papa' | 'lucas') => {
    if (space === session?.space) {
      navigate('/');
      return;
    }
    logout();
    navigate(`/login?space=${space}`);
  };

  const spaceLabel = session?.space === 'papa' ? 'Papa' : 'Lucas';

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" />
          <span className="brand-name">NEXUS</span>
        </div>

        <div className="side-scroll">
          <nav className="side-section" aria-label="Navigation principale">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                title={item.label}
              >
                <Icon name={item.icon} className="nav-icon" />
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="side-section">
            <div className="side-label">Espaces</div>
            {(['papa', 'lucas'] as const).map((space) => (
              <button
                key={space}
                className={`nav-item ${session?.space === space ? 'active' : ''}`}
                onClick={() => switchSpace(space)}
                title={space === 'papa' ? 'Espace Papa' : 'Espace Lucas'}
              >
                <span className={`space-dot ${space}`} />
                <span>{space === 'papa' ? 'Papa' : 'Lucas'}</span>
                {session?.space === space && <span className="badge-count">actif</span>}
              </button>
            ))}
          </div>
        </div>

        <div className="side-foot">
          <div className="storage-mini">
            <div className="storage-mini-top">
              <span>Stockage</span>
              <span>{status ? `${Math.round((status.storage.used / Math.max(1, status.storage.total)) * 100)} %` : '—'}</span>
            </div>
            <div className="storage-mini-bar">
              <span
                style={{
                  width: status
                    ? `${Math.min(100, (status.storage.used / Math.max(1, status.storage.total)) * 100)}%`
                    : '0%',
                }}
              />
            </div>
            <div className="storage-mini-top" style={{ marginTop: 8, marginBottom: 0 }}>
              <span>{formatBytes(status?.storage.used ?? 0)}</span>
              <span>{formatBytes(status?.storage.free ?? 0)} libres</span>
            </div>
          </div>

          <button className="user-chip" onClick={() => navigate('/settings')} title="Réglages du compte">
            <span className="avatar">{spaceLabel?.[0]}</span>
            <span className="user-meta">
              <strong>{session?.name ?? spaceLabel}</strong>
              <span>Espace {spaceLabel}</span>
            </span>
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <span className="topbar-title">{TITLES[location.pathname] ?? 'Nexus'}</span>
          <div className="topbar-search">
            <div className="search-field">
              <Icon name="search" />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && submitSearch()}
                placeholder="Rechercher un fichier, un contenu…"
                aria-label="Recherche globale"
              />
              <span className="kbd">⌘K</span>
            </div>
          </div>
          <StatusPill status={status?.nas ?? null} label={status?.source.label ?? 'Stockage'} />
        </header>

        <div className="content">
          <Outlet context={{ status, reloadStatus: () => api<StatusData>('/api/status').then(setStatus).catch(() => undefined) }} />
        </div>
      </main>

      <nav className="mobile-nav" aria-label="Navigation mobile">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `mobile-nav-item ${isActive ? 'active' : ''}`}
          >
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <Assistant />
      <Toasts />
    </div>
  );
}
