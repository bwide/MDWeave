import type {
  DocumentPayload,
  GitHubUser,
  RepoCoordinates,
  RepoInfo,
  TreeFile,
} from './types';
import { shouldSkipDirectory } from './repo';

const API_BASE = 'https://api.github.com';

export type GitHubErrorKind =
  | 'auth'
  | 'forbidden'
  | 'not-found'
  | 'rate-limit'
  | 'conflict'
  | 'network'
  | 'unknown';

export class GitHubError extends Error {
  status: number;
  kind: GitHubErrorKind;
  resetAt?: Date;

  constructor(message: string, options: { status?: number; kind?: GitHubErrorKind; resetAt?: Date } = {}) {
    super(message);
    this.name = 'GitHubError';
    this.status = options.status ?? 0;
    this.kind = options.kind ?? 'unknown';
    this.resetAt = options.resetAt;
  }
}

interface RequestOptions {
  token?: string | null;
  method?: string;
  body?: unknown;
  accept?: string;
  signal?: AbortSignal;
}

function normalizeToken(token?: string | null): string | null {
  const clean = token?.trim();
  return clean ? clean : null;
}

async function parseError(response: Response): Promise<GitHubError> {
  let apiMessage = '';
  try {
    const data = (await response.json()) as { message?: string };
    apiMessage = data.message ?? '';
  } catch {
    // Some GitHub error responses have no JSON body.
  }

  const remaining = response.headers.get('x-ratelimit-remaining');
  const resetHeader = response.headers.get('x-ratelimit-reset');
  const resetAt = resetHeader ? new Date(Number(resetHeader) * 1000) : undefined;
  const isRateLimit = response.status === 403 && (remaining === '0' || /rate limit/i.test(apiMessage));
  const lower = apiMessage.toLowerCase();

  if (response.status === 401) {
    return new GitHubError('GitHub rejected this token. It may have expired or been revoked.', {
      status: 401,
      kind: 'auth',
    });
  }
  if (isRateLimit) {
    const when = resetAt ? ` Try again after ${resetAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : '';
    return new GitHubError(
      `GitHub's API rate limit was reached.${when} Connect a token for a higher limit.`,
      { status: 403, kind: 'rate-limit', resetAt },
    );
  }
  if (response.status === 403) {
    if (/saml|sso/i.test(lower)) {
      return new GitHubError('This organization requires SSO. Authorize your token for the organization on GitHub, then try again.', {
        status: 403,
        kind: 'forbidden',
      });
    }
    return new GitHubError('GitHub denied access to this repository. Check that your token has Contents access.', {
      status: 403,
      kind: 'forbidden',
    });
  }
  if (response.status === 404) {
    return new GitHubError('Repository or file not found. It may be private, or your token may not have access.', {
      status: 404,
      kind: 'not-found',
    });
  }
  if (response.status === 409) {
    return new GitHubError('The file changed on GitHub since you opened it.', {
      status: 409,
      kind: 'conflict',
    });
  }
  if (response.status === 422) {
    if (/sha|does not match|already exists|reference/i.test(lower)) {
      return new GitHubError(apiMessage || 'The change conflicts with the current state of the repository.', {
        status: 422,
        kind: 'conflict',
      });
    }
    return new GitHubError(apiMessage || 'GitHub could not complete the request.', {
      status: 422,
      kind: 'unknown',
    });
  }
  return new GitHubError(apiMessage || `GitHub request failed (${response.status}).`, {
    status: response.status,
    kind: 'unknown',
  });
}

async function requestRaw(path: string, options: RequestOptions = {}): Promise<Response> {
  const token = normalizeToken(options.token);
  const headers: Record<string, string> = {
    Accept: options.accept ?? 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new GitHubError('Could not reach GitHub. Check your internet connection and try again.', {
      kind: 'network',
    });
  }

  if (!response.ok) throw await parseError(response);
  return response;
}

async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await requestRaw(path, options);
  return (await response.json()) as T;
}

