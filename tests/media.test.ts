// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getFileBytes = vi.fn();

vi.mock('../src/lib/github', () => ({
  GitHubError: class GitHubError extends Error {
    kind: string;
    constructor(message: string, kind = 'unknown') {
      super(message);
      this.kind = kind;
    }
  },
  getFileBytes: (...args: unknown[]) => getFileBytes(...args),
}));

import { extractMarkdownMedia, mediaKindForTarget } from '../src/lib/markdownMedia';
import { createMediaResolver } from '../src/lib/mediaResolver';

describe('mediaKindForTarget', () => {
  it('recognizes image and video extensions', () => {
    expect(mediaKindForTarget('images/unhook/night-stills.png')).toBe('image');
    expect(mediaKindForTarget('images/photo.JPEG?raw=1#x')).toBe('image');
    expect(mediaKindForTarget('videos/night.mp4')).toBe('video');
    expect(mediaKindForTarget('https://example.com/clip.webm?download=1')).toBe('video');
    expect(mediaKindForTarget('videos/night.mp4')).toBe('video');
    expect(mediaKindForTarget('docs/guide.md')).toBeNull();
    expect(mediaKindForTarget('https://github.com/bwide/MDWeave')).toBeNull();
    expect(mediaKindForTarget('data:image/png;base64,abc')).toBe('image');
  });
});

describe('extractMarkdownMedia', () => {
  it('extracts image syntax with its alt text as the footer', () => {
    const markdown = 'Intro\n\n![night, quatro quadros: gancho, demo, prova, cartão final](images/unhook/night-stills.png)\n';
    const refs = extractMarkdownMedia(markdown, 'sample/README.md');
    expect(refs).toEqual([
      {
        kind: 'image',
        target: 'images/unhook/night-stills.png',
        resolvedPath: 'sample/images/unhook/night-stills.png',
        external: false,
        caption: 'night, quatro quadros: gancho, demo, prova, cartão final',
        from: markdown.indexOf('!['),
        to: markdown.indexOf(')') + 1,
        insertPos: markdown.indexOf('\n', markdown.indexOf(')')),
      },
    ]);
  });

  it('extracts a Markdown link to a video and keeps its label as footer', () => {
    const markdown = '[Assistir night.mp4](videos/night.mp4)\n';
    const refs = extractMarkdownMedia(markdown, 'sample/README.md');
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      kind: 'video',
      target: 'videos/night.mp4',
      resolvedPath: 'sample/videos/night.mp4',
      external: false,
      caption: 'Assistir night.mp4',
      insertPos: markdown.length - 1,
    });
  });

  it('renders links to images too, but ignores ordinary document links', () => {
    const markdown = [
      '[A still](images/a.png)',
      '[Guide](docs/guide.md)',
      '[Site](https://example.com)',
      '[Badge *label*](images/b.svg "title")',
    ].join('\n');
    const refs = extractMarkdownMedia(markdown, 'sample/README.md');
    expect(refs.map((ref) => [ref.kind, ref.caption, ref.target])).toEqual([
      ['image', 'A still', 'images/a.png'],
      ['image', 'Badge label', 'images/b.svg'],
    ]);
  });

  it('supports external images and resolves parent paths', () => {
    const markdown = [
      '![Remote](https://example.com/photo.png)',
      '![Sibling](../images/a.png)',
      '![Root](/images/b.png)',
      '![Escapes](../../../../outside.png)',
    ].join('\n');
    const refs = extractMarkdownMedia(markdown, 'Apps/bikeFit/docs/guide.md');
    expect(refs.map((ref) => [ref.target, ref.resolvedPath, ref.external])).toEqual([
      ['https://example.com/photo.png', null, true],
      ['../images/a.png', 'Apps/bikeFit/images/a.png', false],
      ['/images/b.png', 'images/b.png', false],
    ]);
  });

  it('ignores image-like text inside code blocks and inline code', () => {
    const markdown = [
      '`![not an image](images/a.png)`',
      '',
      '```md',
      '![also not an image](images/b.png)',
      '[video](videos/c.mp4)',
      '```',
    ].join('\n');
    expect(extractMarkdownMedia(markdown, 'README.md')).toEqual([]);
  });

  it('handles linked images without duplicating the outer link as a video/image', () => {
    const markdown = '[![alt](images/a.png)](https://example.com)\n';
    const refs = extractMarkdownMedia(markdown, 'README.md');
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ kind: 'image', target: 'images/a.png', caption: 'alt' });
  });

  it('places multiple previews on the same line independently', () => {
    const markdown = '![A](a.png) and ![B](b.png)\nnext';
    const refs = extractMarkdownMedia(markdown, 'README.md');
    expect(refs.map((ref) => ref.caption)).toEqual(['A', 'B']);
    expect(new Set(refs.map((ref) => ref.insertPos)).size).toBe(1);
  });
});

describe('createMediaResolver', () => {
  beforeEach(() => {
    getFileBytes.mockReset();
    let counter = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:media-${++counter}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  it('returns external media URLs directly without a GitHub request', async () => {
    const resolver = createMediaResolver({ owner: 'o', repo: 'r', ref: 'main', token: 't' });
    const ref = {
      kind: 'image' as const,
      target: 'https://example.com/a.png',
      resolvedPath: null,
      external: true,
      caption: 'A',
      from: 0,
      to: 10,
      insertPos: 10,
    };
    await expect(resolver.load(ref)).resolves.toEqual({ url: 'https://example.com/a.png', kind: 'image' });
    expect(getFileBytes).not.toHaveBeenCalled();
    resolver.dispose();
  });

  it('fetches repository media once, caches it, and revokes on dispose', async () => {
    getFileBytes.mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]), size: 3, sha: 'sha' });
    const resolver = createMediaResolver({ owner: 'bwide', repo: 'MDWeave', ref: 'main', token: 'token' });
    const ref = {
      kind: 'image' as const,
      target: 'images/a.png',
      resolvedPath: 'sample/images/a.png',
      external: false,
      caption: 'A',
      from: 0,
      to: 10,
      insertPos: 10,
    };

    const first = await resolver.load(ref);
    const second = await resolver.load({ ...ref });
    expect(first).toEqual({ url: 'blob:media-1', kind: 'image' });
    expect(second).toEqual(first);
    expect(getFileBytes).toHaveBeenCalledTimes(1);
    expect(getFileBytes).toHaveBeenCalledWith('bwide', 'MDWeave', 'sample/images/a.png', 'main', 'token', expect.anything());

    resolver.dispose();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:media-1');
  });

  it('returns an error result when GitHub cannot read the asset', async () => {
    getFileBytes.mockRejectedValue(new Error('not found'));
    const resolver = createMediaResolver({ owner: 'o', repo: 'r', ref: 'main', token: 't' });
    const result = await resolver.load({
      kind: 'video',
      target: 'videos/night.mp4',
      resolvedPath: 'sample/videos/night.mp4',
      external: false,
      caption: 'Night',
      from: 0,
      to: 10,
      insertPos: 10,
    });
    expect('error' in result).toBe(true);
    if ('error' in result) expect(result.error).toContain('Could not load videos/night.mp4');
    resolver.dispose();
  });
});
