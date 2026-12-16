import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  Folder,
  FolderOpen,
  Hash,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  ancestorDirs,
  buildFileTree,
  filterTree,
  type DirNode,
  type FileNode,
} from '../lib/repo';
import type { DocKind, MappingConfig, OutlineItem, RepoFile } from '../lib/types';

interface SidebarProps {
  owner: string;
  repo: string;
  files: RepoFile[];
  selectedPath: string | null;
  docKind: DocKind | null;
  outline: OutlineItem[];
  filesLoading: boolean;
  mapping: MappingConfig;
  onSelectFile: (path: string) => void;
  onOutlineClick: (item: OutlineItem) => void;
  onGoHome: () => void;
  onOpenMapping: () => void;
  onCloseMobile: () => void;
}

interface TreeBranchProps {
  node: DirNode;
  depth: number;
  expanded: Set<string>;
  forceExpanded: boolean;
  selectedPath: string | null;
  onToggle: (path: string) => void;
  onSelectFile: (path: string) => void;
}

function TreeBranch({ node, depth, expanded, forceExpanded, selectedPath, onToggle, onSelectFile }: TreeBranchProps) {
  return (
    <>
      {node.children.map((child) => {
        if (child.type === 'dir') {
          const open = forceExpanded || expanded.has(child.path);
          return (
            <div key={child.path} className="tree-branch">
              <button
                type="button"
                className="tree-row tree-dir"
                style={{ paddingLeft: `${10 + depth * 14}px` }}
                onClick={() => onToggle(child.path)}
                aria-expanded={open}
                title={child.path}
              >
                <span className="tree-chevron">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
                {open ? <FolderOpen size={15} /> : <Folder size={15} />}
                <span className="tree-label">{child.name}</span>
              </button>
              {open ? (
                <TreeBranch
                  node={child}
                  depth={depth + 1}
                  expanded={expanded}
                  forceExpanded={forceExpanded}
                  selectedPath={selectedPath}
                  onToggle={onToggle}
                  onSelectFile={onSelectFile}
                />
              ) : null}
            </div>
          );
        }
        const file = child as FileNode;
        const active = selectedPath === file.path;
        return (
          <button
            key={file.path}
            type="button"
            className={`tree-row tree-file ${active ? 'is-active' : ''}`}
            style={{ paddingLeft: `${12 + depth * 14}px` }}
            onClick={() => onSelectFile(file.path)}
            title={file.path}
          >
            <span className="tree-file-icon">
              {file.kind === 'markdown' ? <FileText size={15} /> : <Code2 size={15} />}
            </span>
            <span className="tree-label">{file.name}</span>
          </button>
        );
      })}
    </>
  );
}

export default function Sidebar({
  owner,
  repo,
  files,
  selectedPath,
  docKind,
  outline,
  filesLoading,
  mapping,
  onSelectFile,
  onOutlineClick,
  onGoHome,
  onOpenMapping,
  onCloseMobile,
}: SidebarProps) {
  const [tab, setTab] = useState<'files' | 'outline'>('files');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const filesRoot = useMemo(() => buildFileTree(files), [files]);

  useEffect(() => {
    if (!selectedPath) return;
    const ancestors = ancestorDirs(selectedPath);
    if (ancestors.length === 0) return;
    setExpanded((previous) => {
      if (ancestors.every((dir) => previous.has(dir))) return previous;
      const next = new Set(previous);
      for (const dir of ancestors) next.add(dir);
      return next;
    });
  }, [selectedPath]);

  const filteredRoot = useMemo(() => filterTree(filesRoot, query), [filesRoot, query]);
  const searching = query.trim().length > 0;
  const outlineCount = outline.length;

  const toggleDir = (path: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <button className="brand" type="button" onClick={onGoHome} title="Back to MDWeave home">
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="brand-name">MDWeave</span>
        </button>
        <button className="icon-button sidebar-close" type="button" onClick={onCloseMobile} aria-label="Close navigator">
          <X size={18} />
        </button>
      </div>

      <div className="repo-card">
        <div className="repo-card-text">
          <span className="repo-owner">{owner}</span>
          <strong className="repo-name">{repo}</strong>
        </div>
        <button className="mapping-button" type="button" onClick={onOpenMapping} title="Choose visible files">
          <SlidersHorizontal size={15} />
          <span>{mapping.preset === 'docs' ? 'Docs map' : mapping.preset === 'all' ? 'All files' : 'Custom map'}</span>
        </button>
      </div>

      <div className="sidebar-tabs" role="tablist" aria-label="Navigator views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'files'}
          className={`sidebar-tab ${tab === 'files' ? 'is-active' : ''}`}
          onClick={() => setTab('files')}
        >
          <FileText size={15} /> Files <span className="tab-count">{files.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'outline'}
          className={`sidebar-tab ${tab === 'outline' ? 'is-active' : ''}`}
          onClick={() => setTab('outline')}
        >
          <Hash size={15} /> Outline <span className="tab-count">{outlineCount}</span>
        </button>
      </div>

      {tab === 'files' ? (
        <>
          <div className="sidebar-search">
            <Search size={15} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search files"
              aria-label="Search files"
              spellCheck={false}
            />
            {query ? (
              <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={14} />
              </button>
            ) : null}
          </div>
          <nav className="file-nav" aria-label="Repository documents">
            {filesLoading ? (
              <div className="sidebar-empty">Scanning repository…</div>
            ) : files.length === 0 ? (
              <div className="sidebar-empty">
                <p>No Markdown or HTML files match this mapping.</p>
                <button className="button button-small" type="button" onClick={onOpenMapping}>
                  Adjust mapping
                </button>
              </div>
            ) : !filteredRoot || filteredRoot.children.length === 0 ? (
              <div className="sidebar-empty">No files match “{query}”.</div>
            ) : (
              <div className="tree">
                <TreeBranch
                  node={filteredRoot}
                  depth={0}
                  expanded={expanded}
                  forceExpanded={searching}
                  selectedPath={selectedPath}
                  onToggle={toggleDir}
                  onSelectFile={(path) => {
                    onSelectFile(path);
                    onCloseMobile();
                  }}
                />
              </div>
            )}
          </nav>
        </>
      ) : (
        <nav className="outline-nav" aria-label="Document outline">
          {!selectedPath ? (
            <div className="sidebar-empty">
              <BookOpen size={20} />
              <p>Open a document to see its outline.</p>
            </div>
          ) : outline.length === 0 ? (
            <div className="sidebar-empty">
              <p>
                {docKind === 'html'
                  ? 'This HTML document has no h1–h6 headings.'
                  : 'This document has no headings yet. Start a line with # to create one.'}
              </p>
            </div>
          ) : (
            <div className="outline-list">
              {outline.map((item, index) => (
                <button
                  key={`${item.id}-${index}`}
                  type="button"
                  className={`outline-item outline-level-${item.level}`}
                  style={{ paddingLeft: `${12 + (item.level - 1) * 14}px` }}
                  onClick={() => {
                    onOutlineClick(item);
                    onCloseMobile();
                  }}
                  title={item.text}
                >
                  {item.text}
                </button>
              ))}
            </div>
          )}
        </nav>
      )}
    </aside>
  );
}
