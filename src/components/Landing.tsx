import { useMemo, useState, type FormEvent } from 'react';
import {
  BookOpen,
  Code2,
  GitCommitHorizontal,
  KeyRound,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { AuthController } from '../hooks/useAuth';
import type { Theme } from '../hooks/useTheme';
import { getRecentRepos } from '../lib/recent';
import { parseRepoInput, type ParsedRepoInput } from '../lib/repo';

interface LandingProps {
  auth: AuthController;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenToken: () => void;
  onOpenRepo: (repo: ParsedRepoInput) => void;
  onGoHome: () => void;
}

export default function Landing({ auth, theme, onToggleTheme, onOpenToken, onOpenRepo, onGoHome }: LandingProps) {
  const [repoInput, setRepoInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const recent = useMemo(() => getRecentRepos(), []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = parseRepoInput(repoInput);
    if (!parsed) {
      setInputError('Enter a GitHub repository URL such as https://github.com/owner/repo.');
      return;
    }
    setInputError(null);
    onOpenRepo(parsed);
  };

  return (
    <div className="landing">
      <header className="landing-header">
        <button className="brand" type="button" onClick={onGoHome}>
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="brand-name">MDWeave</span>
        </button>
        <div className="landing-actions">
          <button className="icon-button" type="button" onClick={onToggleTheme} aria-label="Toggle color theme">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className="button button-quiet account-button" type="button" onClick={onOpenToken}>
            {auth.user ? (
              <>
                <img className="avatar" src={auth.user.avatarUrl} alt="" referrerPolicy="no-referrer" />
                <span>@{auth.user.login}</span>
              </>
            ) : (
              <>
                <KeyRound size={15} />
                <span>{auth.status === 'checking' ? 'Checking token…' : 'Connect GitHub'}</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main className="landing-main">
        <section className="hero">
          <span className="eyebrow">GitHub docs workspace</span>
          <h1>
            Your repository’s docs,
            <br />
            <em>woven</em> into a calm editor.
          </h1>
          <p className="hero-copy">
            Point MDWeave at a GitHub repository. It finds every Markdown and HTML document, gives you a focused
            navigator and a Bear-like writing surface, and commits Markdown changes straight back to GitHub.
          </p>

          <form className="repo-open-form" onSubmit={submit}>
            <label className="repo-input-wrap">
              <span className="sr-only">GitHub repository URL</span>
              <input
                type="text"
                value={repoInput}
                onChange={(event) => {
                  setRepoInput(event.target.value);
                  if (inputError) setInputError(null);
                }}
                placeholder="https://github.com/owner/repo"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                autoFocus
              />
            </label>
            <button className="button button-primary button-large" type="submit">
              Open repository
            </button>
          </form>
          {inputError ? <div className="inline-error landing-error">{inputError}</div> : null}
          <p className="hero-privacy">
            <ShieldCheck size={15} /> No server. Your token stays in this browser and is sent only to api.github.com.
          </p>

          {auth.error ? (
            <div className="landing-alert">
              <span>{auth.error}</span>
              <button className="button button-small" type="button" onClick={onOpenToken}>
                {auth.user ? 'Review token' : 'Connect token'}
              </button>
            </div>
          ) : null}

          {recent.length > 0 ? (
            <div className="recent-repos">
              <span className="section-label">Recent repositories</span>
              <div className="recent-list">
                {recent.map((item) => (
                  <button
                    key={`${item.owner}/${item.repo}`}
                    className="recent-chip"
                    type="button"
                    onClick={() => onOpenRepo({ owner: item.owner, repo: item.repo, path: item.path })}
                  >
                    <span className="recent-owner">{item.owner}/</span>
                    <strong>{item.repo}</strong>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        <section className="feature-grid" aria-label="How MDWeave works">
          <article className="feature-card">
            <span className="feature-icon">
              <BookOpen size={20} />
            </span>
            <h2>Only documents</h2>
            <p>
              The navigator shows only Markdown and HTML files. Choose docs folders or map any paths you like, while
              build and vendor folders stay out of the way.
            </p>
          </article>
          <article className="feature-card">
            <span className="feature-icon">
              <Code2 size={20} />
            </span>
            <h2>Write with visible syntax</h2>
            <p>
              Headings, lists, links, and quotes gain typography as you type, while markers like <code>##</code> stay
              visible at the start of the line. HTML opens as a safe read-only reading view.
            </p>
          </article>
          <article className="feature-card">
            <span className="feature-icon">
              <GitCommitHorizontal size={20} />
            </span>
            <h2>Commit without leaving</h2>
            <p>
              Drafts autosave locally. Commit to your current branch or create a new one, with change detection that
              keeps other people’s work safe.
            </p>
          </article>
        </section>
      </main>

      <footer className="landing-footer">
        <span>MDWeave</span>
        <span>Static site on GitHub Pages · direct GitHub API</span>
      </footer>
    </div>
  );
}
