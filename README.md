# MDWeave

A static, browser-only Markdown and HTML documentation workspace for GitHub repositories. Paste a repository, browse only its `.md` and `.html` documents, edit Markdown in a Bear-inspired live-typography editor, read HTML safely, and commit changes straight back to GitHub.

Built with React, Vite, TypeScript, CodeMirror 6, and the GitHub REST API. It runs entirely on GitHub Pages with no backend.

## What it does

- **Repository navigator** — scans a repo tree and shows only Markdown and HTML files, with a searchable file tree and a live document outline.
- **Mapping presets** — “Docs folders + READMEs”, “All Markdown & HTML”, or custom include/exclude globs. Build, vendor, dependency, and hidden tooling folders are always skipped.
- **Markdown editor** — syntax markers such as `##` stay visible at the start of the line while headings, emphasis, links, lists, quotes, and code receive live typography.
- **Inline media previews** — Markdown image syntax and links to local image or video files render below their source lines, keeping the bracketed text as a small footer. Relative paths load through the GitHub API, so private repositories work with a token. See [`sample/README.md`](sample/README.md) for a short tapestry reading sample using Wikimedia Commons images.
- **Local drafts** — autosaved in IndexedDB per repository, branch, and file. Drafts survive reloads and failed commits.
- **GitHub commits** — commit to the current branch or create a new branch, using the loaded blob SHA to detect remote changes.
- **Read-only HTML reader** — renders HTML in a sandboxed frame with scripts disabled, rewrites relative stylesheets and images through authenticated GitHub fetches, builds an outline, and routes internal document links back into the app.
- **Share as a single HTML file** — the **Share** button in the workspace downloads the open page as a self-contained `.html` file. Markdown is rendered to clean typography, and images, videos, audio, stylesheets, and other referenced repository assets are embedded as data URLs so the file can be emailed and opened offline on any computer. Relative document links become GitHub links, and scripts in HTML pages remain disabled. External assets are embedded when their host allows CORS; otherwise the remote URL is kept.
- **Direct GitHub access** — no server, no OAuth App, no secrets. Tokens are sent only to `api.github.com`.

## Token setup

1. Open [GitHub fine-grained token settings](https://github.com/settings/personal-access-tokens/new).
2. Choose the repositories you want to edit.
3. Set **Repository permissions → Contents** to **Read and write**. Metadata read-only is added automatically.
4. Paste the token into MDWeave’s **Connect GitHub** dialog.

Tokens are kept in `sessionStorage` for the tab by default. “Remember on this device” stores the token in `localStorage`. Public repositories can be browsed without a token, subject to GitHub’s anonymous rate limit.

## Development

Requires Node 20.19+ or 22.12+.

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm test
npm run build
npm run preview
```

## Deployment

The workflow in `.github/workflows/deploy.yml` tests, builds, and deploys `dist/` to GitHub Pages on every push to `main`.

1. In the repository settings, open **Pages** and set **Source** to **GitHub Actions**.
2. Push to `main`.
3. The project site is served at `https://<user>.github.io/MDWeave/`.

`vite.config.ts` uses `/MDWeave/` as the base path in GitHub Actions. To attach a custom domain such as `mdweave.io`, add a `CNAME` file to `public/`, set the repository variable `VITE_BASE` to `/`, and configure the domain in GitHub Pages settings.

## Static hosting tradeoffs

- GitHub Pages cannot set HTTP security headers, so the app ships a restrictive `<meta>` Content Security Policy, sanitizes/isolates repository HTML, and disables scripts inside HTML previews.
- Tokens live in browser storage. Use repository-scoped, least-privilege fine-grained tokens and avoid untrusted browser extensions.
- There is no server-side cache. Repository trees and file content are cached in memory, and drafts are stored locally in IndexedDB.

## Limits in this MVP

- HTML files are read-only; Markdown is the only editable format.
- HTML previews do not execute JavaScript, so script-driven generated docs may lose interactive behavior.
- Commits change one file at a time.
- Only GitHub repositories are supported.
- PR creation and multi-file commits are not included.

## Project layout

```text
src/
  components/     Landing, token dialog, workspace shell, navigator, mapping, commit dialog, HTML view
  editor/         CodeMirror 6 Markdown editor and live decorations
  hooks/          GitHub token/session and theme hooks
  lib/            GitHub API, repo mapping, routing, drafts, outline extraction, HTML preparation, standalone page sharing
tests/            Vitest coverage for mapping, parsing, outlines, media previews, and HTML rewriting
sample/           Reference Markdown file plus image and video assets for inline media previews
```
