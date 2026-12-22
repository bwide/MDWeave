import { createAssetEmbedder } from './embed';
import { prepareHtmlDocument } from './html';
import { renderMarkdownHtml } from './markdownHtml';
import { fileName } from './repo';
import type { DocKind } from './types';

export interface BuildSharedPageOptions {
  kind: DocKind;
  content: string;
  path: string;
  owner: string;
  repo: string;
  ref: string;
  token?: string | null;
  signal?: AbortSignal;
  title?: string | null;
}

export interface SharedPageResult {
  html: string;
  fileName: string;
  title: string;
  missingAssets: number;
  embeddedAssets: number;
}

const MAX_SHARE_ASSETS = 100;
const MAX_SHARE_TOTAL_BYTES = 256 * 1024 * 1024;
const MAX_SHARE_SINGLE_BYTES = 80 * 1024 * 1024;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function titleFromPath(path: string): string {
  const base = fileName(path).replace(/\.[^.]+$/, '').trim();
  return base || 'Shared page';
}

export function suggestShareFileName(path: string): string {
  const base = titleFromPath(path)
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'page'}.html`;
}

function extractHtmlTitle(html: string): string | null {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const title = (doc.querySelector('title')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return title || null;
  } catch {
    return null;
  }
}

function ensureHtmlTitle(documentHtml: string, fallbackTitle: string): string {
  try {
    const doc = new DOMParser().parseFromString(documentHtml, 'text/html');
    if ((doc.querySelector('title')?.textContent ?? '').trim()) return documentHtml;
    const title = doc.createElement('title');
    title.textContent = fallbackTitle;
    doc.head.appendChild(title);
    return `<!doctype html>\n${doc.documentElement.outerHTML}`;
  } catch {
    return documentHtml;
  }
}

const MARKDOWN_PAGE_CSS = `
:root {
  color-scheme: light;
  --bg: #f6f2ea;
  --paper: #fcfaf5;
  --ink: #29251f;
  --ink-soft: #5f574c;
  --muted: #8a8072;
  --border: rgba(53, 45, 35, 0.12);
  --accent: #2f67a4;
  --code-bg: rgba(51, 40, 25, 0.06);
  --quote-bg: rgba(47, 103, 164, 0.06);
  --shadow: 0 1px 2px rgba(45, 35, 20, 0.05), 0 12px 34px rgba(45, 35, 20, 0.06);
  --sans: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Arial, sans-serif;
  --display: 'New York', 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif;
  --mono: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --bg: #1b1916;
    --paper: #22201c;
    --ink: #ebe5da;
    --ink-soft: #beb6a8;
    --muted: #92897b;
    --border: rgba(255, 255, 255, 0.1);
    --accent: #82b3ea;
    --code-bg: rgba(255, 255, 255, 0.08);
    --quote-bg: rgba(130, 179, 234, 0.08);
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.25), 0 14px 40px rgba(0, 0, 0, 0.25);
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--sans);
  font-size: 17px;
  line-height: 1.72;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
