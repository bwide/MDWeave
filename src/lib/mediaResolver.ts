import { GitHubError, getFileBytes } from './github';
import type { MediaKind, MediaRef } from './markdownMedia';
import { mimeTypeForPath } from './paths';

export type MediaLoadResult =
  | { url: string; kind: MediaKind }
  | { error: string };

export type MediaLoader = (ref: MediaRef) => Promise<MediaLoadResult>;

export interface MediaResolver {
  load: MediaLoader;
  dispose: () => void;
}

const MAX_ASSETS = 60;
const MAX_TOTAL_BYTES = 160 * 1024 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_VIDEO_BYTES = 60 * 1024 * 1024;

function describeMediaError(caught: unknown, ref: MediaRef): string {
  if (caught instanceof GitHubError) {
    if (caught.kind === 'auth' || caught.kind === 'forbidden' || caught.kind === 'not-found') {
      return `Could not load ${ref.target}. Check that the file exists and your token can read it.`;
    }
    return `Could not load ${ref.target}: ${caught.message}`;
  }
  return `Could not load ${ref.target}.`;
}

export function createMediaResolver(options: {
  owner: string;
  repo: string;
  ref: string;
  token?: string | null;
}): MediaResolver {
  const { owner, repo, ref, token } = options;
  let disposed = false;
  let assetCount = 0;
  let totalBytes = 0;
  const objectUrls: string[] = [];
  const cache = new Map<string, Promise<MediaLoadResult>>();

  const load: MediaLoader = (mediaRef) => {
    if (mediaRef.external) {
      return Promise.resolve({ url: mediaRef.target, kind: mediaRef.kind });
    }
    const path = mediaRef.resolvedPath;
    if (!path) {
      return Promise.resolve({ error: `Could not resolve ${mediaRef.target}.` });
    }

    const cacheKey = `${mediaRef.kind}:${path}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const pending = (async (): Promise<MediaLoadResult> => {
      if (disposed) return { error: 'Preview was closed.' };
      if (assetCount >= MAX_ASSETS || totalBytes >= MAX_TOTAL_BYTES) {
        return { error: 'Media preview limit reached for this document.' };
      }

      try {
        const maxBytes = mediaRef.kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
        const { bytes, size } = await getFileBytes(owner, repo, path, ref, token, { maxBytes });
        if (disposed) return { error: 'Preview was closed.' };
        if (totalBytes + size > MAX_TOTAL_BYTES) {
          return { error: 'Media preview limit reached for this document.' };
        }
        totalBytes += size;
        assetCount += 1;
        const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mimeTypeForPath(path) });
        const url = URL.createObjectURL(blob);
        objectUrls.push(url);
        return { url, kind: mediaRef.kind };
      } catch (caught) {
        return { error: describeMediaError(caught, mediaRef) };
      }
    })();

    cache.set(cacheKey, pending);
    return pending;
  };

  const dispose = () => {
    disposed = true;
    cache.clear();
    for (const url of objectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke failures during teardown.
      }
    }
    objectUrls.length = 0;
  };

  return { load, dispose };
}
