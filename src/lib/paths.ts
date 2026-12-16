import { fileName } from './repo';

const MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  css: 'text/css',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  json: 'application/json',
};

export function mimeTypeForPath(path: string): string {
  const name = fileName(path).toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot === -1 ? '' : name.slice(dot + 1);
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function resolveRelativePath(baseFilePath: string, reference: string): string | null {
  let ref = reference.trim();
  if (!ref) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ref) || ref.startsWith('//')) return null;
  const hashIndex = ref.indexOf('#');
  if (hashIndex !== -1) ref = ref.slice(0, hashIndex);
  const queryIndex = ref.indexOf('?');
  if (queryIndex !== -1) ref = ref.slice(0, queryIndex);
  if (!ref) return baseFilePath;
  ref = decodeSafe(ref);

  const startsAtRoot = ref.startsWith('/');
  const baseParts = startsAtRoot ? [] : baseFilePath.split('/').slice(0, -1);
  const stack = [...baseParts];
  for (const part of ref.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.length > 0 ? stack.join('/') : null;
}
