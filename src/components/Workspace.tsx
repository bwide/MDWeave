import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  GitBranch,
  KeyRound,
  Loader2,
  Menu,
  Moon,
  RefreshCw,
  Save,
  Settings2,
  Share2,
  Sun,
} from 'lucide-react';
import MarkdownEditor, { type MarkdownEditorHandle } from '../editor/MarkdownEditor';
import type { AuthController } from '../hooks/useAuth';
import type { Theme } from '../hooks/useTheme';
import {
  GitHubError,
  commitFile,
  createBranch,
  getDocTree,
  getFile,
  getRepo,
  getBranches,
  validateBranchName,
  type CommitResult as GitHubCommitResult,
} from '../lib/github';
import { prepareHtmlDocument, type PreparedHtml } from '../lib/html';
import { deleteDraft, draftKey, getDraft, putDraft } from '../lib/db';
import { loadMapping, saveMapping } from '../lib/mappingStore';
import { createMediaResolver } from '../lib/mediaResolver';
import { extractMarkdownOutline } from '../lib/outline';
import { addRecentRepo } from '../lib/recent';
import { defaultMappingFor, docKindForPath, filterRepoFiles } from '../lib/repo';
import { navigate, repoHash, type RepoRoute } from '../lib/route';
import type {
  DocKind,
  DraftRecord,
  MappingConfig,
  OutlineItem,
  RepoFile,
  RepoInfo,
  TreeFile,
} from '../lib/types';
import CommitModal, { type CommitOutcome, type CommitRequest } from './CommitModal';
import HtmlView from './HtmlView';
import MappingModal from './MappingModal';
import Sidebar from './Sidebar';

interface WorkspaceProps {
  route: RepoRoute;
  auth: AuthController;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenToken: () => void;
  onGoHome: () => void;
}

interface LoadedFile {
  ref: string;
  path: string;
  kind: DocKind;
  remoteContent: string;
  content: string;
  baseSha: string | null;
  sha: string;
  size: number;
  draftRestored: boolean;
}

interface PreparedView {
  key: string;
  path: string;
  srcdoc: string;
  outline: OutlineItem[];
  missingAssets: number;
}

type DraftStatus = 'clean' | 'pending' | 'saved';

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

function LoadingState({ label }: { label: string }) {
  return (
    <div className="state-panel">
      <Loader2 className="spin" size={24} />
      <p>{label}</p>
    </div>
  );
}

function StatePanel({
  icon,
  title,
  message,
  actions,
}: {
  icon: ReactNode;
  title: string;
  message: string;
  actions?: ReactNode;
}) {
  return (
    <div className="state-panel state-error" role="alert">
      <span className="state-icon">{icon}</span>
      <h2>{title}</h2>
      <p>{message}</p>
      {actions ? <div className="state-actions">{actions}</div> : null}
    </div>
  );
}