function encodePath(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function encodeRefPath(ref: string): string {
  return ref
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

interface ContentsResponse {
  type: string;
  sha: string;
  size: number;
  content?: string;
  encoding?: string;
}

interface BlobResponse {
  sha: string;
  size: number;
  content: string;
  encoding: string;
}

export async function validateToken(token: string, signal?: AbortSignal): Promise<GitHubUser> {
  const data = await requestJson<{
    login: string;
    name: string | null;
    avatar_url: string;
    html_url: string;
  }>('/user', { token, signal });
  return {
    login: data.login,
    name: data.name,
    avatarUrl: data.avatar_url,
    htmlUrl: data.html_url,
  };
}

export async function getRepo(
  owner: string,
  repo: string,
  token?: string | null,
  signal?: AbortSignal,
): Promise<RepoInfo> {
  const data = await requestJson<{
    default_branch: string;
    private: boolean;
    html_url: string;
    description: string | null;
  }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, { token, signal });
  return {
    owner,
    repo,
    defaultBranch: data.default_branch,
    isPrivate: data.private,
    htmlUrl: data.html_url,
    description: data.description,
  };
}

export async function getBranches(
  owner: string,
  repo: string,
  token?: string | null,
  signal?: AbortSignal,
): Promise<string[]> {
  const data = await requestJson<Array<{ name: string }>>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`,
    { token, signal },
  );
  return data.map((branch) => branch.name);
}

interface GitTreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

async function getTreeLevel(
  owner: string,
  repo: string,
  treeish: string,
  token: string | null,
  recursive: boolean,
  signal?: AbortSignal,
): Promise<{ tree: GitTreeEntry[]; truncated: boolean }> {
  const suffix = recursive ? '?recursive=1' : '';
  return requestJson<{ tree: GitTreeEntry[]; truncated?: boolean }>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(treeish)}${suffix}`,
    { token, signal },
  ).then((data) => ({ tree: data.tree ?? [], truncated: Boolean(data.truncated) }));
}

async function walkTree(
  owner: string,
  repo: string,
  ref: string,
  token: string | null,
  signal?: AbortSignal,
): Promise<TreeFile[]> {
  const files: TreeFile[] = [];
  const queue: Array<{ treeish: string; prefix: string }> = [{ treeish: ref, prefix: '' }];
  let visited = 0;

  while (queue.length > 0 && visited < 2500) {
    const current = queue.shift() as { treeish: string; prefix: string };
    visited += 1;
    const { tree } = await getTreeLevel(owner, repo, current.treeish, token, false, signal);
    for (const entry of tree) {
      const fullPath = current.prefix ? `${current.prefix}/${entry.path}` : entry.path;
      if (entry.type === 'tree') {
        if (!shouldSkipDirectory(entry.path)) queue.push({ treeish: entry.sha, prefix: fullPath });
      } else if (entry.type === 'blob') {
        const lower = entry.path.toLowerCase();
        if (lower.endsWith('.md') || lower.endsWith('.html')) {
          files.push({ path: fullPath, sha: entry.sha, size: entry.size });
        }
      }
    }
  }
  return files;
}

export async function getDocTree(
  owner: string,
  repo: string,
  ref: string,
  token?: string | null,
  signal?: AbortSignal,
): Promise<TreeFile[]> {
  const cleanToken = normalizeToken(token);
  const { tree, truncated } = await getTreeLevel(owner, repo, ref, cleanToken, true, signal);
  if (truncated) {
    return walkTree(owner, repo, ref, cleanToken, signal);
  }
  return tree
    .filter((entry) => entry.type === 'blob')
    .map((entry) => ({ path: entry.path, sha: entry.sha, size: entry.size }));
}

