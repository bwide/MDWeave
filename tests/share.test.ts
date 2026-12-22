// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getFileBytes = vi.fn();

vi.mock('../src/lib/github', () => ({
  getFileBytes: (...args: unknown[]) => getFileBytes(...args),
}));

import { buildSharedPage, suggestShareFileName } from '../src/lib/share';

const encoder = new TextEncoder();

function asset(bytes: number[], path: string) {
  return { bytes: new Uint8Array(bytes), size: bytes.length, sha: path };
}

describe('suggestShareFileName', () => {
  it('turns a document path into a safe html filename', () => {
    expect(suggestShareFileName('README.md')).toBe('README.html');
    expect(suggestShareFileName('docs/My Guide!.md')).toBe('My-Guide.html');
    expect(suggestShareFileName('docs/.md')).toBe('Shared-page.html');
  });
});

describe('buildSharedPage for Markdown', () => {
  beforeEach(() => {
    getFileBytes.mockReset();
    getFileBytes.mockImplementation(async (_owner: string, _repo: string, path: string) => {
      if (path === 'docs/images/pic.png') return asset([137, 80, 78, 71], path);
      if (path === 'docs/videos/clip.mp4' || path === 'docs/media/raw.mp4') return asset([1, 2, 3, 4], path);
      throw new Error(`unexpected asset ${path}`);
    });
  });

  it('renders Markdown to a self-contained page with embedded image and video data', async () => {
    const markdown = `# Share Me

Intro with [guide](guide.md#start) and [site](https://example.com).

![A photo](images/pic.png)

[Watch clip](videos/clip.mp4)

| A | B |
| :-- | --: |
| 1 | 2 |

- [x] done

<video src="media/raw.mp4" controls onerror="alert(1)"></video>
<script>alert('no')</script>
`;

    const result = await buildSharedPage({
      kind: 'markdown',
      content: markdown,
      path: 'docs/README.md',
      owner: 'o',
      repo: 'r',
      ref: 'main',
      token: 't',
    });

    expect(result.fileName).toBe('README.html');
    expect(result.title).toBe('Share Me');
    expect(result.missingAssets).toBe(0);
    expect(result.embeddedAssets).toBe(3);

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(doc.querySelector('title')?.textContent).toBe('Share Me');
    expect(doc.querySelector('h1')?.getAttribute('id')).toBe('share-me');
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelector('video')?.hasAttribute('onerror')).toBe(false);

    const image = doc.querySelector('figure.mdweave-media img');
    expect(image?.getAttribute('src')).toBe('data:image/png;base64,iVBORw==');
    expect(image?.getAttribute('alt')).toBe('A photo');
    expect(doc.querySelector('figure.mdweave-media figcaption')?.textContent).toBe('A photo');

    const videos = Array.from(doc.querySelectorAll('video'));
    expect(videos).toHaveLength(2);
    expect(videos[0].getAttribute('src')).toBe('data:video/mp4;base64,AQIDBA==');
    expect(videos[0].hasAttribute('controls')).toBe(true);
    expect(videos[1].getAttribute('src')).toBe('data:video/mp4;base64,AQIDBA==');

    const guide = doc.querySelector('a[href*="docs/guide.md"]');
    expect(guide?.getAttribute('href')).toBe('https://github.com/o/r/blob/main/docs/guide.md#start');
    expect(guide?.getAttribute('target')).toBe('_blank');
    expect(guide?.getAttribute('rel')).toBe('noopener noreferrer');
    const site = doc.querySelector('a[href="https://example.com"]');
    expect(site?.getAttribute('target')).toBe('_blank');

    expect(doc.querySelector('table th')?.textContent).toBe('A');
    expect(doc.querySelector('table td')?.getAttribute('style')).toBe('text-align: left');
    expect(doc.querySelector('input[type="checkbox"]')?.hasAttribute('checked')).toBe(true);

    expect(getFileBytes).toHaveBeenCalledWith('o', 'r', 'docs/images/pic.png', 'main', 't', expect.anything());
  });

  it('embeds external media when fetch succeeds and falls back to the remote URL when it fails', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('ok.png')) {
        return {
          ok: true,
          headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'image/png' : null) },
          arrayBuffer: async () => new Uint8Array([9, 8, 7]).buffer,
        };
      }
      throw new Error('blocked by CORS');
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await buildSharedPage({
      kind: 'markdown',
      content: '![ok](https://cdn.example/ok.png)\n\n![bad](https://cdn.example/bad.png)\n',
      path: 'README.md',
      owner: 'o',
      repo: 'r',
      ref: 'main',
    });

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const images = Array.from(doc.querySelectorAll('img'));
    expect(images[0].getAttribute('src')).toBe('data:image/png;base64,CQgH');
    expect(images[1].getAttribute('src')).toBe('https://cdn.example/bad.png');
    expect(result.missingAssets).toBe(1);
    expect(result.embeddedAssets).toBe(1);
    vi.unstubAllGlobals();
  });

  it('records missing local assets without failing the page', async () => {
    getFileBytes.mockRejectedValue(new Error('not found'));
    const result = await buildSharedPage({
      kind: 'markdown',
      content: '![Missing](missing.png)\n\n# Still here\n',
      path: 'README.md',
      owner: 'o',
      repo: 'r',
      ref: 'main',
    });
    expect(result.missingAssets).toBe(1);
    expect(result.title).toBe('Still here');
    expect(result.html).toContain('Still here');
    expect(result.html).toContain('alt="Missing"');
  });
});

