import { type SpaceId } from './config.js';
import { getDoc, getSetting, normalizeSearchTerm, searchDocs, setSetting } from './db.js';
import { HttpError } from './http-error.js';

export type AiSource = {
  path: string;
  name: string;
  ext: string;
  snippet: string;
};

export type AiAnswer = {
  mode: 'ai' | 'local';
  answer: string;
  sources: AiSource[];
  provider?: string;
  model?: string;
  notice?: string;
};

const SYSTEM = `Tu es l'assistant documentaire de Nexus, un cloud personnel.
Réponds en français, uniquement à partir des extraits fournis.
Cite chaque information avec le numéro du document entre crochets, par exemple [2].
Si l'information demandée n'est pas dans les extraits, dis-le clairement sans inventer.
Ne propose jamais de déplacer, renommer ou supprimer un fichier : tu peux seulement le suggérer, l'utilisateur confirmera.
Sois concis : 200 mots maximum.`;

export function aiConfig() {
  const provider = (process.env.AI_PROVIDER ?? '').trim().toLowerCase();
  const model = (process.env.AI_MODEL ?? '').trim();
  const key = (process.env.AI_API_KEY ?? '').trim();
  const baseUrl = (process.env.AI_BASE_URL ?? '').trim();
  return { provider, model, key, baseUrl };
}

export function aiReady(): boolean {
  const config = aiConfig();
  if (!config.provider || !config.model) return false;
  return config.provider === 'ollama' || Boolean(config.key);
}

export function aiConsent(space: SpaceId): boolean {
  return getSetting(`ai.consent.${space}`, '0') === '1';
}

export function setAiConsent(space: SpaceId, allowed: boolean) {
  setSetting(`ai.consent.${space}`, allowed ? '1' : '0');
}

function excerpt(body: string, question: string): string {
  if (!body) return '';
  if (body.length <= 1400) return body;
  const terms = normalizeSearchTerm(question)
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 2);
  const lower = body.toLowerCase();
  let position = -1;
  for (const term of terms) {
    position = lower.indexOf(term);
    if (position >= 0) break;
  }
  if (position < 0) return body.slice(0, 1400);
  return body.slice(Math.max(0, position - 400), position + 1000);
}

async function callOpenAiCompatible(
  provider: string,
  model: string,
  key: string,
  baseUrl: string,
  prompt: string,
): Promise<string> {
  const defaults: Record<string, string> = {
    openai: 'https://api.openai.com/v1',
    openrouter: 'https://openrouter.ai/api/v1',
    mistral: 'https://api.mistral.ai/v1',
    ollama: 'http://127.0.0.1:11434/v1',
  };
  const base = (baseUrl || defaults[provider] || defaults.openai).replace(/\/+$/, '');
  const response = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 700,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Fournisseur ${response.status} : ${detail}`);
  }
  const data: any = await response.json();
  return String(data?.choices?.[0]?.message?.content ?? '').trim();
}

async function callGemini(model: string, key: string, prompt: string): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(key)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 700 },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Gemini ${response.status} : ${detail}`);
  }
  const data: any = await response.json();
  return String(
    (data?.candidates?.[0]?.content?.parts ?? [])
      .map((part: any) => part?.text ?? '')
      .join('')
      .trim(),
  );
}

// Mots vides ignores dans une question en langage naturel.
const STOP_WORDS = new Set([
  'le','la','les','un','une','des','de','du','et','ou','a','au','aux','en','dans','sur','pour','par',
  'avec','sans','que','qui','quoi','quand','comment','pourquoi','est','sont','suis','es','etes','ai',
  'as','avons','avez','ont','je','tu','il','elle','on','nous','vous','ils','elles','mon','ma','mes',
  'ton','ta','tes','son','sa','ses','notre','nos','votre','vos','leur','leurs','ce','cet','cette',
  'ces','cela','ca','ceci','ne','pas','plus','moins','tres','bien','tout','tous','toute','toutes',
  'se','sous','entre','vers','chez','fait','faire','peux','peut','veux','veut','voudrais','savoir',
  'si','non','oui','trouve','trouver','cherche','chercher','montre','donne','liste','moi','toi','lui',
  'eux','y','the','of','and','to','in','is','it','for','on','with','what','where','how','do','does',
  'my','me','this','that',
]);
const GENERIC_WORDS = new Set(['fichier','fichiers','document','documents','dossier','dossiers','fichier.']);

function smartHits(space: SpaceId, question: string, limit = 8) {
  const raw = normalizeSearchTerm(question).match(/[\p{L}\p{N}]+/gu) ?? [];
  const withoutStop = raw.filter((term) => term.length >= 2 && !STOP_WORDS.has(term));
  const specific = withoutStop.filter((term) => !GENERIC_WORDS.has(term));
  const primary = specific.length ? specific : withoutStop.length ? withoutStop : raw;
  let hits = searchDocs(space, primary.slice(0, 8).join(' '), limit);
  if (hits.length === 0 && primary !== raw) {
    hits = searchDocs(space, raw.slice(0, 8).join(' '), limit);
  }
  if (hits.length === 0) {
    // Repli en OU : chaque mot est cherche seul, puis fusion sans doublons.
    const merged = new Map<string, ReturnType<typeof searchDocs>[number]>();
    for (const term of primary.slice(0, 10)) {
      for (const hit of searchDocs(space, term, limit)) {
        if (!merged.has(hit.path)) merged.set(hit.path, hit);
      }
    }
    hits = [...merged.values()].slice(0, limit);
  }
  return hits;
}