export default function Workspace({ route, auth, theme, onToggleTheme, onOpenToken, onGoHome }: WorkspaceProps) {
  const { owner, repo } = route;

  const [repoInfo, setRepoInfo] = useState<RepoInfo | null>(null);
  const [repoStatus, setRepoStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [repoError, setRepoError] = useState<unknown>(null);
  const [repoNonce, setRepoNonce] = useState(0);

  const [branches, setBranches] = useState<string[]>([]);

  const [treeFiles, setTreeFiles] = useState<TreeFile[]>([]);
  const [treeStatus, setTreeStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [treeError, setTreeError] = useState<unknown>(null);
  const [treeNonce, setTreeNonce] = useState(0);

  const [mapping, setMapping] = useState<MappingConfig>({ preset: 'docs', include: [], exclude: [] });
  const [mappingReady, setMappingReady] = useState(false);
  const [mappingOpen, setMappingOpen] = useState(false);

  const [file, setFile] = useState<LoadedFile | null>(null);
  const [fileStatus, setFileStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [fileError, setFileError] = useState<unknown>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [htmlView, setHtmlView] = useState<PreparedView | null>(null);

  const [draftStatus, setDraftStatus] = useState<DraftStatus>('clean');
  const [conflict, setConflict] = useState(false);

  const [saveOpen, setSaveOpen] = useState(false);
  const [saveSeedNewBranch, setSaveSeedNewBranch] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const editorRef = useRef<MarkdownEditorHandle | null>(null);
  const htmlFrameRef = useRef<HTMLIFrameElement | null>(null);
  const latestFileRef = useRef<LoadedFile | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  latestFileRef.current = file;

  const effectiveRef = route.ref ?? (repoStatus === 'ready' && repoInfo ? repoInfo.defaultBranch : '');

  const mediaResolver = useMemo(
    () => createMediaResolver({ owner, repo, ref: effectiveRef, token: auth.token }),
    [owner, repo, effectiveRef, auth.token],
  );

  useEffect(() => {
    return () => mediaResolver.dispose();
  }, [mediaResolver]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const flushDraft = useCallback(() => {
    const current = latestFileRef.current;
    if (!current || current.kind !== 'markdown') return;
    const key = draftKey(owner, repo, current.ref, current.path);
    if (current.content !== current.remoteContent) {
      const draft: DraftRecord = {
        key,
        owner,
        repo,
        ref: current.ref,
        path: current.path,
        content: current.content,
        baseSha: current.baseSha,
        remoteContent: current.remoteContent,
        updatedAt: Date.now(),
      };
      void putDraft(draft);
    } else {
      void deleteDraft(key);
    }
  }, [owner, repo]);

  useEffect(() => {
    return () => flushDraft();
  }, [flushDraft]);

  useEffect(() => {
    if (auth.status === 'checking') return;
    const controller = new AbortController();
    setRepoStatus('loading');
    setRepoError(null);
    setRepoInfo(null);
    setBranches([]);
    setTreeFiles([]);
    setTreeStatus('idle');
    setTreeError(null);
    setMappingReady(false);
    setFile(null);
    setFileStatus('idle');
    setFileError(null);
    setHtmlView(null);
    setDraftStatus('clean');
    setConflict(false);
    setSaveOpen(false);

    getRepo(owner, repo, auth.token, controller.signal)
      .then((info) => {
        if (controller.signal.aborted) return;
        setRepoInfo(info);
        setRepoStatus('ready');
        getBranches(owner, repo, auth.token, controller.signal)
          .then((names) => {
            if (controller.signal.aborted) return;
            setBranches(names.includes(info.defaultBranch) ? names : [info.defaultBranch, ...names]);
          })
          .catch(() => {
            if (controller.signal.aborted) return;
            setBranches([info.defaultBranch]);
          });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isAbortError(caught)) return;
        setRepoError(caught);
        setRepoStatus('error');
      });

    return () => controller.abort();
  }, [owner, repo, auth.token, auth.status, repoNonce]);

  useEffect(() => {
    if (repoStatus !== 'ready' || !repoInfo) return;
    if (route.ref) return;
    navigate(repoHash({ owner, repo, ref: repoInfo.defaultBranch, path: route.path }), { replace: true });
  }, [repoStatus, repoInfo, route.ref, route.path, owner, repo]);

  useEffect(() => {
    if (repoStatus !== 'ready' || !effectiveRef) {
      setTreeStatus('idle');
      setTreeFiles([]);
      setMappingReady(false);
      return;
    }
    if (auth.status === 'checking') return;
    const controller = new AbortController();
    setTreeStatus('loading');
    setTreeError(null);
    setTreeFiles([]);
    setMappingReady(false);

    getDocTree(owner, repo, effectiveRef, auth.token, controller.signal)
      .then((allFiles) => {
        if (controller.signal.aborted) return;
        const stored = loadMapping(owner, repo);
        const nextMapping = stored ?? defaultMappingFor(allFiles);
        setMapping(nextMapping);
        setMappingReady(true);
        setTreeFiles(allFiles);
        setTreeStatus('ready');
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isAbortError(caught)) return;
        setTreeError(caught);
        setTreeStatus('error');
      });

    return () => controller.abort();
  }, [owner, repo, effectiveRef, repoStatus, auth.token, auth.status, treeNonce]);

  const visibleFiles = useMemo<RepoFile[]>(
    () => (treeStatus === 'ready' ? filterRepoFiles(treeFiles, mapping) : []),
    [treeFiles, mapping, treeStatus],
  );

  useEffect(() => {
    if (treeStatus !== 'ready' || !mappingReady || route.path) return;
    if (visibleFiles.length === 0) return;
    const readme = visibleFiles.find((entry) => entry.path.toLowerCase() === 'readme.md');
    const firstMarkdown = visibleFiles.find((entry) => entry.kind === 'markdown');
    const chosen = readme ?? firstMarkdown ?? visibleFiles[0];
    navigate(repoHash({ owner, repo, ref: effectiveRef, path: chosen.path }), { replace: true });
  }, [treeStatus, mappingReady, route.path, visibleFiles, owner, repo, effectiveRef]);

  useEffect(() => {
    if (repoStatus === 'ready') {
      addRecentRepo({ owner, repo, path: route.path ?? undefined });
    }
  }, [owner, repo, repoStatus, route.path]);

  useEffect(() => {
    flushDraft();
    setConflict(false);
    setSaveOpen(false);

    if (!effectiveRef || !route.path || repoStatus !== 'ready' || auth.status === 'checking') {
      setFile(null);
      setFileStatus('idle');
      setFileError(null);
      setHtmlView(null);
      return;
    }

    const path = route.path;
    const ref = effectiveRef;
    const kind = docKindForPath(path);
    if (!kind) {
      setFile(null);
      setFileStatus('error');
      setFileError(new Error('Only Markdown and HTML files can be opened in MDWeave.'));
      setHtmlView(null);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    let prepared: PreparedHtml | null = null;

    setFileStatus('loading');
    setFileError(null);
    setFile(null);
    setHtmlView(null);
    setDraftStatus('clean');

    const load = async () => {
      try {
        const remote = await getFile(owner, repo, path, ref, auth.token, controller.signal);
        if (cancelled) return;

        if (kind === 'html') {
          const result = await prepareHtmlDocument({
            html: remote.content,
            path,
            owner,
            repo,
            ref,
            token: auth.token,
            signal: controller.signal,
          });
          if (cancelled) {
            result.revoke();
            return;
          }
          prepared = result;
          setHtmlView({
            key: `${ref}::${path}::${reloadNonce}`,
            path,
            srcdoc: result.srcdoc,
            outline: result.outline,
            missingAssets: result.missingAssets,
          });
          setFile({
            ref,
            path,
            kind,
            remoteContent: remote.content,
            content: remote.content,
            baseSha: remote.sha,
            sha: remote.sha,
            size: remote.size,
            draftRestored: false,
          });
          setFileStatus('ready');
          return;
        }

        const key = draftKey(owner, repo, ref, path);
        const draft = await getDraft(key);
        if (cancelled) return;

        let content = remote.content;
        let baseSha = remote.sha;
        let restored = false;
        if (draft && draft.content !== remote.content) {
          content = draft.content;
          baseSha = draft.baseSha ?? remote.sha;
          restored = true;
          if (draft.baseSha && draft.baseSha !== remote.sha) {
            setConflict(true);
          }
        } else if (draft) {
          await deleteDraft(key);
        }

        setFile({
          ref,
          path,
          kind,
          remoteContent: remote.content,
          content,
          baseSha,
          sha: remote.sha,
          size: remote.size,
          draftRestored: restored,
        });
        setDraftStatus(restored ? 'saved' : 'clean');
        setFileStatus('ready');
      } catch (caught: unknown) {
        if (cancelled || isAbortError(caught)) return;
        setFileError(caught);
        setFileStatus('error');
      }
    };

    void load();

    return () => {
      cancelled = true;
      controller.abort();
      prepared?.revoke();
    };
  }, [owner, repo, effectiveRef, route.path, repoStatus, auth.token, auth.status, reloadNonce, flushDraft]);

  useEffect(() => {
    if (!file || file.kind !== 'markdown' || fileStatus !== 'ready') return;
    const key = draftKey(owner, repo, file.ref, file.path);
    const dirty = file.content !== file.remoteContent;
    if (!dirty) {
      setDraftStatus('clean');
      void deleteDraft(key);
      return;
    }
    setDraftStatus('pending');
    const timer = window.setTimeout(() => {
      const draft: DraftRecord = {
        key,
        owner,
        repo,
        ref: file.ref,
        path: file.path,
        content: file.content,
        baseSha: file.baseSha,
        remoteContent: file.remoteContent,
        updatedAt: Date.now(),
      };
      void putDraft(draft).then(() => setDraftStatus('saved'));
    }, 650);
    return () => window.clearTimeout(timer);
  }, [file, fileStatus, owner, repo]);

  const deferredMarkdown = useDeferredValue(file?.kind === 'markdown' ? file.content : '');
  const markdownOutline = useMemo(
    () => (file?.kind === 'markdown' ? extractMarkdownOutline(deferredMarkdown) : []),
    [file?.kind, deferredMarkdown],
  );

  const routeKind = route.path ? docKindForPath(route.path) : null;
  const currentKind: DocKind | null = file?.kind ?? routeKind;
  const outline: OutlineItem[] = currentKind === 'markdown' ? markdownOutline : htmlView?.outline ?? [];
  const dirty = Boolean(file && file.kind === 'markdown' && file.content !== file.remoteContent);

  const handleEditorChange = useCallback((next: string) => {
    setFile((previous) => (previous && previous.kind === 'markdown' ? { ...previous, content: next } : previous));
  }, []);

  const selectFile = useCallback(
    (path: string) => {
      if (!effectiveRef) return;
      navigate(repoHash({ owner, repo, ref: effectiveRef, path }));
    },
    [owner, repo, effectiveRef],
  );

  const handleBranchChange = (nextRef: string) => {
    if (!nextRef || nextRef === effectiveRef) return;
    flushDraft();
    latestFileRef.current = null;
    setFile(null);
    setFileStatus('idle');
    setFileError(null);
    setHtmlView(null);
    setDraftStatus('clean');
    setConflict(false);
    setSaveOpen(false);
    navigate(repoHash({ owner, repo, ref: nextRef }));
  };

  const handleOutlineClick = (item: OutlineItem) => {
    if (currentKind === 'markdown') {
      editorRef.current?.scrollToOffset(item.offset ?? 0);
      return;
    }
    try {
      const target = htmlFrameRef.current?.contentDocument?.getElementById(item.id);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch {
      // The frame may still be loading or unavailable.
    }
  };

  const reloadFromGithub = async () => {
    if (!file) return;
    await deleteDraft(draftKey(owner, repo, file.ref, file.path));
    latestFileRef.current = null;
    setFile(null);
    setConflict(false);
    setDraftStatus('clean');
    setReloadNonce((value) => value + 1);
  };

  const discardDraft = async () => {
    if (!file) return;
    await deleteDraft(draftKey(owner, repo, file.ref, file.path));
    latestFileRef.current = null;
    setFile(null);
    setDraftStatus('clean');
    setConflict(false);
    setReloadNonce((value) => value + 1);
  };

  const requestSave = useCallback(
    (seedNewBranch = false) => {
      if (!file || file.kind !== 'markdown' || fileStatus !== 'ready') return;
      if (!auth.token) {
        onOpenToken();
        return;
      }
      if (!seedNewBranch && file.content === file.remoteContent) return;
      setSaveSeedNewBranch(seedNewBranch);
      setSaveOpen(true);
    },
    [file, fileStatus, auth.token, onOpenToken],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
      if (!file || file.kind !== 'markdown' || fileStatus !== 'ready') return;
      event.preventDefault();
      requestSave(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, fileStatus, requestSave]);

  const handleCommit = async (request: CommitRequest): Promise<CommitOutcome> => {
    const current = file;
    if (!current || current.kind !== 'markdown') {
      return { ok: false, error: 'Open a Markdown document before committing.' };
    }
    if (!auth.token) {
      return { ok: false, error: 'Connect a GitHub token with Contents read and write access before committing.' };
    }
    if (request.mode === 'new') {
      const validation = validateBranchName(request.branch);
      if (validation) return { ok: false, error: validation };
      if (request.branch === effectiveRef) {
        return { ok: false, error: 'Choose a branch name different from the current branch.' };
      }
      if (branches.includes(request.branch)) {
        return { ok: false, error: `The branch "${request.branch}" already exists. Choose another name.` };
      }
    }

    let targetBranch = effectiveRef;
    try {
      if (request.mode === 'new') {
        await createBranch(owner, repo, effectiveRef, request.branch, auth.token);
        targetBranch = request.branch;
        setBranches((previous) => (previous.includes(targetBranch) ? previous : [targetBranch, ...previous]));
      }

      const result: GitHubCommitResult = await commitFile({
        owner,
        repo,
        branch: targetBranch,
        path: current.path,
        content: current.content,
        sha: current.baseSha,
        message: request.message,
        token: auth.token,
      });

      const key = draftKey(owner, repo, current.ref, current.path);
      await deleteDraft(key);
      setConflict(false);
      setDraftStatus('clean');
      setSaveOpen(false);
      showToast(`Committed to ${targetBranch}`);

      if (request.mode === 'new') {
        latestFileRef.current = null;
        setFile(null);
        setFileStatus('loading');
        navigate(repoHash({ owner, repo, ref: targetBranch, path: current.path }));
      } else {
        setFile((previous) =>
          previous && previous.path === current.path && previous.ref === current.ref
            ? {
                ...previous,
                remoteContent: previous.content,
                baseSha: result.contentSha,
                sha: result.contentSha,
                draftRestored: false,
              }
            : previous,
        );
      }
      return { ok: true };
    } catch (caught: unknown) {
      if (caught instanceof GitHubError) {
        if (caught.kind === 'conflict') {
          setConflict(true);
          return {
            ok: false,
            conflict: true,
            error: `${caught.message} Reload from GitHub or choose “Create a new branch” to keep your draft.`,
          };
        }
        if (caught.kind === 'auth') onOpenToken();
        return { ok: false, error: caught.message };
      }
      return { ok: false, error: errorMessage(caught) };
    }
  };

  const handleShare = async () => {
    if (!file || fileStatus !== 'ready' || shareBusy) return;
    setShareBusy(true);
    try {
      const { buildSharedPage, downloadSharedPage } = await import('../lib/share');
      const result = await buildSharedPage({
        kind: file.kind,
        content: file.content,
        path: file.path,
        owner,
        repo,
        ref: file.ref,
        token: auth.token,
      });
      downloadSharedPage(result.html, result.fileName);
      const skipped = result.missingAssets > 0
        ? ` · ${result.missingAssets} ${result.missingAssets === 1 ? 'asset' : 'assets'} could not be embedded`
        : '';
      showToast(`Shared ${result.fileName}${skipped}`);
    } catch (caught: unknown) {
      showToast(`Could not share this page: ${errorMessage(caught)}`);
    } finally {
      setShareBusy(false);
    }
  };

  const openMapping = () => {
    if (!mappingReady) {
      showToast('Wait for the repository scan to finish.');
      return;
    }
    setMappingOpen(true);
  };

  const applyMapping = (next: MappingConfig) => {
    setMapping(next);
    saveMapping(owner, repo, next);
    setMappingOpen(false);
    const count = filterRepoFiles(treeFiles, next).length;
    showToast(`${count} ${count === 1 ? 'document' : 'documents'} visible in the navigator`);
  };

  const branchOptions = useMemo(() => {
    const list = effectiveRef ? [effectiveRef, ...branches] : [...branches];
    return Array.from(new Set(list));
  }, [effectiveRef, branches]);

  const repoErrorIsAccess = repoError instanceof GitHubError && ['auth', 'not-found', 'forbidden'].includes(repoError.kind);
  const fileErrorIsAccess = fileError instanceof GitHubError && ['auth', 'not-found', 'forbidden'].includes(fileError.kind);
  const treeErrorIsAccess = treeError instanceof GitHubError && ['auth', 'not-found', 'forbidden'].includes(treeError.kind);
  const docLabel = currentKind === 'html' ? 'HTML · read-only' : currentKind === 'markdown' ? 'Markdown' : null;

  const topbar = (
    <header className="topbar">
      <button
        className="icon-button topbar-menu"
        type="button"
        onClick={() => setSidebarOpen(true)}
        aria-label="Open navigator"
      >
        <Menu size={19} />
      </button>
      <div className="topbar-location">
        <span className="topbar-repo" title={`${owner}/${repo}`}>
          {owner}/<strong>{repo}</strong>
        </span>
        <label className="branch-select" title="Switch branch">
          <GitBranch size={14} />
          <select
            value={effectiveRef}
            onChange={(event) => handleBranchChange(event.target.value)}
            disabled={repoStatus !== 'ready' || branchOptions.length === 0}
            aria-label="Branch"
          >
            {branchOptions.length === 0 ? <option value="">Loading…</option> : null}
            {branchOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {route.path ? (
          <>
            <span className="topbar-sep">/</span>
            <span className="topbar-doc" title={route.path}>
              {route.path}
            </span>
          </>
        ) : null}
        {docLabel ? <span className={`doc-badge ${currentKind === 'html' ? 'is-html' : ''}`}>{docLabel}</span> : null}
      </div>
      <div className="topbar-actions">
        {dirty ? (
          <span className={`save-state save-state-${draftStatus}`}>
            {draftStatus === 'saved' ? (
              <>
                <Check size={14} /> Draft saved
              </>
            ) : (
              'Unsaved changes'
            )}
          </span>
        ) : null}
        {currentKind && fileStatus === 'ready' ? (
          <button
            className="button button-quiet button-share"
            type="button"
            onClick={handleShare}
            disabled={shareBusy}
            title="Download a self-contained HTML copy of this page"
            aria-label={shareBusy ? 'Preparing share file' : 'Share page'}
          >
            {shareBusy ? <Loader2 className="spin" size={15} /> : <Share2 size={15} />}
            <span>{shareBusy ? 'Preparing…' : 'Share'}</span>
          </button>
        ) : null}
        {currentKind === 'markdown' && fileStatus === 'ready' ? (
          <button
            className="button button-primary button-save"
            type="button"
            onClick={() => requestSave(false)}
            disabled={!dirty && Boolean(auth.token)}
            title={!auth.token ? 'Connect a GitHub token to commit' : dirty ? 'Commit changes (⌘S)' : 'No changes to commit'}
          >
            {auth.token ? <Save size={15} /> : <KeyRound size={15} />}
            <span>{auth.token ? 'Commit' : 'Connect'}</span>
          </button>
        ) : null}
        <button className="icon-button" type="button" onClick={openMapping} aria-label="Choose visible files" title="Choose visible files">
          <Settings2 size={18} />
        </button>
        <button className="icon-button" type="button" onClick={onToggleTheme} aria-label="Toggle color theme">
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button className="button button-quiet account-button topbar-account" type="button" onClick={onOpenToken}>
          {auth.user ? (
            <>
              <img className="avatar" src={auth.user.avatarUrl} alt="" referrerPolicy="no-referrer" />
              <span className="account-label">@{auth.user.login}</span>
            </>
          ) : (
            <>
              <KeyRound size={15} />
              <span className="account-label">Connect</span>
            </>
          )}
        </button>
      </div>
    </header>
  );

  const renderMain = () => {
    if (repoStatus === 'loading') {
      return <LoadingState label="Connecting to GitHub…" />;
    }
    if (repoStatus === 'error') {
      return (
        <StatePanel
          icon={<AlertTriangle size={26} />}
          title={repoErrorIsAccess ? 'This repository is not accessible' : 'Could not open this repository'}
          message={errorMessage(repoError)}
          actions={
            <>
              {(!auth.token || repoErrorIsAccess) && (
                <button className="button button-primary" type="button" onClick={onOpenToken}>
                  <KeyRound size={15} /> {auth.token ? 'Update token' : 'Connect GitHub'}
                </button>
              )}
              <button className="button button-quiet" type="button" onClick={() => setRepoNonce((value) => value + 1)}>
                <RefreshCw size={15} /> Retry
              </button>
              <button className="button button-quiet" type="button" onClick={onGoHome}>
                Back home
              </button>
            </>
          }
        />
      );
    }
    if (treeStatus === 'error') {
      return (
        <StatePanel
          icon={<AlertTriangle size={26} />}
          title="Could not scan this repository"
          message={errorMessage(treeError)}
          actions={
            <>
              {treeErrorIsAccess ? (
                <button className="button button-primary" type="button" onClick={onOpenToken}>
                  <KeyRound size={15} /> {auth.token ? 'Update token' : 'Connect GitHub'}
                </button>
              ) : null}
              <button className="button button-quiet" type="button" onClick={() => setTreeNonce((value) => value + 1)}>
                <RefreshCw size={15} /> Retry scan
              </button>
            </>
          }
        />
      );
    }
    if (!route.path) {
      if (treeStatus === 'loading' || !mappingReady) {
        return <LoadingState label="Scanning Markdown and HTML files…" />;
      }
      if (visibleFiles.length === 0) {
        return (
          <StatePanel
            icon={<BookOpen size={26} />}
            title="No documents match this mapping"
            message="Adjust the mapping to include documentation folders, README files, or a custom pattern."
            actions={
              <button className="button button-primary" type="button" onClick={openMapping}>
                <Settings2 size={15} /> Adjust mapping
              </button>
            }
          />
        );
      }
      return (
        <StatePanel
          icon={<BookOpen size={26} />}
          title="Choose a document"
          message="Pick a Markdown or HTML file from the navigator to start reading."
        />
      );
    }
    if (fileStatus === 'loading' || fileStatus === 'idle') {
      return <LoadingState label="Opening document…" />;
    }
    if (fileStatus === 'error') {
      return (
        <StatePanel
          icon={<AlertTriangle size={26} />}
          title={fileErrorIsAccess ? 'Could not load this document' : 'This document could not be opened'}
          message={errorMessage(fileError)}
          actions={
            <>
              {fileErrorIsAccess ? (
                <button className="button button-primary" type="button" onClick={onOpenToken}>
                  <KeyRound size={15} /> {auth.token ? 'Update token' : 'Connect GitHub'}
                </button>
              ) : null}
              <button className="button button-quiet" type="button" onClick={() => setReloadNonce((value) => value + 1)}>
                <RefreshCw size={15} /> Retry
              </button>
              <button className="button button-quiet" type="button" onClick={() => navigate(repoHash({ owner, repo, ref: effectiveRef }), { replace: true })}>
                Back to overview
              </button>
            </>
          }
        />
      );
    }
    if (file?.kind === 'markdown') {
      return (
        <div className="editor-pane">
          <div className="doc-banners">
            {file.draftRestored ? (
              <div className="banner banner-info">
                <span>Local draft restored.</span>
                <div className="banner-actions">
                  <button className="button button-small" type="button" onClick={discardDraft}>
                    Discard draft
                  </button>
                </div>
              </div>
            ) : null}
            {conflict ? (
              <div className="banner banner-warning">
                <span>This file changed on GitHub, or your draft started from an older version. Commit to a new branch or reload.</span>
                <div className="banner-actions">
                  <button className="button button-small" type="button" onClick={reloadFromGithub}>
                    <RefreshCw size={13} /> Reload from GitHub
                  </button>
                  <button className="button button-small button-primary" type="button" onClick={() => requestSave(true)}>
                    Commit to new branch
                  </button>
                </div>
              </div>
            ) : null}
          </div>
          <MarkdownEditor
            key={`${file.ref}::${file.path}::${reloadNonce}`}
            ref={editorRef}
            value={file.content}
            filePath={file.path}
            mediaLoader={mediaResolver.load}
            onChange={handleEditorChange}
          />
        </div>
      );
    }
    if (file?.kind === 'html' && htmlView) {
      return <HtmlView srcdoc={htmlView.srcdoc} title={file.path} frameRef={htmlFrameRef} missingAssets={htmlView.missingAssets} />;
    }
    return <LoadingState label="Preparing document…" />;
  };

  return (
    <div className={`workspace ${sidebarOpen ? 'sidebar-open' : ''}`}>
      <Sidebar
        key={`${owner}/${repo}`}
        owner={owner}
        repo={repo}
        files={visibleFiles}
        selectedPath={route.path}
        docKind={currentKind}
        outline={outline}
        filesLoading={repoStatus === 'loading' || treeStatus === 'loading' || !mappingReady}
        mapping={mapping}
        onSelectFile={selectFile}
        onOutlineClick={handleOutlineClick}
        onGoHome={() => {
          flushDraft();
          onGoHome();
        }}
        onOpenMapping={openMapping}
        onCloseMobile={() => setSidebarOpen(false)}
      />
      {sidebarOpen ? <div className="sidebar-scrim" onClick={() => setSidebarOpen(false)} /> : null}
      <main className="workspace-main">
        {topbar}
        <section className="document-area">{renderMain()}</section>
      </main>

      <MappingModal
        open={mappingOpen}
        owner={owner}
        repo={repo}
        files={treeFiles}
        mapping={mapping}
        onApply={applyMapping}
        onClose={() => setMappingOpen(false)}
      />

      <CommitModal
        open={saveOpen}
        path={file?.path ?? route.path ?? ''}
        currentRef={effectiveRef}
        branches={branches}
        initialNewBranch={saveSeedNewBranch}
        onClose={() => setSaveOpen(false)}
        onCommit={handleCommit}
      />

      {toast ? (
        <div className="toast" role="status">
          <Check size={15} /> {toast}
        </div>
      ) : null}
    </div>
  );
}
