export type FileEntry = {
  name: string;
  path: string;
  isDir: boolean;
  size: number | null;
  mtime: number;
  ext: string;
  favorite?: boolean;
  openedAt?: number;
};

export type Tag = {
  id: number;
  name: string;
  color: string;
  count: number;
};

export type IndexState = {
  running: boolean;
  space: string | null;
  scanned: number;
  total: number;
  indexed: number;
  extracted: number;
  startedAt: number;
  finishedAt: number;
  error: string;
};

export type Storage = {
  total: number;
  free: number;
  used: number;
};

export type HomeData = {
  space: { id: 'papa' | 'lucas'; name: string };
  source: { label: string; isNas: boolean };
  storage: Storage;
  status: {
    online: boolean;
    latencyMs: number;
    total: number;
    free: number;
    used: number;
    checkedAt: number;
  };
  recents: FileEntry[];
  favorites: FileEntry[];
  tags: Tag[];
  counts: { indexed: number; withText: number; tags: number };
  index: IndexState;
  ai: { configured: boolean };
};

export type SearchHit = FileEntry & {
  snippet: string;
  score: number;
};

export type SearchResponse = {
  query: string;
  total: number;
  results: SearchHit[];
  counts: { indexed: number; withText: number; tags: number };
};

export type Suggestion = {
  id: string;
  kind: 'move' | 'rename' | 'tag';
  path: string;
  name: string;
  size: number;
  target?: string;
  tag?: string;
  reason: string;
  confidence: number;
};

export type DuplicateGroup = {
  hash: string;
  size: number;
  items: { path: string; name: string; size: number; mtime: number }[];
};

export type AuditEntry = {
  id: number;
  action: string;
  path: string | null;
  detail: string | null;
  ok: boolean;
  at: number;
};

export type AiSource = { path: string; name: string; ext: string; snippet: string };

export type AiAnswer = {
  mode: 'ai' | 'local';
  answer: string;
  sources: AiSource[];
  provider?: string;
  model?: string;
  notice?: string;
};

export type AiStatus = {
  configured: boolean;
  consent: boolean;
  provider: string | null;
  model: string | null;
};

export type OcrStatus = { enabled: boolean; pdf: boolean };
