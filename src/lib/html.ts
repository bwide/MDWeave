import GithubSlugger from 'github-slugger';
import { bytesToDataUrl, textToDataUrl } from './embed';
import { getFileBytes } from './github';
import { mimeTypeForPath, resolveRelativePath } from './paths';
import { docKindForPath } from './repo';
import { internalDocumentUrl } from './route';
import type { OutlineItem } from './types';

const MAX_ASSETS = 120;
const MAX_TOTAL_ASSET_BYTES = 24 * 1024 * 1024;
const MAX_SINGLE_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_CSS_DEPTH = 4;

export { mimeTypeForPath, resolveRelativePath } from './paths';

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
  /** Emit a single-file document with data URLs instead of preview blob URLs. */
  standalone?: boolean;
}

export interface PreparedHtml {
  srcdoc: string;
  outline: OutlineItem[];
  revoke: () => void;
  missingAssets: number;
}

export async function prepareHtmlDocument(options: PrepareHtmlOptions): Promise<PreparedHtml> {
  const { html, path, owner, repo, ref, token, signal } = options;
  const standalone = options.standalone === true;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  const maxAssets = standalone ? 160 : MAX_ASSETS;
  const maxTotalAssetBytes = standalone ? 256 * 1024 * 1024 : MAX_TOTAL_ASSET_BYTES;
  const maxSingleAssetBytes = standalone ? 80 * 1024 * 1024 : MAX_SINGLE_ASSET_BYTES;

  const objectUrls: string[] = [];
  const assetCache = new Map<string, Promise<string | null>>();
  const externalAssetCache = new Map<string, Promise<string | null>>();
  const cssTextCache = new Map<string, Promise<string | null>>();
  const cssUrlCache = new Map<string, Promise<string | null>>();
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

  const encodeAssetUrl = (bytes: Uint8Array, type: string): string =>
    standalone ? bytesToDataUrl(bytes, type) : createObjectUrl(bytes, type);

  const encodeTextAssetUrl = (text: string, type: string): string =>
    standalone ? textToDataUrl(text, type) : createObjectUrl(new TextEncoder().encode(text), type);

  const fetchAssetUrl = (assetPath: string): Promise<string | null> => {
    const cached = assetCache.get(assetPath);
    if (cached) return cached;
    const pending = (async (): Promise<string | null> => {
      if (assetCount >= maxAssets || totalAssetBytes >= maxTotalAssetBytes) {
        missingAssets += 1;
        return null;
      }
      assetCount += 1;
      try {
        const { bytes, size } = await getFileBytes(owner, repo, assetPath, ref, token, {
          maxBytes: maxSingleAssetBytes,
          signal,
        });
        if (totalAssetBytes + size > maxTotalAssetBytes) {
          missingAssets += 1;
          return null;
        }
        totalAssetBytes += size;
        return encodeAssetUrl(bytes, mimeTypeForPath(assetPath));
      } catch {
        missingAssets += 1;
        return null;
      }
    })();
    assetCache.set(assetPath, pending);
    return pending;
  };

  const fetchExternalAssetUrl = (url: string): Promise<string | null> => {
    if (!standalone) return Promise.resolve(null);
    const cached = externalAssetCache.get(url);
    if (cached) return cached;
    const pending = (async (): Promise<string | null> => {
      if (assetCount >= maxAssets || totalAssetBytes >= maxTotalAssetBytes) {
        missingAssets += 1;
        return null;
      }
      assetCount += 1;
      try {
        const response = await fetch(url, { signal, credentials: 'omit', mode: 'cors' });
        if (!response.ok) throw new Error('Could not fetch external asset.');
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > maxSingleAssetBytes || totalAssetBytes + buffer.byteLength > maxTotalAssetBytes) {
          missingAssets += 1;
          return null;
        }
        totalAssetBytes += buffer.byteLength;
        const headerType = (response.headers.get('content-type') ?? '').split(';')[0].trim();
        const pathType = mimeTypeForPath(url);
        const type = headerType && headerType !== 'application/octet-stream' ? headerType : pathType;
        return bytesToDataUrl(new Uint8Array(buffer), type);
      } catch {
        missingAssets += 1;
        return null;
      }
    })();
    externalAssetCache.set(url, pending);
    return pending;
  };

  const fetchCssText = (cssPath: string, depth: number): Promise<string | null> => {
    if (depth > MAX_CSS_DEPTH) return Promise.resolve(null);
    const cached = cssTextCache.get(cssPath);
    if (cached) return cached;
    if (cssInProgress.has(cssPath)) return Promise.resolve(null);

    const pending = (async (): Promise<string | null> => {
      cssInProgress.add(cssPath);
      try {
        const { bytes } = await getFileBytes(owner, repo, cssPath, ref, token, {
          maxBytes: Math.min(maxSingleAssetBytes, 16 * 1024 * 1024),
          signal,
        });
        const css = new TextDecoder('utf-8').decode(bytes);
        return await rewriteCss(css, cssPath, depth + 1);
      } catch {
        missingAssets += 1;
        return null;
      } finally {
        cssInProgress.delete(cssPath);
      }
    })();
    cssTextCache.set(cssPath, pending);
    return pending;
  };

  const fetchCssUrl = (cssPath: string, depth: number): Promise<string | null> => {
    const cached = cssUrlCache.get(cssPath);
    if (cached) return cached;
    const pending = fetchCssText(cssPath, depth).then((css) =>
      css === null ? null : encodeTextAssetUrl(css, 'text/css'),
    );
    cssUrlCache.set(cssPath, pending);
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
    if (isExternalReference(clean)) {
      if (!standalone) return;
      if (!/^(?:https?:)?\/\//i.test(clean)) return;
      const url = await fetchExternalAssetUrl(clean.startsWith('//') ? `https:${clean}` : clean);
      if (url) element.setAttribute(attribute, url);
      return;
    }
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
      if (!standalone) {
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
    const hashIndex = href.indexOf('#');
    const suffix = hashIndex >= 0 ? href.slice(hashIndex) : '';
    if (!standalone && docKindForPath(resolved)) {
      anchor.setAttribute('href', internalDocumentUrl({ owner, repo, ref, path: resolved }));
      anchor.setAttribute('target', '_top');
    } else {
      setExternal(`https://github.com/${owner}/${repo}/blob/${encodeURIComponent(ref)}/${encodeRepoPath(resolved)}${standalone ? suffix : ''}`);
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
      if (standalone) {
        const css = await fetchCssText(resolved, 0);
        if (css === null) {
          link.remove();
          return;
        }
        const style = doc.createElement('style');
        style.setAttribute('data-mdweave-source', resolved);
        style.textContent = css;
        link.replaceWith(style);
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

  if (standalone) {
    if (!head.querySelector('meta[charset]')) {
      const charset = doc.createElement('meta');
      charset.setAttribute('charset', 'utf-8');
      head.prepend(charset);
    }
    if (!head.querySelector('meta[name="viewport"]')) {
      const viewport = doc.createElement('meta');
      viewport.setAttribute('name', 'viewport');
      viewport.setAttribute('content', 'width=device-width, initial-scale=1');
      const charset = head.querySelector('meta[charset]');
      head.insertBefore(viewport, charset?.nextSibling ?? head.firstChild);
    }
    if (!head.querySelector('meta[name="generator"]')) {
      const generator = doc.createElement('meta');
      generator.setAttribute('name', 'generator');
      generator.setAttribute('content', 'MDWeave');
      head.appendChild(generator);
    }
  }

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
