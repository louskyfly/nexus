import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

let ocrChecked = false;
let ocrOk = false;
let pdftoppmOk = false;

function binaryExists(binary: string): boolean {
  try {
    execFileSync(binary, ['--version'], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export function ocrAvailable(): boolean {
  if (!ocrChecked) {
    ocrChecked = true;
    ocrOk = binaryExists('tesseract');
    pdftoppmOk = binaryExists('pdftoppm');
  }
  return ocrOk;
}

export function ocrPdfAvailable(): boolean {
  ocrAvailable();
  return ocrOk && pdftoppmOk;
}

async function ocrImage(abs: string): Promise<string> {
  const { stdout } = await execFileAsync('tesseract', [abs, 'stdout', '-l', 'fra+eng', '--psm', '3'], {
    maxBuffer: 12 * 1024 * 1024,
    timeout: 120_000,
  });
  return stdout.replace(/\s+/g, ' ').trim();
}

async function ocrPdf(abs: string): Promise<string> {
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'nexus-ocr-'));
  try {
    const prefix = path.join(work, 'page');
    await execFileAsync('pdftoppm', ['-r', '180', '-png', '-f', '1', '-l', '8', abs, prefix], {
      timeout: 180_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const files = (await fsp.readdir(work)).filter((name) => name.toLowerCase().endsWith('.png')).sort();
    let text = '';
    for (const file of files) {
      text += `${await ocrImage(path.join(work, file))}\n`;
      if (text.length > 200_000) break;
    }
    return text.trim();
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function ocrDocument(abs: string, ext: string): Promise<string> {
  const normalized = ext.toLowerCase();
  if (['jpg', 'jpeg', 'png', 'tif', 'tiff', 'bmp', 'webp'].includes(normalized)) {
    return (await ocrImage(abs)).slice(0, 200_000);
  }
  if (normalized === 'pdf' && ocrPdfAvailable()) {
    return (await ocrPdf(abs)).slice(0, 200_000);
  }
  return '';
}

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'json',
  'html',
  'htm',
  'xml',
  'log',
  'rtf',
  'srt',
  'vtt',
]);

export const EXTRACTABLE = new Set([...TEXT_EXTENSIONS, 'pdf', 'docx']);

function stripHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripRtf(input: string): string {
  return input
    .replace(/\\'[0-9a-f]{2}/gi, ' ')
    .replace(/\\[a-z]+-?\d*\s?/gi, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function extractPdf(abs: string): Promise<string> {
  // Import dynamique : pdfjs-dist est lourd et n'est chargé que si un PDF est indexé.
  // @ts-ignore - le build legacy n'expose pas de types stables
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(await fsp.readFile(abs));
  const doc = await pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: true,
    disableFontFace: true,
  }).promise;

  let out = '';
  const pages = Math.min(doc.numPages, 80);
  for (let pageNumber = 1; pageNumber <= pages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    out += `${content.items.map((item: any) => item.str ?? '').join(' ')}\n`;
    page.cleanup();
    if (out.length > 300_000) break;
  }
  await doc.destroy();
  return out;
}

export async function extractText(abs: string, ext: string): Promise<string> {
  const normalized = ext.toLowerCase();

  if (TEXT_EXTENSIONS.has(normalized)) {
    const raw = await fsp.readFile(abs);
    const text = raw.toString('utf8');
    if (normalized === 'html' || normalized === 'htm') return stripHtml(text).slice(0, 200_000);
    if (normalized === 'rtf') return stripRtf(text).slice(0, 200_000);
    if (normalized === 'json' || normalized === 'xml') return text.replace(/\s+/g, ' ').slice(0, 200_000);
    return text.slice(0, 200_000);
  }

  if (normalized === 'docx') {
    const mammoth = (await import('mammoth')).default;
    const result = await mammoth.extractRawText({ path: abs });
    return result.value.replace(/\n{3,}/g, '\n\n').slice(0, 200_000);
  }

  if (normalized === 'pdf') {
    return (await extractPdf(abs)).slice(0, 200_000);
  }

  return '';
}

export const fileLabel = (ext: string) => (ext ? ext.toUpperCase() : path.extname(ext).toUpperCase());
