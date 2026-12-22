import GithubSlugger from 'github-slugger';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import type { AssetEmbedder } from './embed';
import { mediaKindForTarget } from './markdownMedia';
import { resolveRelativePath } from './paths';

export type RenderMediaKind = 'image' | 'video' | 'audio';

interface AstNode {
  type: string;
  value?: string;
  depth?: number;
  url?: string;
  title?: string | null;
  alt?: string | null;
  lang?: string | null;
  ordered?: boolean;
  start?: number | null;
  checked?: boolean | null;
  align?: Array<'left' | 'center' | 'right' | null>;
  identifier?: string;
  label?: string;
  children?: AstNode[];
}

export interface RenderMarkdownHtmlOptions {
  markdown: string;
  path: string;
  owner: string;
  repo: string;
  ref: string;
  embedder: AssetEmbedder;
}

export interface RenderedMarkdownHtml {
  html: string;
  title: string | null;
}

const markdownProcessor = unified().use(remarkParse).use(remarkGfm);

const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'opus']);

const MAX_IMAGE_BYTES = 24 * 1024 * 1024;
const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const MAX_AUDIO_BYTES = 40 * 1024 * 1024;

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

function normalizeIdentifier(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function extensionFromPath(pathname: string): string | null {
  const slash = pathname.lastIndexOf('/');
  const base = slash === -1 ? pathname : pathname.slice(slash + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return null;
  return base.slice(dot + 1).toLowerCase();
}

function targetPathname(target: string): string | null {
  const clean = target.trim();
  if (/^data:/i.test(clean)) return null;
  if (/^https?:\/\//i.test(clean) || clean.startsWith('//')) {
    try {
      const url = new URL(clean.startsWith('//') ? `https:${clean}` : clean);
      return url.pathname;
    } catch {
      return null;
    }
  }
  return clean.split('#')[0].split('?')[0];
}

function isAudioTarget(target: string): boolean {
  if (/^data:audio\//i.test(target.trim())) return true;
  const pathname = targetPathname(target);
  if (!pathname) return false;
  const ext = extensionFromPath(pathname);
  return Boolean(ext && AUDIO_EXTENSIONS.has(ext));
}

function mediaKindForNode(target: string, imageSyntax: true): RenderMediaKind;
function mediaKindForNode(target: string, imageSyntax: false): RenderMediaKind | null;
function mediaKindForNode(target: string, imageSyntax: boolean): RenderMediaKind | null {
  if (/^data:audio\//i.test(target.trim())) return 'audio';
  const kind = mediaKindForTarget(target);
  if (imageSyntax) {
    if (kind === 'video') return 'video';
    if (isAudioTarget(target)) return 'audio';
    return 'image';
  }
  if (kind) return kind;
  if (isAudioTarget(target)) return 'audio';
  return null;
}

function maxBytesForKind(kind: RenderMediaKind): number {
  if (kind === 'video') return MAX_VIDEO_BYTES;
  if (kind === 'audio') return MAX_AUDIO_BYTES;
  return MAX_IMAGE_BYTES;
}

function plainText(node: AstNode): string {
  if (typeof node.value === 'string') return node.value;
  if (typeof node.alt === 'string') return node.alt;
  if (node.type === 'break') return '\n';
  if (!node.children) return '';
  return node.children.map(plainText).join('');
}

function hasImageChild(node: AstNode): boolean {
  return Boolean(node.children?.some((child) => child.type === 'image' || child.type === 'imageReference'));
}

const ALLOWED_HTML_TAGS = new Set([
  'a',
  'abbr',
  'article',
  'aside',
  'audio',
  'b',
  'bdi',
  'bdo',
  'blockquote',
  'br',
  'caption',
  'center',
  'cite',
  'code',
  'col',
  'colgroup',
  'dd',
  'del',
  'details',
  'dfn',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'ins',
  'kbd',
  'li',
  'main',
  'mark',
  'ol',
  'p',
  'picture',
  'pre',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'section',
  'small',
  'source',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'track',
  'u',
  'ul',
  'var',
  'video',
  'wbr',
]);

const BLOCKED_HTML_TAGS = new Set([
  'applet',
  'base',
  'embed',
  'form',
  'iframe',
  'link',
  'math',
  'meta',
  'noscript',
  'object',
  'script',
  'style',
  'svg',
  'template',
]);

const ALLOWED_HTML_ATTRIBUTES = new Set([
  'align',
  'alt',
  'checked',
  'cite',
  'class',
  'colspan',
  'controls',
  'datetime',
  'decoding',
  'default',
  'dir',
  'disabled',
  'download',
  'height',
  'href',
  'id',
  'kind',
  'label',
  'lang',
  'loading',
  'loop',
  'media',
  'muted',
  'open',
  'playsinline',
  'poster',
  'preload',
  'referrerpolicy',
  'rel',
  'reversed',
  'role',
  'rowspan',
  'scope',
  'sizes',
  'src',
  'srclang',
  'srcset',
  'start',
  'target',
  'title',
  'type',
  'valign',
  'width',
]);

function encodeRepoPath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

class MarkdownHtmlRenderer {
  private readonly definitions = new Map<string, { url: string; title: string | null }>();
  private readonly headingIds = new WeakMap<AstNode, string>();
  private readonly tree: AstNode;
  private title: string | null = null;

  constructor(private readonly options: RenderMarkdownHtmlOptions) {
    this.tree = markdownProcessor.parse(options.markdown) as unknown as AstNode;
    const slugger = new GithubSlugger();
    const visit = (node: AstNode): void => {
      if (node.type === 'definition' && node.identifier && node.url) {
        const key = normalizeIdentifier(node.identifier);
        if (!this.definitions.has(key)) {
          this.definitions.set(key, { url: node.url, title: node.title ?? null });
        }
      }
      if (node.type === 'heading') {
        const text = plainText(node).replace(/\s+/g, ' ').trim();
        if (text) {
          this.headingIds.set(node, slugger.slug(text));
          if (!this.title && node.depth === 1) this.title = text;
        }
      }
      node.children?.forEach(visit);
    };
    visit(this.tree);
  }

  private githubUrl(path: string, suffix = ''): string {
    const { owner, repo, ref } = this.options;
    return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeURIComponent(ref)}/${encodeRepoPath(path)}${suffix}`;
  }

  private resolveLinkHref(raw: string): string | null {
    const href = raw.trim();
    if (!href) return null;
    if (/^(?:javascript:|vbscript:|data:)/i.test(href)) return null;
    if (href.startsWith('#')) return href;
    if (/^(?:mailto:|tel:)/i.test(href)) return href;
    if (/^https?:\/\//i.test(href)) return href;
    if (href.startsWith('//')) return `https:${href}`;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return null;
    const hashIndex = href.indexOf('#');
    const suffix = hashIndex >= 0 ? href.slice(hashIndex) : '';
    const resolved = resolveRelativePath(this.options.path, href);
    if (!resolved) return null;
    return this.githubUrl(resolved, suffix);
  }

  async render(): Promise<RenderedMarkdownHtml> {
    const html = await this.renderChildren(this.tree.children ?? []);
    return { html, title: this.title };
  }

  private async renderChildren(nodes: AstNode[]): Promise<string> {
    const rendered = await Promise.all(nodes.map((node) => this.renderNode(node)));
    return rendered.join('');
  }

  private async renderNode(node: AstNode): Promise<string> {
    switch (node.type) {
      case 'root':
        return this.renderChildren(node.children ?? []);
      case 'paragraph':
        return `<p>${await this.renderChildren(node.children ?? [])}</p>`;
      case 'heading': {
        const depth = Math.min(6, Math.max(1, node.depth ?? 1));
        const id = this.headingIds.get(node);
        const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
        return `<h${depth}${idAttr}>${await this.renderChildren(node.children ?? [])}</h${depth}>`;
      }
      case 'text':
        return escapeHtml(node.value ?? '');
      case 'emphasis':
        return `<em>${await this.renderChildren(node.children ?? [])}</em>`;
      case 'strong':
        return `<strong>${await this.renderChildren(node.children ?? [])}</strong>`;
      case 'delete':
        return `<del>${await this.renderChildren(node.children ?? [])}</del>`;
      case 'inlineCode':
        return `<code>${escapeHtml(node.value ?? '')}</code>`;
      case 'break':
        return '<br>\n';
      case 'thematicBreak':
        return '<hr>';
      case 'blockquote':
        return `<blockquote>\n${await this.renderChildren(node.children ?? [])}\n</blockquote>`;
      case 'list': {
        const ordered = Boolean(node.ordered);
        const tag = ordered ? 'ol' : 'ul';
        const start = ordered && typeof node.start === 'number' && node.start !== 1 ? ` start="${node.start}"` : '';
        const isTaskList = Boolean(node.children?.some((child) => typeof child.checked === 'boolean'));
        const className = isTaskList ? ' class="contains-task-list"' : '';
        return `<${tag}${start}${className}>\n${await this.renderChildren(node.children ?? [])}\n</${tag}>`;
      }
      case 'listItem': {
        const children = await this.renderChildren(node.children ?? []);
        if (typeof node.checked === 'boolean') {
          const checkbox = `<input type="checkbox" disabled${node.checked ? ' checked' : ''}> `;
          return `<li class="task-list-item">${children.replace(/^<p>/, `<p>${checkbox}`)}</li>`;
        }
        return `<li>${children}</li>`;
      }
      case 'code': {
        const lang = (node.lang ?? '').trim();
        const safeLang = /^[A-Za-z0-9_+-]+$/.test(lang) ? ` class="language-${escapeHtml(lang)}"` : '';
        return `<pre><code${safeLang}>${escapeHtml(node.value ?? '')}</code></pre>`;
      }
      case 'table': {
        const rows = node.children ?? [];
        const align = node.align ?? [];
        if (rows.length === 0) return '';
        const renderCell = async (cell: AstNode, index: number, header: boolean): Promise<string> => {
          const tag = header ? 'th' : 'td';
          const alignment = align[index];
          const alignAttr = alignment ? ` style="text-align: ${alignment}"` : '';
          return `<${tag}${alignAttr}>${await this.renderChildren(cell.children ?? [])}</${tag}>`;
        };
        const headerRow = rows[0];
        const headerCells = await Promise.all(
          (headerRow.children ?? []).map((cell, index) => renderCell(cell, index, true)),
        );
        const bodyRows: string[] = [];
        for (const row of rows.slice(1)) {
          const cells = await Promise.all(
            (row.children ?? []).map((cell, index) => renderCell(cell, index, false)),
          );
          bodyRows.push(`<tr>${cells.join('')}</tr>`);
        }
        return `<div class="table-wrap"><table><thead><tr>${headerCells.join('')}</tr></thead>${
          bodyRows.length > 0 ? `<tbody>${bodyRows.join('')}</tbody>` : ''
        }</table></div>`;
      }
      case 'image':
        return this.renderMedia(
          node.url ?? '',
          node.alt ?? '',
          node.alt ?? '',
          mediaKindForNode(node.url ?? '', true),
          node.title ?? null,
        );
      case 'imageReference': {
        const definition = this.resolveDefinition(node);
        if (!definition) return escapeHtml(node.alt ?? '');
        return this.renderMedia(
          definition.url,
          node.alt ?? '',
          node.alt ?? '',
          mediaKindForNode(definition.url, true),
          definition.title,
        );
      }
      case 'link': {
        const target = node.url ?? '';
        if (!hasImageChild(node)) {
          const mediaKind = mediaKindForNode(target, false);
          if (mediaKind) {
            const caption = plainText(node).replace(/\s+/g, ' ').trim();
            return this.renderMedia(target, caption, caption, mediaKind, node.title ?? null);
          }
        }
        const href = this.resolveLinkHref(target);
        if (!href) return this.renderChildren(node.children ?? []);
        return this.renderAnchor(href, node.title ?? null, await this.renderChildren(node.children ?? []));
      }
      case 'linkReference': {
        const definition = this.resolveDefinition(node);
        if (!definition) return this.renderChildren(node.children ?? []);
        if (!hasImageChild(node)) {
          const mediaKind = mediaKindForNode(definition.url, false);
          if (mediaKind) {
            const caption = plainText(node).replace(/\s+/g, ' ').trim();
            return this.renderMedia(definition.url, caption, caption, mediaKind, definition.title);
          }
        }
        const href = this.resolveLinkHref(definition.url);
        if (!href) return this.renderChildren(node.children ?? []);
        return this.renderAnchor(href, definition.title, await this.renderChildren(node.children ?? []));
      }
      case 'definition':
        return '';
      case 'html':
        return this.renderRawHtml(node.value ?? '');
      case 'footnoteReference': {
        const id = normalizeIdentifier(node.identifier ?? node.label ?? '').replace(/[^a-z0-9-]+/g, '-');
        if (!id) return '';
        return `<sup class="footnote-ref"><a href="#fn-${encodeURIComponent(id)}" id="fnref-${encodeURIComponent(id)}">[${escapeHtml(node.label ?? node.identifier ?? id)}]</a></sup>`;
      }
      case 'footnoteDefinition': {
        const id = normalizeIdentifier(node.identifier ?? node.label ?? '').replace(/[^a-z0-9-]+/g, '-');
        const idAttr = id ? ` id="fn-${escapeHtml(id)}"` : '';
        return `<aside class="footnote"${idAttr}>${await this.renderChildren(node.children ?? [])}</aside>`;
      }
      default:
        if (node.children && node.children.length > 0) return this.renderChildren(node.children);
        if (typeof node.value === 'string') return escapeHtml(node.value);
        return '';
    }
  }

  private resolveDefinition(node: AstNode): { url: string; title: string | null } | null {
    const key = normalizeIdentifier(node.identifier ?? node.label ?? '');
    return this.definitions.get(key) ?? null;
  }

  private renderAnchor(href: string, title: string | null, inner: string): string {
    const external = /^https?:\/\//i.test(href);
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    const externalAttrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${escapeHtml(href)}"${titleAttr}${externalAttrs}>${inner}</a>`;
  }

  private async renderMedia(
    target: string,
    alt: string,
    caption: string,
    kind: RenderMediaKind,
    title: string | null,
  ): Promise<string> {
    const result = await this.options.embedder.embed({
      target,
      basePath: this.options.path,
      maxBytes: maxBytesForKind(kind),
    });
    const src = escapeHtml(result.url);
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
    const captionHtml = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '';
    const missingClass = result.missing ? ' is-missing' : '';
    if (kind === 'video') {
      return `<figure class="mdweave-media${missingClass}"><video controls playsinline preload="metadata" src="${src}"${titleAttr}></video>${captionHtml}</figure>`;
    }
    if (kind === 'audio') {
      return `<figure class="mdweave-media${missingClass}"><audio controls preload="metadata" src="${src}"${titleAttr}></audio>${captionHtml}</figure>`;
    }
    return `<figure class="mdweave-media${missingClass}"><img src="${src}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async"${titleAttr}>${captionHtml}</figure>`;
  }

  private async rewriteSrcset(srcset: string): Promise<string> {
    if (srcset.includes('data:')) return srcset;
    const candidates = srcset
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const rewritten: string[] = [];
    for (const candidate of candidates) {
      const [url, ...descriptor] = candidate.split(/\s+/);
      if (!url) continue;
      const result = await this.options.embedder.embed({
        target: url,
        basePath: this.options.path,
        maxBytes: MAX_IMAGE_BYTES,
      });
      if (result.embedded || result.external) {
        rewritten.push([result.url, ...descriptor].join(' '));
      }
    }
    return rewritten.length > 0 ? rewritten.join(', ') : srcset;
  }

  private async renderRawHtml(raw: string): Promise<string> {
    if (!raw.trim()) return '';
    const template = document.createElement('template');
    template.innerHTML = raw;
    const content = template.content;

    content.querySelectorAll(Array.from(BLOCKED_HTML_TAGS).join(',')).forEach((element) => element.remove());

    const comments: Comment[] = [];
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_COMMENT);
    while (walker.nextNode()) comments.push(walker.currentNode as Comment);
    comments.forEach((comment) => comment.remove());

    const elements = Array.from(content.querySelectorAll('*'));
    for (const element of elements) {
      if (!content.contains(element)) continue;
      const tag = element.tagName.toLowerCase();
      if (!ALLOWED_HTML_TAGS.has(tag)) {
        element.replaceWith(...Array.from(element.childNodes));
        continue;
      }

      for (const attribute of Array.from(element.attributes)) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith('on') || !ALLOWED_HTML_ATTRIBUTES.has(name)) {
          element.removeAttribute(attribute.name);
        }
      }

      if (element.hasAttribute('href')) {
        const resolved = this.resolveLinkHref(element.getAttribute('href') ?? '');
        if (!resolved) {
          element.removeAttribute('href');
        } else {
          element.setAttribute('href', resolved);
          if (/^https?:\/\//i.test(resolved)) {
            element.setAttribute('target', '_blank');
            element.setAttribute('rel', 'noopener noreferrer');
          }
        }
      }

      if (element.hasAttribute('src')) {
        const target = element.getAttribute('src') ?? '';
        const isLargeMedia = tag === 'video' || tag === 'audio' || tag === 'source';
        const result = await this.options.embedder.embed({
          target,
          basePath: this.options.path,
          maxBytes: isLargeMedia ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES,
        });
        element.setAttribute('src', result.url);
      }

      if (element.hasAttribute('poster')) {
        const result = await this.options.embedder.embed({
          target: element.getAttribute('poster') ?? '',
          basePath: this.options.path,
          maxBytes: MAX_IMAGE_BYTES,
        });
        element.setAttribute('poster', result.url);
      }

      if (element.hasAttribute('srcset')) {
        element.setAttribute('srcset', await this.rewriteSrcset(element.getAttribute('srcset') ?? ''));
      }
    }

    return template.innerHTML;
  }
}

export async function renderMarkdownHtml(options: RenderMarkdownHtmlOptions): Promise<RenderedMarkdownHtml> {
  const renderer = new MarkdownHtmlRenderer(options);
  return renderer.render();
}