.mdweave-page { max-width: 860px; margin: 0 auto; padding: 48px 28px 96px; }
.markdown-body {
  background: var(--paper);
  border: 1px solid var(--border);
  border-radius: 18px;
  box-shadow: var(--shadow);
  padding: 44px 56px 56px;
  overflow-wrap: break-word;
}
.markdown-body > :first-child { margin-top: 0; }
.markdown-body > :last-child { margin-bottom: 0; }
.markdown-body h1, .markdown-body h2, .markdown-body h3,
.markdown-body h4, .markdown-body h5, .markdown-body h6 {
  margin: 1.55em 0 0.55em;
  color: var(--ink);
  font-family: var(--display);
  font-weight: 600;
  line-height: 1.22;
  letter-spacing: -0.015em;
  scroll-margin-top: 24px;
}
.markdown-body h1 { font-size: 2.15em; letter-spacing: -0.025em; }
.markdown-body h2 { font-size: 1.55em; padding-bottom: 0.3em; border-bottom: 1px solid var(--border); }
.markdown-body h3 { font-size: 1.25em; }
.markdown-body h4 { font-size: 1.08em; }
.markdown-body h5, .markdown-body h6 { font-size: 0.96em; color: var(--ink-soft); }
.markdown-body p, .markdown-body ul, .markdown-body ol, .markdown-body dl,
.markdown-body blockquote, .markdown-body pre, .markdown-body table,
.markdown-body figure, .markdown-body details { margin: 0 0 1.15em; }
.markdown-body a { color: var(--accent); text-decoration-thickness: 0.08em; text-underline-offset: 0.16em; }
.markdown-body a:hover { text-decoration-thickness: 0.13em; }
.markdown-body strong { font-weight: 700; color: var(--ink); }
.markdown-body ul, .markdown-body ol { padding-left: 1.45em; }
.markdown-body li { margin: 0.25em 0; }
.markdown-body li > p { margin: 0.45em 0; }
.markdown-body blockquote {
  padding: 0.65em 1.1em;
  border-left: 3px solid var(--accent);
  border-radius: 0 10px 10px 0;
  background: var(--quote-bg);
  color: var(--ink-soft);
}
.markdown-body blockquote > :last-child { margin-bottom: 0; }
.markdown-body code {
  padding: 0.16em 0.4em;
  border-radius: 6px;
  background: var(--code-bg);
  font-family: var(--mono);
  font-size: 0.88em;
}
.markdown-body pre {
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--code-bg);
  overflow-x: auto;
  line-height: 1.55;
}
.markdown-body pre code { padding: 0; background: none; font-size: 0.88em; white-space: pre; }
.markdown-body hr { height: 1px; margin: 2em 0; border: 0; background: var(--border); }
.markdown-body img, .markdown-body video { max-width: 100%; height: auto; }
.markdown-body img { border-radius: 10px; }
.markdown-body video { display: block; width: 100%; border-radius: 12px; background: #000; }
.markdown-body audio { display: block; width: 100%; }
.mdweave-media {
  margin: 1.6em 0;
  padding: 0;
  text-align: center;
}
.mdweave-media img, .mdweave-media video {
  display: block;
  margin: 0 auto;
  max-width: 100%;
  max-height: 78vh;
  width: auto;
  border-radius: 12px;
  box-shadow: var(--shadow);
}
.mdweave-media video { width: 100%; height: auto; background: #000; }
.mdweave-media audio { margin: 0 auto; }
.mdweave-media figcaption {
  margin-top: 0.65em;
  color: var(--muted);
  font-size: 0.86em;
  line-height: 1.45;
  text-align: center;
}
.mdweave-media.is-missing img, .mdweave-media.is-missing video { outline: 1px dashed var(--muted); }
.markdown-body .table-wrap { overflow-x: auto; margin: 0 0 1.15em; }
.markdown-body table { width: 100%; border-collapse: collapse; font-size: 0.94em; }
.markdown-body th, .markdown-body td {
  padding: 9px 12px;
  border: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}
.markdown-body th { background: var(--code-bg); font-weight: 650; }
.contains-task-list { padding-left: 0; list-style: none; }
.task-list-item input[type='checkbox'] { margin-right: 0.45em; vertical-align: -0.1em; }
.footnote-ref { font-size: 0.78em; }
.footnote {
  margin-top: 1.4em;
  padding-top: 0.9em;
  border-top: 1px solid var(--border);
  color: var(--ink-soft);
  font-size: 0.9em;
}
@media (max-width: 640px) {
  body { font-size: 16px; }
  .mdweave-page { padding: 18px 12px 56px; }
  .markdown-body { padding: 26px 20px 36px; border-radius: 14px; }
  .markdown-body h1 { font-size: 1.75em; }
  .markdown-body h2 { font-size: 1.38em; }
}
@media print {
  body { background: #fff; color: #111; }
  .mdweave-page { max-width: none; padding: 0; }
  .markdown-body { padding: 0; border: 0; box-shadow: none; }
  .mdweave-media, .markdown-body pre, .markdown-body table, .markdown-body blockquote { break-inside: avoid; }
}
`.trim();

function buildMarkdownDocument(params: {
  title: string;
  body: string;
  owner: string;
  repo: string;
  ref: string;
  path: string;
}): string {
  const source = `${params.owner}/${params.repo}@${params.ref}:${params.path}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="MDWeave">
<meta name="mdweave-source" content="${escapeHtml(source)}">
<title>${escapeHtml(params.title)}</title>
<style>
${MARKDOWN_PAGE_CSS}
</style>
</head>
<body>
<main class="mdweave-page">
<article class="markdown-body">
${params.body}
</article>
</main>
</body>
</html>
`;
}

async function buildMarkdownShare(options: BuildSharedPageOptions): Promise<SharedPageResult> {
  const embedder = createAssetEmbedder({
    owner: options.owner,
    repo: options.repo,
    ref: options.ref,
    token: options.token,
    signal: options.signal,
    maxAssets: MAX_SHARE_ASSETS,
    maxTotalBytes: MAX_SHARE_TOTAL_BYTES,
    maxSingleAssetBytes: MAX_SHARE_SINGLE_BYTES,
    fetchExternal: true,
  });
  const rendered = await renderMarkdownHtml({
    markdown: options.content,
    path: options.path,
    owner: options.owner,
    repo: options.repo,
    ref: options.ref,
    embedder,
  });
  const title = rendered.title || options.title?.trim() || titleFromPath(options.path);
  const html = buildMarkdownDocument({
    title,
    body: rendered.html,
    owner: options.owner,
    repo: options.repo,
    ref: options.ref,
    path: options.path,
  });
  return {
    html,
    fileName: suggestShareFileName(options.path),
    title,
    missingAssets: embedder.missingAssets,
    embeddedAssets: embedder.embeddedAssets,
  };
}

async function buildHtmlShare(options: BuildSharedPageOptions): Promise<SharedPageResult> {
  const prepared = await prepareHtmlDocument({
    html: options.content,
    path: options.path,
    owner: options.owner,
    repo: options.repo,
    ref: options.ref,
    token: options.token,
    signal: options.signal,
    standalone: true,
  });
  prepared.revoke();
  const title = extractHtmlTitle(options.content) || options.title?.trim() || titleFromPath(options.path);
  return {
    html: ensureHtmlTitle(prepared.srcdoc, title),
    fileName: suggestShareFileName(options.path),
    title,
    missingAssets: prepared.missingAssets,
    embeddedAssets: 0,
  };
}

export async function buildSharedPage(options: BuildSharedPageOptions): Promise<SharedPageResult> {
  if (options.kind === 'markdown') return buildMarkdownShare(options);
  return buildHtmlShare(options);
}

export function downloadSharedPage(html: string, fileName: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke failures.
    }
  }, 1000);
}
