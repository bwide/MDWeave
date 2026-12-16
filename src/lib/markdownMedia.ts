import { GFM, parser } from '@lezer/markdown';
import { resolveRelativePath } from './paths';

export type MediaKind = 'image' | 'video';

export interface MediaRef {
  kind: MediaKind;
  target: string;
  resolvedPath: string | null;
  external: boolean;
  caption: string;
  from: number;
  to: number;
  insertPos: number;
}

const mediaParser = parser.configure(GFM);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp', 'ico']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv']);

function extensionOf(pathname: string): string | null {
  const slash = pathname.lastIndexOf('/');
  const base = slash === -1 ? pathname : pathname.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return null;
  return base.slice(dot + 1).toLowerCase();
}

export function mediaKindForTarget(target: string): MediaKind | null {
  const clean = target.trim();
  if (/^data:/i.test(clean)) {
    const lower = clean.toLowerCase();
    if (lower.startsWith('data:image/')) return 'image';
    if (lower.startsWith('data:video/')) return 'video';
    return null;
  }

  let pathname = clean.split('#')[0].split('?')[0];
  if (/^https?:\/\//i.test(clean)) {
    try {
      pathname = new URL(clean).pathname;
    } catch {
      return null;
    }
  } else if (clean.startsWith('//')) {
    try {
      pathname = new URL(`https:${clean}`).pathname;
    } catch {
      return null;
    }
  }

  const ext = extensionOf(pathname);
  if (!ext) return null;
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  return null;
}

function plainCaption(raw: string): string {
  return raw
    .replace(/\\([\\`*{}[\]()#+\-.!_>])/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLabel(prefix: string, image: boolean): string {
  const start = image ? 2 : 1;
  const close = prefix.lastIndexOf('](');
  if (close < start) return '';
  return plainCaption(prefix.slice(start, close));
}

function normalizeTarget(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function extractMarkdownMedia(markdown: string, filePath: string): MediaRef[] {
  const refs: MediaRef[] = [];
  const seen = new Set<string>();
  let tree;
  try {
    tree = mediaParser.parse(markdown);
  } catch {
    return refs;
  }

  tree.iterate({
    enter(node) {
      if (node.name !== 'Image' && node.name !== 'Link') return;
      const isImageSyntax = node.name === 'Image';
      if (!isImageSyntax && node.node.getChild('Image')) return;

      const urlNode = node.node.getChild('URL');
      if (!urlNode) return;

      const target = normalizeTarget(markdown.slice(urlNode.from, urlNode.to));
      if (!target) return;

      let kind: MediaKind | null;
      if (isImageSyntax) {
        kind = mediaKindForTarget(target) === 'video' ? 'video' : 'image';
      } else {
        kind = mediaKindForTarget(target);
        if (!kind) return;
      }

      const prefix = markdown.slice(node.from, urlNode.from);
      const caption = extractLabel(prefix, isImageSyntax);

      const external = /^(?:https?:)?\/\//i.test(target) || /^data:/i.test(target);
      const resolvedPath = external ? null : resolveRelativePath(filePath, target);
      if (!external && !resolvedPath) return;

      const nextNewline = markdown.indexOf('\n', node.to);
      const insertPos = nextNewline === -1 ? markdown.length : nextNewline;
      const dedupeKey = `${insertPos}:${kind}:${target}:${caption}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      refs.push({
        kind,
        target: external && target.startsWith('//') ? `https:${target}` : target,
        resolvedPath,
        external,
        caption,
        from: node.from,
        to: node.to,
        insertPos,
      });
    },
  });

  return refs;
}
