import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatBytes, formatDate, formatRelative } from '../lib/format';
import type { AuditEntry, IndexState, OcrStatus, Storage } from '../lib/types';
import { ConfirmDialog, Spinner, errorToast, toast, type NasStatus } from '../components/Bits';
import { Icon } from '../components/Icons';

type StatusResponse = {
  nas: NasStatus;
  source: { label: string; isNas: boolean };
  storage: Storage;
  counts: { indexed: number; withText: number; tags: number };
  index: IndexState;
  ai: { configured: boolean; consent: boolean; provider: string | null; model: string | null };
  ocr: OcrStatus;
};

type Health = {
  version: string;
  authMode: string;
  ai: { configured: boolean; provider: string | null; model: string | null };
  ocr: OcrStatus;
};

const ACTION_LABELS: Record<string, string> = {
  login: 'Connexion',
  upload: 'Import',
  rename: 'Renommage',
  move: 'Déplacement',
  trash: 'Corbeille',
  download: 'Téléchargement',
  index_scan: 'Indexation',
  ai_ask: 'Question IA',
  ai_consent: 'Consentement IA',
  suggestion_apply: 'Classement',
  trash_purge: 'Purge corbeille',
};

export function Settings() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [purge, setPurge] = useState(false);

  const load = () => {
    api<StatusResponse>('/api/status').then(setStatus).catch(() => undefined);
    api<{ entries: AuditEntry[] }>('/api/audit')
      .then((data) => setAudit(data.entries))
      .catch(() => undefined);
  };

  useEffect(() => {
    load();
    api<Health>('/api/health').then(setHealth).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!status?.index.running) return;
    const timer = window.setInterval(load, 2500);
    return () => window.clearInterval(timer);
  }, [status?.index.running]);

  const scan = async () => {
    setBusy(true);
    try {
      await api('/api/index/scan', { method: 'POST' });
      toast('Indexation lancée.');
      load();
    } catch (error) {
      errorToast(error);
    } finally {
      setBusy(false);
    }
  };

  const toggleConsent = async () => {
    if (!status) return;
    try {
      await api('/api/ai/consent', {
        method: 'POST',
        body: JSON.stringify({ allowed: !status.ai.consent }),
      });
      load();
      toast(status.ai.consent ? 'Envoi externe désactivé.' : 'Envoi d’extraits autorisé.');
    } catch (error) {
      errorToast(error);
    }
  };

  const purgeTrash = async () => {
    setBusy(true);
    try {
      const result = await api<{ removed: number }>('/api/trash/purge', {
        method: 'POST',
        body: JSON.stringify({ days: 30 }),
      });
      setPurge(false);
      toast(`${result.removed} dossier(s) de corbeille supprimé(s).`);
      load();
    } catch (error) {
      errorToast(error);
    } finally {
      setBusy(false);
    }
  };

  const switchSpace = () => {
    const next = session?.space === 'papa' ? 'lucas' : 'papa';
    logout();
    navigate(`/login?space=${next}`);
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="eyebrow">Réglages</div>
          <h1 className="h1" style={{ fontSize: 30 }}>
            Ton espace, tes règles.
          </h1>
          <p className="sub">Compte, stockage, index, IA et sécurité de la passerelle.</p>
        </div>
      </div>

      <div className="settings-grid">
        <section className="glass card setting-card">
          <h3>Compte</h3>
          <p>Session locale de développement. En production, ce sera Firebase Authentication.</p>
          <dl className="kv">
            <dt>Nom</dt>
            <dd>{session?.name ?? '—'}</dd>
            <dt>Espace</dt>
            <dd>{session?.space === 'papa' ? 'Papa' : 'Lucas'}</dd>
            <dt>Mode</dt>
            <dd>{session?.mode ?? 'dev'}</dd>
            <dt>Session</dt>
            <dd>7 jours</dd>
          </dl>
          <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
            <button className="btn small" onClick={switchSpace}>
              <Icon name="user" size={14} /> Changer d'espace
            </button>
            <button className="btn small ghost" onClick={logout}>
              <Icon name="logout" size={14} /> Se déconnecter
            </button>
          </div>
        </section>

        <section className="glass card setting-card">
          <h3>Passerelle</h3>
          <p>Le serveur qui relie l'interface au stockage. C'est lui qui doit rester allumé, pas ton PC.</p>
          <dl className="kv">
            <dt>Version</dt>
            <dd>{health?.version ?? '—'}</dd>
            <dt>Authentification</dt>
            <dd>{health?.authMode ?? '—'}</dd>
            <dt>Source</dt>
            <dd>{status?.source.label ?? '—'}</dd>
            <dt>État</dt>
            <dd>
              {status?.nas.online ? (
                <span className="badge ok">en ligne · {status.nas.latencyMs} ms</span>
              ) : (
                <span className="badge bad">hors ligne</span>
              )}
            </dd>
            <dt>Capacité</dt>
            <dd>
              {formatBytes(status?.storage.used ?? 0)} / {formatBytes(status?.storage.total ?? 0)}
            </dd>
          </dl>
        </section>

        <section className="glass card setting-card">
          <h3>Index de recherche</h3>
          <p>Les textes extraits restent sur la passerelle. Rien n'est copié dans Firebase.</p>
          <dl className="kv">
            <dt>Fichiers</dt>
            <dd>{status?.counts.indexed ?? 0}</dd>
            <dt>Avec texte</dt>
            <dd>{status?.counts.withText ?? 0}</dd>
            <dt>Tags</dt>
            <dd>{status?.counts.tags ?? 0}</dd>
            <dt>OCR</dt>
            <dd>
              {health?.ocr.enabled ? (
                <span className="badge ok">{health.ocr.pdf ? 'images + PDF' : 'images'}</span>
              ) : (
                <span className="badge warn">non installé</span>
              )}
            </dd>
            <dt>État</dt>
            <dd>
              {status?.index.running
                ? `en cours · ${status.index.scanned}/${status.index.total}`
                : status?.index.finishedAt
                  ? `terminé le ${formatDate(status.index.finishedAt)}`
                  : 'jamais lancé'}
            </dd>
          </dl>
          <button className="btn small" style={{ marginTop: 16 }} onClick={scan} disabled={busy || status?.index.running}>
            {busy || status?.index.running ? <Spinner /> : <Icon name="sparkles" size={14} />}
            {status?.index.running ? 'Indexation…' : 'Indexer maintenant'}
          </button>
        </section>

        <section className="glass card setting-card">
          <h3>Assistant IA</h3>
          <p>
            Le fournisseur est configuré côté serveur. Sans autorisation, seuls des extraits restent locaux.
          </p>
          <dl className="kv">
            <dt>Fournisseur</dt>
            <dd>{status?.ai.provider ?? 'non configuré'}</dd>
            <dt>Modèle</dt>
            <dd>{status?.ai.model ?? '—'}</dd>
            <dt>Envoi externe</dt>
            <dd>
              {status?.ai.consent ? (
                <span className="badge warn">autorisé · extraits</span>
              ) : (
                <span className="badge ok">désactivé</span>
              )}
            </dd>
          </dl>
          <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
            <button className="btn small" onClick={toggleConsent} disabled={!status?.ai.configured}>
              {status?.ai.consent ? "Révoquer l'autorisation" : "Autoriser l'envoi d'extraits"}
            </button>
            <button className="btn small ghost" onClick={() => navigate('/organize')}>
              Voir le classement
            </button>
          </div>
        </section>

        <section className="glass card setting-card">
          <h3>Corbeille</h3>
          <p>
            Les fichiers supprimés vont dans <code>.nexus-trash</code> sur le stockage. Purge manuelle des éléments de
            plus de 30 jours.
          </p>
          <button className="btn small danger" onClick={() => setPurge(true)}>
            <Icon name="trash" size={14} /> Purger la corbeille
          </button>
        </section>

        <section className="glass card setting-card">
          <h3>Sécurité</h3>
          <p>Ce qui est en place dans cette version.</p>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.75 }}>
            <li>Jeton vérifié à chaque requête, expiration 7 jours.</li>
            <li>Racine imposée par le jeton, chemins et liens symboliques confinés.</li>
            <li>Upload découpé, média par clé signée, corbeille au lieu d'effacement.</li>
            <li>Limitation des tentatives de connexion et des questions IA.</li>
            <li>Journal des opérations sensibles, sans contenu de fichier.</li>
          </ul>
        </section>

        <section className="glass card setting-card" style={{ gridColumn: '1 / -1' }}>
          <h3>Journal</h3>
          <p>Les 12 dernières opérations de cet espace.</p>
          <div className="audit-list">
            {audit.length === 0 && <span className="file-count">Aucune opération enregistrée.</span>}
            {audit.slice(0, 12).map((entry) => (
              <div key={entry.id} className="audit-row">
                <span className={`status-dot ${entry.ok ? 'ok' : 'bad'}`} />
                <strong>{ACTION_LABELS[entry.action] ?? entry.action}</strong>
                <span className="audit-path">{entry.path ?? entry.detail ?? ''}</span>
                <span className="file-count">{formatRelative(entry.at)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {purge && (
        <ConfirmDialog
          title="Purger la corbeille ?"
          text="Tous les éléments placés dans .nexus-trash depuis plus de 30 jours seront supprimés définitivement du stockage. Cette action est irréversible."
          confirmLabel="Purger"
          danger
          busy={busy}
          onConfirm={purgeTrash}
          onClose={() => setPurge(false)}
        />
      )}
    </div>
  );
}