export async function getFile(
  owner: string,
  repo: string,
  path: string,
  ref: string,
  token?: string | null,
  signal?: AbortSignal,
): Promise<DocumentPayload> {
  const data = await requestJson<ContentsResponse>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
    { token, signal },
  );
  if (Array.isArray(data) || data.type !== 'file') {
    throw new GitHubError('That path is not a file.', { kind: 'unknown' });
  }

  let bytes: Uint8Array;
  if (typeof data.content === 'string' && data.encoding === 'base64') {
    bytes = decodeBase64(data.content);
  } else {
    const blob = await requestJson<BlobResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${data.sha}`,
      { token, signal },
    );
    bytes = decodeBase64(blob.content);
  }

  return { path, sha: data.sha, content: decodeUtf8(bytes), size: data.size };
}

export interface FileBytes {
  bytes: Uint8Array;
  size: number;
  sha: string;
}

export async function getFileBytes(
  owner: string,
  repo: string,
  path: string,
  ref: string,
  token?: string | null,
  options: { maxBytes?: number; signal?: AbortSignal } = {},
): Promise<FileBytes> {
  const maxBytes = options.maxBytes ?? 8 * 1024 * 1024;
  const contents = await requestJson<ContentsResponse>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
    { token, signal: options.signal },
  );
  if (Array.isArray(contents) || contents.type !== 'file') {
    throw new GitHubError('That path is not a file.', { kind: 'unknown' });
  }
  if (contents.size > maxBytes) {
    throw new GitHubError('This file is too large to preview.', { kind: 'unknown' });
  }
  if (typeof contents.content === 'string' && contents.encoding === 'base64') {
    const bytes = decodeBase64(contents.content);
    return { bytes, size: contents.size, sha: contents.sha };
  }
  const blob = await requestJson<BlobResponse>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${contents.sha}`,
    { token, signal: options.signal },
  );
  if (blob.size > maxBytes) {
    throw new GitHubError('This file is too large to preview.', { kind: 'unknown' });
  }
  const bytes = decodeBase64(blob.content);
  return { bytes, size: blob.size, sha: contents.sha };
}

export async function getFileText(
  owner: string,
  repo: string,
  path: string,
  ref: string,
  token?: string | null,
  options: { maxBytes?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const { bytes } = await getFileBytes(owner, repo, path, ref, token, options);
  return decodeUtf8(bytes);
}

interface RefResponse {
  object: { sha: string };
}

export async function createBranch(
  owner: string,
  repo: string,
  fromBranch: string,
  newBranch: string,
  token: string,
  signal?: AbortSignal,
): Promise<void> {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const refData = await requestJson<RefResponse>(`${base}/git/ref/heads/${encodeRefPath(fromBranch)}`, {
    token,
    signal,
  });
  try {
    await requestJson(`${base}/git/refs`, {
      token,
      method: 'POST',
      signal,
      body: { ref: `refs/heads/${newBranch}`, sha: refData.object.sha },
    });
  } catch (error) {
    if (error instanceof GitHubError && error.status === 422) {
      const message = /already exists|reference/i.test(error.message)
        ? `The branch "${newBranch}" already exists. Choose another name.`
        : error.message;
      throw new GitHubError(message, { status: 422, kind: 'conflict' });
    }
    throw error;
  }
}

export interface CommitResult {
  commitSha: string;
  contentSha: string;
}

export async function commitFile(params: {
  owner: string;
  repo: string;
  branch: string;
  path: string;
  content: string;
  sha: string | null;
  message: string;
  token: string;
  signal?: AbortSignal;
}): Promise<CommitResult> {
  const { owner, repo, branch, path, content, sha, message, token, signal } = params;
  const body: Record<string, string> = {
    message,
    content: encodeBase64(content),
    branch,
  };
  if (sha) body.sha = sha;

  const data = await requestJson<{ commit: { sha: string }; content: { sha: string } }>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodePath(path)}`,
    { token, method: 'PUT', body, signal },
  );
  return { commitSha: data.commit.sha, contentSha: data.content.sha };
}

export function validateBranchName(name: string): string | null {
  const clean = name.trim();
  if (!clean) return 'Enter a branch name.';
  if (/\s/.test(clean)) return 'Branch names cannot contain spaces.';
  if (clean.startsWith('/') || clean.endsWith('/') || clean.endsWith('.lock')) return 'That branch name is not valid.';
  if (/\.\./.test(clean) || /[~^:?*[\\]/.test(clean)) return 'That branch name contains characters GitHub does not allow.';
  return null;
}
