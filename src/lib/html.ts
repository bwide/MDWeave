import GithubSlugger from 'github-slugger';
import { getFileBytes } from './github';
import { docKindForPath, fileName } from './repo';
import { internalDocumentUrl } from './route';
import type { OutlineItem } from './types';

const MAX_ASSETS = 120;
const MAX_TOTAL_ASSET_BYTES = 24 * 1024 * 1024;
const MAX_SINGLE_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_CSS_DEPTH = 4;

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
  webm: 'video/webm',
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

function encodeRepoPath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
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

function isExternalReference(value: string): boolean {
  return /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/)/.test(value.trim());
}

async function replaceAsync(
  source: string,
  regex: RegExp,
  replacer: (match: RegExpMatchArray) => Promise<string>,
): Promise<string> {
  const matches = Array.from(source.matchAll(regex));
  if (matches.length === 0) return source;
  let output = '';
  let lastIndex = 0;
  for (const match of matches) {
    const index = match.index ?? 0;
    output += source.slice(lastIndex, index);
    output += await replacer(match);
    lastIndex = index + match[0].length;
  }
  output += source.slice(lastIndex);
  return output;
}

interface PrepareHtmlOptions {
  html: string;
  path: string;
  owner: string;
  repo: string;
  ref: string;
  token?: string | null;
  signal?: AbortSignal;
}

export interface PreparedHtml {
  srcdoc: string;
  outline: OutlineItem[];
  revoke: () => void;
  missingAssets: number;
}

