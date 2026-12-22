import { getFileBytes } from './github';
import { mimeTypeForPath, resolveRelativePath } from './paths';

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  const type = mime.trim() || 'application/octet-stream';
  return `data:${type};base64,${bytesToBase64(bytes)}`;
}

export function textToDataUrl(text: string, mime: string): string {
  return bytesToDataUrl(new TextEncoder().encode(text), mime);
}

export interface EmbedAssetRequest {
  target: string;
  basePath: string;
  maxBytes?: number;
}

export interface EmbeddedAssetResult {
  url: string;
  embedded: boolean;
  missing: boolean;
  resolvedPath: string | null;
  external: boolean;
}

export interface AssetEmbedderOptions {
  owner: string;
  repo: string;
  ref: string;
  token?: string | null;
  signal?: AbortSignal;
  maxAssets?: number;
  maxTotalBytes?: number;
  maxSingleAssetBytes?: number;
  fetchExternal?: boolean;
}

export interface AssetEmbedder {
  embed: (request: EmbedAssetRequest) => Promise<EmbeddedAssetResult>;
  readonly missingAssets: number;
  readonly embeddedAssets: number;
}

const DEFAULT_MAX_ASSETS = 100;
const DEFAULT_MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_SINGLE_BYTES = 80 * 1024 * 1024;

function fallbackResult(
  target: string,
  options: { missing: boolean; resolvedPath?: string | null; external?: boolean },
): EmbeddedAssetResult {
  return {
    url: target,
    embedded: false,
    missing: options.missing,
    resolvedPath: options.resolvedPath ?? null,
    external: Boolean(options.external),
  };
}

function mimeFromHeaders(contentType: string | null, path: string | null): string | null {
  if (contentType) {
    const clean = contentType.split(';')[0].trim().toLowerCase();
    if (clean && clean !== 'application/octet-stream' && clean !== 'binary/octet-stream') return clean;
  }
  if (path) return mimeTypeForPath(path);
  return null;
}

function pathnameOf(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

export function createAssetEmbedder(options: AssetEmbedderOptions): AssetEmbedder {
  const {
    owner,
    repo,
    ref,
    token,
    signal,
    maxAssets = DEFAULT_MAX_ASSETS,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    maxSingleAssetBytes = DEFAULT_MAX_SINGLE_BYTES,
    fetchExternal = true,
  } = options;

  let assetCount = 0;
  let totalBytes = 0;
  let missingCount = 0;
  let embeddedCount = 0;
  const cache = new Map<string, Promise<EmbeddedAssetResult>>();

  const remember = (key: string, result: EmbeddedAssetResult): EmbeddedAssetResult => {
    if (result.embedded) embeddedCount += 1;
    if (result.missing) missingCount += 1;
    return result;
  };

  const loadRepoAsset = async (
    cacheKey: string,
    path: string,
    fallbackUrl: string,
    maxBytes: number,
  ): Promise<EmbeddedAssetResult> => {
    if (assetCount >= maxAssets || totalBytes >= maxTotalBytes) {
      return remember(cacheKey, fallbackResult(fallbackUrl, { missing: true, resolvedPath: path }));
    }
    assetCount += 1;
    try {
      const { bytes, size } = await getFileBytes(owner, repo, path, ref, token, { maxBytes, signal });
      if (totalBytes + size > maxTotalBytes) {
        return remember(cacheKey, fallbackResult(fallbackUrl, { missing: true, resolvedPath: path }));
      }
      totalBytes += size;
      return remember(cacheKey, {
        url: bytesToDataUrl(bytes, mimeTypeForPath(path)),
        embedded: true,
        missing: false,
        resolvedPath: path,
        external: false,
      });
    } catch {
      return remember(cacheKey, fallbackResult(fallbackUrl, { missing: true, resolvedPath: path }));
    }
  };

  const loadExternalAsset = async (
    cacheKey: string,
    url: string,
    maxBytes: number,
  ): Promise<EmbeddedAssetResult> => {
    if (!fetchExternal || typeof fetch !== 'function') {
      return fallbackResult(url, { missing: false, external: true });
    }
    if (assetCount >= maxAssets || totalBytes >= maxTotalBytes) {
      return remember(cacheKey, fallbackResult(url, { missing: true, external: true }));
    }
    assetCount += 1;
    try {
      const response = await fetch(url, { signal, credentials: 'omit', mode: 'cors' });
      if (!response.ok) {
        return remember(cacheKey, fallbackResult(url, { missing: true, external: true }));
      }
      const lengthHeader = response.headers.get('content-length');
      const declaredLength = lengthHeader ? Number(lengthHeader) : Number.NaN;
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        return remember(cacheKey, fallbackResult(url, { missing: true, external: true }));
      }
      const buffer = await response.arrayBuffer();
      const size = buffer.byteLength;
      if (size > maxBytes || totalBytes + size > maxTotalBytes) {
        return remember(cacheKey, fallbackResult(url, { missing: true, external: true }));
      }
      totalBytes += size;
      const path = pathnameOf(url);
      const mime = mimeFromHeaders(response.headers.get('content-type'), path) ?? 'application/octet-stream';
      return remember(cacheKey, {
        url: bytesToDataUrl(new Uint8Array(buffer), mime),
        embedded: true,
        missing: false,
        resolvedPath: null,
        external: true,
      });
    } catch {
      return remember(cacheKey, fallbackResult(url, { missing: true, external: true }));
    }
  };

  const embed = (request: EmbedAssetRequest): Promise<EmbeddedAssetResult> => {
    const rawTarget = request.target.trim();
    if (!rawTarget || rawTarget.startsWith('#') || rawTarget.startsWith('blob:')) {
      return Promise.resolve(fallbackResult(rawTarget, { missing: false }));
    }
    if (/^data:/i.test(rawTarget)) {
      return Promise.resolve({
        url: rawTarget,
        embedded: true,
        missing: false,
        resolvedPath: null,
        external: true,
      });
    }
    if (/^(?:javascript|vbscript):/i.test(rawTarget)) {
      return Promise.resolve(fallbackResult('', { missing: true }));
    }
    if (/^(?:mailto:|tel:)/i.test(rawTarget)) {
      return Promise.resolve(fallbackResult(rawTarget, { missing: false }));
    }

    const external = /^(?:https?:)?\/\//i.test(rawTarget);
    if (external) {
      const url = rawTarget.startsWith('//') ? `https:${rawTarget}` : rawTarget;
      const maxBytes = request.maxBytes ?? maxSingleAssetBytes;
      const cacheKey = `external:${url}:${maxBytes}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;
      const pending = loadExternalAsset(cacheKey, url, maxBytes);
      cache.set(cacheKey, pending);
      return pending;
    }

    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawTarget)) {
      return Promise.resolve(fallbackResult(rawTarget, { missing: false }));
    }

    const resolvedPath = resolveRelativePath(request.basePath, rawTarget);
    if (!resolvedPath) {
      return Promise.resolve(fallbackResult(rawTarget, { missing: true }));
    }
    const maxBytes = request.maxBytes ?? maxSingleAssetBytes;
    const cacheKey = `repo:${resolvedPath}:${maxBytes}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;
    const pending = loadRepoAsset(cacheKey, resolvedPath, rawTarget, maxBytes);
    cache.set(cacheKey, pending);
    return pending;
  };

  return {
    embed,
    get missingAssets() {
      return missingCount;
    },
    get embeddedAssets() {
      return embeddedCount;
    },
  };
}
