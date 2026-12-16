// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getFileBytes = vi.fn();

vi.mock('../src/lib/github', () => ({
  getFileBytes: (...args: unknown[]) => getFileBytes(...args),
}));

import { prepareHtmlDocument } from '../src/lib/html';

const encoder = new TextEncoder();

describe('prepareHtmlDocument', () => {
  beforeEach(() => {
    getFileBytes.mockReset();
    let counter = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test-${++counter}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    getFileBytes.mockImplementation(async (_owner: string, _repo: string, path: string) => {
      if (path === 'docs/style.css') {
        const bytes = encoder.encode('body { background: url("img/bg.png"); }');
        return { bytes, size: bytes.length, sha: 'css' };
      }
      if (path === 'docs/img/bg.png' || path === 'docs/hero.png') {
        const bytes = new Uint8Array([1, 2, 3]);
        return { bytes, size: 3, sha: 'img' };
      }
      throw new Error(`unexpected asset ${path}`);
    });
  });

  it('renders safely, rewrites assets, and routes document links', async () => {
    const html = `<!doctype html>
<html>
  <head>
    <meta http-equiv="refresh" content="0;url=https://evil.example">
    <link rel="stylesheet" href="style.css">
    <link rel="icon" href="favicon.ico">
  </head>
  <body onload="alert(1)">
    <script>alert('no')</script>
    <h1 id="intro">Intro</h1>
    <h2>Getting <em>started</em></h2>
    <img src="hero.png" alt="Hero">
    <a id="internal" href="guide.html#part">Guide</a>
    <a id="markdown" href="notes.md">Notes</a>
    <a id="external" href="https://example.com">External</a>
    <a id="asset" href="report.pdf">Report</a>
    <a id="anchor" href="#intro">Top</a>
  </body>
</html>`;

    const result = await prepareHtmlDocument({
      html,
      path: 'docs/page.html',
      owner: 'bwide',
      repo: 'fellas_apps',
      ref: 'main',
      token: 'test-token',
    });

    const parsed = new DOMParser().parseFromString(result.srcdoc, 'text/html');
    expect(parsed.querySelector('script')).toBeNull();
    expect(parsed.querySelector('iframe')).toBeNull();
    expect(parsed.querySelector('meta[http-equiv="refresh"]')).toBeNull();
    expect(parsed.body.hasAttribute('onload')).toBe(false);
    expect(parsed.querySelector('link[rel="icon"]')).toBeNull();

    const style = parsed.querySelector('style');
    expect(style?.textContent).toContain('url("blob:test-');
    expect(parsed.querySelector('img')?.getAttribute('src')).toBe('blob:test-3');
    expect(getFileBytes).toHaveBeenCalledWith('bwide', 'fellas_apps', 'docs/hero.png', 'main', 'test-token', expect.anything());

    const internal = parsed.getElementById('internal');
    expect(internal?.getAttribute('target')).toBe('_top');
    expect(internal?.getAttribute('href')).toContain('#/r/bwide/fellas_apps?ref=main&path=docs%2Fguide.html');
    const markdown = parsed.getElementById('markdown');
    expect(markdown?.getAttribute('href')).toContain('path=docs%2Fnotes.md');
    const external = parsed.getElementById('external');
    expect(external?.getAttribute('target')).toBe('_blank');
    expect(external?.getAttribute('rel')).toBe('noopener noreferrer');
    const asset = parsed.getElementById('asset');
    expect(asset?.getAttribute('href')).toBe('https://github.com/bwide/fellas_apps/blob/main/docs/report.pdf');
    expect(parsed.getElementById('anchor')?.getAttribute('href')).toBe('#intro');

    expect(result.outline).toEqual([
      { id: 'intro', text: 'Intro', level: 1 },
      { id: 'getting-started', text: 'Getting started', level: 2 },
    ]);
    expect(parsed.getElementById('getting-started')).not.toBeNull();
    expect(result.missingAssets).toBe(0);

    result.revoke();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  it('records failed assets without failing the document', async () => {
    getFileBytes.mockRejectedValue(new Error('not found'));
    const result = await prepareHtmlDocument({
      html: '<html><body><img src="missing.png"><h1>Still here</h1></body></html>',
      path: 'docs/page.html',
      owner: 'bwide',
      repo: 'fellas_apps',
      ref: 'main',
    });
    expect(result.missingAssets).toBe(1);
    expect(result.outline).toEqual([{ id: 'still-here', text: 'Still here', level: 1 }]);
  });
});