export async function prepareHtmlDocument(options: PrepareHtmlOptions): Promise<PreparedHtml> {
  const { html, path, owner, repo, ref, token, signal } = options;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const objectUrls: string[] = [];
  const assetCache = new Map<string, Promise<string | null>>();
  const cssCache = new Map<string, Promise<string | null>>();
  const cssInProgress = new Set<string>();
  const slugger = new GithubSlugger();
  let assetCount = 0;
  let totalAssetBytes = 0;
  let missingAssets = 0;

  const createObjectUrl = (bytes: Uint8Array, type: string): string => {
    const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type });
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    return url;
  };

  const fetchAssetUrl = (assetPath: string): Promise<string | null> => {
    const cached = assetCache.get(assetPath);
    if (cached) return cached;
    const pending = (async (): Promise<string | null> => {
      if (assetCount >= MAX_ASSETS || totalAssetBytes >= MAX_TOTAL_ASSET_BYTES) {
        missingAssets += 1;
        return null;
      }
      assetCount += 1;
      try {
        const { bytes, size } = await getFileBytes(owner, repo, assetPath, ref, token, {
          maxBytes: MAX_SINGLE_ASSET_BYTES,
          signal,
        });
        if (totalAssetBytes + size > MAX_TOTAL_ASSET_BYTES) {
          missingAssets += 1;
          return null;
        }
        totalAssetBytes += size;
        return createObjectUrl(bytes, mimeTypeForPath(assetPath));
      } catch {
        missingAssets += 1;
        return null;
      }
    })();
    assetCache.set(assetPath, pending);
    return pending;
  };

  const fetchCssUrl = async (cssPath: string, depth: number): Promise<string | null> => {
    if (depth > MAX_CSS_DEPTH) return null;
    const cached = cssCache.get(cssPath);
    if (cached) return cached;
    if (cssInProgress.has(cssPath)) return null;

    const pending = (async (): Promise<string | null> => {
      cssInProgress.add(cssPath);
      try {
        const { bytes } = await getFileBytes(owner, repo, cssPath, ref, token, {
          maxBytes: MAX_SINGLE_ASSET_BYTES,
          signal,
        });
        const css = new TextDecoder('utf-8').decode(bytes);
        const rewritten = await rewriteCss(css, cssPath, depth + 1);
        return createObjectUrl(new TextEncoder().encode(rewritten), 'text/css');
      } catch {
        missingAssets += 1;
        return null;
      } finally {
        cssInProgress.delete(cssPath);
      }
    })();
    cssCache.set(cssPath, pending);
    return pending;
  };

  const rewriteCss = async (css: string, cssPath: string, depth: number): Promise<string> => {
    let output = await replaceAsync(css, /url\(\s*(['"]?)(.*?)\1\s*\)/g, async (match) => {
      const value = match[2].trim();
      if (!value || value.startsWith('#') || value.startsWith('data:') || value.startsWith('blob:')) return match[0];
      if (isExternalReference(value)) return match[0];
      const resolved = resolveRelativePath(cssPath, value);
      if (!resolved) return match[0];
      const url = resolved.toLowerCase().endsWith('.css')
        ? await fetchCssUrl(resolved, depth)
        : await fetchAssetUrl(resolved);
      return url ? `url("${url}")` : match[0];
    });

    output = await replaceAsync(output, /@import\s+(['"])([^'"]+)\1/g, async (match) => {
      const value = match[2].trim();
      if (isExternalReference(value)) return match[0];
      const resolved = resolveRelativePath(cssPath, value);
      if (!resolved) return match[0];
      const url = await fetchCssUrl(resolved, depth);
      return url ? `@import url("${url}")` : match[0];
    });

    return output;
  };

  const rewriteSrcset = async (srcset: string, basePath: string): Promise<string> => {
    if (srcset.includes('data:')) return srcset;
    const candidates = srcset.split(',').map((entry) => entry.trim()).filter(Boolean);
    const rewritten: string[] = [];
    for (const candidate of candidates) {
      const [url, ...descriptor] = candidate.split(/\s+/);
      if (!url) continue;
      if (isExternalReference(url) || url.startsWith('#')) {
        rewritten.push(candidate);
        continue;
      }
      const resolved = resolveRelativePath(basePath, url);
      const blobUrl = resolved ? await fetchAssetUrl(resolved) : null;
      if (blobUrl) rewritten.push([blobUrl, ...descriptor].join(' '));
    }
    return rewritten.length > 0 ? rewritten.join(', ') : srcset;
  };

  const assetAttribute = async (element: Element, attribute: string, basePath: string): Promise<void> => {
    const value = element.getAttribute(attribute);
    if (!value) return;
    const clean = value.trim();
    if (!clean || clean.startsWith('#') || clean.startsWith('data:') || clean.startsWith('blob:')) return;
    if (isExternalReference(clean)) return;
    const resolved = resolveRelativePath(basePath, clean);
    if (!resolved) return;
    const url = resolved.toLowerCase().endsWith('.css')
      ? await fetchCssUrl(resolved, 0)
      : await fetchAssetUrl(resolved);
    if (url) element.setAttribute(attribute, url);
  };

  const routeLink = (anchor: Element): void => {
    const rawHref = anchor.getAttribute('href');
    if (rawHref === null) return;
    const href = rawHref.trim();
    if (!href || href.startsWith('#')) return;
    if (/^(mailto:|tel:)/i.test(href)) return;
    if (/^(javascript:|data:|vbscript:)/i.test(href)) {
      anchor.removeAttribute('href');
      return;
    }

    const setExternal = (url: string): void => {
      anchor.setAttribute('href', url);
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    };

    if (/^https?:\/\//i.test(href)) {
      try {
        const url = new URL(href);
        const blobPrefix = `/${owner}/${repo}/blob/${ref}/`;
        const rawPrefix = `/${owner}/${repo}/${ref}/`;
        let targetPath: string | null = null;
        if (url.hostname === 'github.com' && url.pathname.startsWith(blobPrefix)) {
          targetPath = decodeSafe(url.pathname.slice(blobPrefix.length));
        } else if (url.hostname === 'raw.githubusercontent.com' && url.pathname.startsWith(rawPrefix)) {
          targetPath = decodeSafe(url.pathname.slice(rawPrefix.length));
        }
        if (targetPath && docKindForPath(targetPath)) {
          anchor.setAttribute('href', internalDocumentUrl({ owner, repo, ref, path: targetPath }));
          anchor.setAttribute('target', '_top');
          return;
        }
      } catch {
        // Fall through and treat as an external link.
      }
      setExternal(href);
      return;
    }

    if (href.startsWith('//')) {
      setExternal(`https:${href}`);
      return;
    }

    const resolved = resolveRelativePath(path, href);
    if (!resolved) return;
    if (docKindForPath(resolved)) {
      anchor.setAttribute('href', internalDocumentUrl({ owner, repo, ref, path: resolved }));
      anchor.setAttribute('target', '_top');
    } else {
      setExternal(`https://github.com/${owner}/${repo}/blob/${encodeURIComponent(ref)}/${encodeRepoPath(resolved)}`);
    }
  };

  doc.querySelectorAll('script, iframe, object, embed, form, base, applet').forEach((node) => node.remove());
  doc.querySelectorAll('meta[http-equiv]').forEach((node) => {
    const equiv = (node.getAttribute('http-equiv') ?? '').toLowerCase();
    if (equiv === 'refresh' || equiv === 'content-security-policy') node.remove();
  });

  const links = Array.from(doc.querySelectorAll('link'));
  await Promise.all(
    links.map(async (link) => {
      const rel = (link.getAttribute('rel') ?? '').toLowerCase();
      const href = link.getAttribute('href') ?? '';
      if (!rel.split(/\s+/).includes('stylesheet')) {
        link.remove();
        return;
      }
      if (isExternalReference(href)) return;
      const resolved = resolveRelativePath(path, href);
      if (!resolved) {
        link.remove();
        return;
      }
      const cssUrl = await fetchCssUrl(resolved, 0);
      if (!cssUrl) {
        link.remove();
        return;
      }
      const style = doc.createElement('style');
      style.setAttribute('data-mdweave-source', resolved);
      style.textContent = `@import url("${cssUrl}");`;
      link.replaceWith(style);
    }),
  );

  const allElements = Array.from(doc.querySelectorAll('*'));
  await Promise.all(
    allElements.map(async (element) => {
      const tag = element.tagName.toLowerCase();
      for (const attribute of Array.from(element.attributes)) {
        if (attribute.name.toLowerCase().startsWith('on')) element.removeAttribute(attribute.name);
      }
      if (element.hasAttribute('srcdoc')) element.removeAttribute('srcdoc');

      if (tag === 'style') {
        element.textContent = await rewriteCss(element.textContent ?? '', path, 0);
      }
      if (element.hasAttribute('style')) {
        element.setAttribute('style', await rewriteCss(element.getAttribute('style') ?? '', path, 0));
      }
      if (tag === 'a' || tag === 'area') {
        routeLink(element);
        return;
      }
      if (tag === 'link') return;

      if (element.hasAttribute('src')) await assetAttribute(element, 'src', path);
      if (element.hasAttribute('poster')) await assetAttribute(element, 'poster', path);
      if (element.hasAttribute('srcset')) {
        element.setAttribute('srcset', await rewriteSrcset(element.getAttribute('srcset') ?? '', path));
      }
      if (element.hasAttribute('href')) {
        const href = element.getAttribute('href') ?? '';
        if (!href.trim().startsWith('#')) await assetAttribute(element, 'href', path);
      }
    }),
  );

  const outline: OutlineItem[] = [];
  doc.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((heading) => {
    const text = (heading.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    let id = heading.getAttribute('id');
    if (!id) {
      id = slugger.slug(text);
      heading.setAttribute('id', id);
    } else {
      slugger.slug(id);
    }
    outline.push({ id, text, level: Math.min(6, Math.max(1, Number(heading.tagName.slice(1)) || 1)) });
  });

  const head = doc.head;
  const meta = doc.createElement('meta');
  meta.setAttribute('name', 'referrer');
  meta.setAttribute('content', 'no-referrer');
  head.prepend(meta);

  const srcdoc = `<!doctype html>\n${doc.documentElement.outerHTML}`;
  return {
    srcdoc,
    outline,
    missingAssets,
    revoke: () => {
      for (const url of objectUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke failures.
        }
      }
    },
  };
}