describe('buildSharedPage for HTML', () => {
  beforeEach(() => {
    getFileBytes.mockReset();
    getFileBytes.mockImplementation(async (_owner: string, _repo: string, path: string) => {
      if (path === 'docs/style.css') {
        const bytes = encoder.encode('body { background: url("hero.png"); }');
        return { bytes, size: bytes.length, sha: 'css' };
      }
      if (path === 'docs/hero.png') return asset([1, 2, 3], path);
      if (path === 'docs/clip.mp4') return asset([5, 6, 7], path);
      throw new Error(`unexpected asset ${path}`);
    });
  });

  it('inlines styles and embeds images, posters, and videos as data URLs', async () => {
    const html = `<!doctype html>
<html>
  <head>
    <title>Demo Page</title>
    <link rel="stylesheet" href="style.css">
  </head>
  <body onload="alert(1)">
    <h1 id="intro">Hi</h1>
    <img src="hero.png" alt="Hero">
    <video src="clip.mp4" poster="hero.png" controls></video>
    <a id="other" href="other.html">Other</a>
    <a id="external" href="https://example.com">External</a>
    <script>alert('no')</script>
  </body>
</html>`;

    const result = await buildSharedPage({
      kind: 'html',
      content: html,
      path: 'docs/page.html',
      owner: 'o',
      repo: 'r',
      ref: 'main',
    });

    expect(result.fileName).toBe('page.html');
    expect(result.title).toBe('Demo Page');
    expect(result.missingAssets).toBe(0);

    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(doc.querySelector('meta[charset]')?.getAttribute('charset')).toBe('utf-8');
    expect(doc.querySelector('meta[name="viewport"]')).not.toBeNull();
    expect(doc.querySelector('title')?.textContent).toBe('Demo Page');
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.body.hasAttribute('onload')).toBe(false);

    const style = doc.querySelector('style');
    expect(style?.textContent).toContain('url("data:image/png;base64,AQID")');
    expect(doc.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AQID');
    const video = doc.querySelector('video');
    expect(video?.getAttribute('src')).toBe('data:video/mp4;base64,BQYH');
    expect(video?.getAttribute('poster')).toBe('data:image/png;base64,AQID');
    expect(video?.hasAttribute('controls')).toBe(true);

    const other = doc.getElementById('other');
    expect(other?.getAttribute('href')).toBe('https://github.com/o/r/blob/main/docs/other.html');
    expect(other?.getAttribute('target')).toBe('_blank');
    expect(doc.getElementById('external')?.getAttribute('href')).toBe('https://example.com');
    expect(result.html).not.toContain('#/r/');
  });

  it('adds a fallback title when the HTML document has none', async () => {
    getFileBytes.mockReset();
    const result = await buildSharedPage({
      kind: 'html',
      content: '<html><body><h1>Body only</h1></body></html>',
      path: 'docs/notes.html',
      owner: 'o',
      repo: 'r',
      ref: 'main',
    });
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    expect(doc.querySelector('title')?.textContent).toBe('notes');
  });
});
