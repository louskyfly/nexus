import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { errorToast } from './Bits';
import type { AiAnswer, AiStatus } from '../lib/types';
import { Icon } from './Icons';

type Message = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  mode?: 'ai' | 'local';
  sources?: AiAnswer['sources'];
  notice?: string;
};

let nextId = 1;

export function Assistant() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadStatus = () => {
    api<AiStatus>('/api/ai/status')
      .then(setStatus)
      .catch(() => setStatus({ configured: false, consent: false, provider: null, model: null }));
  };

  useEffect(() => {
    if (open) loadStatus();
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  const send = async (value: string) => {
    const clean = value.trim();
    if (!clean || busy) return;
    setQuestion('');
    setMessages((current) => [...current, { id: nextId++, role: 'user', text: clean }]);
    setBusy(true);
    try {
      const answer = await api<AiAnswer>('/api/ai/ask', {
        method: 'POST',
        body: JSON.stringify({ question: clean }),
      });
      setMessages((current) => [
        ...current,
        {
          id: nextId++,
          role: 'assistant',
          text: answer.answer,
          mode: answer.mode,
          sources: answer.sources,
          notice: answer.notice,
        },
      ]);
    } catch (error) {
      errorToast(error);
      setMessages((current) => [
        ...current,
        { id: nextId++, role: 'assistant', text: "Je n'ai pas pu répondre. Réessaie dans un instant." },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const allowConsent = async () => {
    try {
      await api('/api/ai/consent', { method: 'POST', body: JSON.stringify({ allowed: true }) });
      loadStatus();
    } catch (error) {
      errorToast(error);
    }
  };

  const openSource = (path: string) => {
    const parent = path.split('/').slice(0, -1).join('/');
    navigate(`/files?path=${encodeURIComponent(parent)}&select=${encodeURIComponent(path)}`);
    setOpen(false);
  };

  return (
    <>
      {open && (
        <section className="assistant-panel" aria-label="Assistant Nexus">
          <header className="assistant-head">
            <span className="mini-orb" />
            <strong>Assistant Nexus</strong>
            <span>
              {busy
                ? 'réfléchit…'
                : status?.configured
                  ? status.consent
                    ? 'IA'
                    : 'IA · consentement'
                  : 'recherche locale'}
            </span>
            <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setOpen(false)} aria-label="Fermer">
              <Icon name="x" size={14} />
            </button>
          </header>

          <div className="assistant-messages" ref={scrollRef}>
            {messages.length === 0 && (
              <div className="assistant-intro">
                <p>
                  Pose une question sur tes documents. Je cherche dans l'index réel de ton espace et je cite mes
                  sources.
                </p>
                <div className="assistant-examples">
                  {['Trouve la facture EDF de septembre', 'Quels documents parlent de travaux ?', 'Où sont mes documents administratifs ?'].map(
                    (example) => (
                      <button key={example} onClick={() => send(example)}>
                        {example}
                      </button>
                    ),
                  )}
                </div>
                {!status?.configured && (
                  <p className="assistant-note">
                    Aucun fournisseur IA n'est configuré : je réponds uniquement avec les extraits trouvés, sans
                    inventer. Pour activer la synthèse, renseigne <code>AI_PROVIDER</code>, <code>AI_MODEL</code> et{' '}
                    <code>AI_API_KEY</code>.
                  </p>
                )}
              </div>
            )}

            {messages.map((message) => (
              <div key={message.id} className={`msg ${message.role}`}>
                <div className="msg-bubble">
                  {message.text}
                  {message.mode && (
                    <span className={`msg-mode ${message.mode}`}>
                      {message.mode === 'ai' ? 'IA' : 'extraits'}
                    </span>
                  )}
                </div>
                {message.sources && message.sources.length > 0 && (
                  <div className="msg-sources">
                    {message.sources.slice(0, 6).map((source) => (
                      <button key={source.path} onClick={() => openSource(source.path)} title={source.path}>
                        <Icon name="file" size={12} />
                        {source.name}
                      </button>
                    ))}
                  </div>
                )}
                {message.notice && <div className="msg-notice">{message.notice === 'no_provider' ? 'Sans IA : extraits réels uniquement.' : message.notice === 'no_consent' ? "Envoi externe non autorisé pour cet espace." : message.notice}</div>}
              </div>
            ))}

            {busy && (
              <div className="msg assistant">
                <div className="msg-bubble typing">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
          </div>

          {status?.configured && !status.consent && (
            <div className="consent-row">
              <div>
                <strong>Envoi externe désactivé.</strong>
                <span>Seuls des extraits seraient transmis à {status.provider}.</span>
              </div>
              <button className="btn small" onClick={allowConsent}>
                Autoriser
              </button>
            </div>
          )}

          <form
            className="assistant-foot"
            onSubmit={(event) => {
              event.preventDefault();
              send(question);
            }}
          >
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={status?.configured && status.consent ? 'Demande en langage naturel…' : 'Rechercher dans mes documents…'}
              disabled={busy}
            />
            <button className="btn primary icon-only" type="submit" disabled={busy || !question.trim()} aria-label="Envoyer">
              <Icon name="arrowUpRight" size={16} />
            </button>
          </form>
        </section>
      )}

      <button
        className="assistant-fab"
        onClick={() => setOpen((value) => !value)}
        aria-label="Ouvrir l'assistant"
        title="Assistant Nexus"
      >
        <Icon name="sparkles" size={22} strokeWidth={1.5} />
      </button>
    </>
  );
}