export async function ask(space: SpaceId, question: string): Promise<AiAnswer> {
  const hits = smartHits(space, question, 8);
  const sources: AiSource[] = hits.map((hit) => ({
    path: hit.path,
    name: hit.name,
    ext: hit.ext,
    snippet: hit.snippet,
  }));

  if (hits.length === 0) {
    return {
      mode: 'local',
      answer: `Je n'ai trouvé aucun document correspondant à « ${question} » dans ton espace. Essaie d'autres mots, ou lance une indexation depuis l'accueil.`,
      sources: [],
    };
  }

  const config = aiConfig();
  const consent = aiConsent(space);

  if (!aiReady() || !consent) {
    const names = hits.slice(0, 3).map((hit) => hit.name).join(', ');
    return {
      mode: 'local',
      answer:
        `${hits.length} document${hits.length > 1 ? 's' : ''} correspond${hits.length > 1 ? 'ent' : ''} à « ${question} ». ` +
        `Les plus pertinents : ${names}. ` +
        (!aiReady()
          ? "L'assistant IA n'est pas configuré : je te montre les extraits réels, sans rien inventer."
          : "L'envoi d'extraits à un fournisseur IA n'est pas autorisé pour cet espace."),
      sources,
      notice: !aiReady() ? 'no_provider' : 'no_consent',
    };
  }

  const context = hits
    .slice(0, 6)
    .map((hit, index) => {
      const doc = getDoc(space, hit.path);
      return `[${index + 1}] ${hit.name} (${hit.path})\n${excerpt(doc?.body ?? '', question)}`;
    })
    .join('\n\n');

  const prompt = `Question : ${question}\n\nExtraits disponibles :\n${context}`;

  try {
    const answer =
      config.provider === 'gemini'
        ? await callGemini(config.model, config.key, prompt)
        : await callOpenAiCompatible(config.provider, config.model, config.key, config.baseUrl, prompt);

    if (!answer) throw new Error('Réponse vide du fournisseur.');

    return {
      mode: 'ai',
      answer,
      sources,
      provider: config.provider,
      model: config.model,
    };
  } catch (error) {
    return {
      mode: 'local',
      answer:
        `Le fournisseur IA est indisponible. Voici les documents qui correspondent à « ${question} » : ` +
        hits
          .slice(0, 3)
          .map((hit) => hit.name)
          .join(', ') +
        '.',
      sources,
      notice: error instanceof Error ? error.message.slice(0, 200) : 'provider_error',
    };
  }
}

export async function summarize(space: SpaceId, rel: string): Promise<AiAnswer> {
  const doc = getDoc(space, rel);
  if (!doc) throw new HttpError(404, 'Document introuvable dans l’index. Lance une indexation.');

  const sources: AiSource[] = [{ path: doc.path, name: doc.name, ext: doc.ext, snippet: '' }];
  const body = doc.body.trim();

  if (!body) {
    return {
      mode: 'local',
      answer:
        "Aucun texte n'a été extrait de ce document. S'il s'agit d'un scan, installe l'OCR (Tesseract) puis relance l'indexation.",
      sources,
      notice: 'no_text',
    };
  }

  const config = aiConfig();
  const consent = aiConsent(space);

  if (!aiReady() || !consent) {
    return {
      mode: 'local',
      answer: `Synthèse IA non disponible. Voici le début du texte extrait :\n\n${body.slice(0, 900)}${body.length > 900 ? '…' : ''}`,
      sources,
      notice: !aiReady() ? 'no_provider' : 'no_consent',
    };
  }

  const prompt = `Résume le document suivant en 5 points maximum, en français, sans inventer.
Document : ${doc.name}
Chemin : ${doc.path}

${body.slice(0, 12_000)}`;

  try {
    const answer =
      config.provider === 'gemini'
        ? await callGemini(config.model, config.key, prompt)
        : await callOpenAiCompatible(config.provider, config.model, config.key, config.baseUrl, prompt);
    if (!answer) throw new Error('Réponse vide du fournisseur.');
    return { mode: 'ai', answer, sources, provider: config.provider, model: config.model };
  } catch (error) {
    return {
      mode: 'local',
      answer: `Le fournisseur IA est indisponible. Début du texte :\n\n${body.slice(0, 900)}${body.length > 900 ? '…' : ''}`,
      sources,
      notice: error instanceof Error ? error.message.slice(0, 200) : 'provider_error',
    };
  }
}
