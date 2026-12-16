import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GitHubError,
  commitFile,
  createBranch,
  getDocTree,
  validateToken,
} from '../src/lib/github';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('GitHub API client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates a token and maps the user', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ login: 'bwide', name: 'Wide', avatar_url: 'https://avatars.example/u', html_url: 'https://github.com/bwide' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const user = await validateToken('github_pat_test');
    expect(user).toEqual({
      login: 'bwide',
      name: 'Wide',
      avatarUrl: 'https://avatars.example/u',
      htmlUrl: 'https://github.com/bwide',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.github.com/user');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer github_pat_test');
  });

  it('commits a file with the expected body and returns new SHAs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ commit: { sha: 'commit-sha' }, content: { sha: 'blob-sha' } }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await commitFile({
      owner: 'bwide',
      repo: 'fellas_apps',
      branch: 'mdweave/edit',
      path: 'Apps/bikeFit/docs/a file.md',
      content: '## Hello\n\nCafé',
      sha: 'old-sha',
      message: 'Update doc',
      token: 'github_pat_test',
    });

    expect(result).toEqual({ commitSha: 'commit-sha', contentSha: 'blob-sha' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/bwide/fellas_apps/contents/Apps/bikeFit/docs/a%20file.md');
    expect(init.method).toBe('PUT');
    const body = JSON.parse(String(init.body));
    expect(body.branch).toBe('mdweave/edit');
    expect(body.sha).toBe('old-sha');
    expect(body.message).toBe('Update doc');
    expect(body.content).toBe(Buffer.from('## Hello\n\nCafé', 'utf8').toString('base64'));
  });

  it('marks a stale SHA conflict', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ message: 'docs/a.md does not match abc' }, 409));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      commitFile({
        owner: 'o',
        repo: 'r',
        branch: 'main',
        path: 'docs/a.md',
        content: 'x',
        sha: 'stale',
        message: 'Edit',
        token: 't',
      }),
    ).rejects.toMatchObject({ kind: 'conflict', status: 409 });
  });

  it('creates a branch from an existing ref', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ object: { sha: 'head-sha' } }))
      .mockResolvedValueOnce(jsonResponse({ ref: 'refs/heads/mdweave/edit' }));
    vi.stubGlobal('fetch', fetchMock);

    await createBranch('bwide', 'fellas_apps', 'main', 'mdweave/edit', 'token');
    const [refUrl] = fetchMock.mock.calls[0] as [string];
    expect(refUrl).toContain('/git/ref/heads/main');
    const [createUrl, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(createUrl).toContain('/git/refs');
    expect(JSON.parse(String(init.body))).toEqual({ ref: 'refs/heads/mdweave/edit', sha: 'head-sha' });
  });

  it('reports an existing branch clearly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ object: { sha: 'head-sha' } }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Reference already exists' }, 422));
    vi.stubGlobal('fetch', fetchMock);

    await expect(createBranch('o', 'r', 'main', 'taken', 'token')).rejects.toMatchObject({
      kind: 'conflict',
      message: 'The branch "taken" already exists. Choose another name.',
    });
  });

  it('falls back to a directory walk when the recursive tree is truncated', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/git/trees/main?recursive=1')) {
        return jsonResponse({ tree: [], truncated: true });
      }
      if (url.includes('/git/trees/main')) {
        return jsonResponse({
          tree: [
            { path: 'docs', type: 'tree', sha: 'tree-docs' },
            { path: 'src', type: 'tree', sha: 'tree-src' },
          ],
          truncated: false,
        });
      }
      if (url.includes('/git/trees/tree-docs')) {
        return jsonResponse({
          tree: [
            { path: 'nested', type: 'tree', sha: 'tree-nested' },
            { path: 'root.md', type: 'blob', sha: 'md-1', size: 10 },
          ],
          truncated: false,
        });
      }
      if (url.includes('/git/trees/tree-nested')) {
        return jsonResponse({
          tree: [{ path: 'page.html', type: 'blob', sha: 'html-1', size: 20 }],
          truncated: false,
        });
      }
      if (url.includes('/git/trees/tree-src')) {
        return jsonResponse({
          tree: [{ path: 'app.ts', type: 'blob', sha: 'ts-1', size: 30 }],
          truncated: false,
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const files = await getDocTree('o', 'r', 'main', 'token');
    expect(files).toEqual([
      { path: 'docs/root.md', sha: 'md-1', size: 10 },
      { path: 'docs/nested/page.html', sha: 'html-1', size: 20 },
    ]);
  });
});
