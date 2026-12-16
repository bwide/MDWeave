import { useEffect, useState, type FormEvent } from 'react';
import { GitBranch, GitCommitHorizontal } from 'lucide-react';
import { fileName } from '../lib/repo';
import Modal from './Modal';

export interface CommitRequest {
  message: string;
  mode: 'current' | 'new';
  branch: string;
}

export type CommitOutcome = { ok: true } | { ok: false; error: string; conflict?: boolean };

interface CommitModalProps {
  open: boolean;
  path: string;
  currentRef: string;
  branches: string[];
  initialNewBranch: boolean;
  onClose: () => void;
  onCommit: (request: CommitRequest) => Promise<CommitOutcome>;
}

function suggestedBranch(path: string, branches: string[]): string {
  const base = fileName(path)
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'edit';
  const stem = `mdweave/${base}-edit`;
  if (!branches.includes(stem)) return stem;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '').slice(4);
  return `mdweave/${base}-${stamp}`;
}

export default function CommitModal({
  open,
  path,
  currentRef,
  branches,
  initialNewBranch,
  onClose,
  onCommit,
}: CommitModalProps) {
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<'current' | 'new'>('current');
  const [branch, setBranch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMessage(`Update ${fileName(path)}`);
    setMode(initialNewBranch ? 'new' : 'current');
    setBranch(suggestedBranch(path, branches));
    setError(null);
    setBusy(false);
  }, [open, path, initialNewBranch, branches]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!message.trim()) {
      setError('Add a commit message.');
      return;
    }
    if (mode === 'new' && !branch.trim()) {
      setError('Enter a name for the new branch.');
      return;
    }
    setBusy(true);
    try {
      const result = await onCommit({ message: message.trim(), mode, branch: branch.trim() });
      if (!result.ok) {
        setError(result.error);
        if (result.conflict) setMode('new');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Commit changes"
      subtitle={`${path} · commits through the GitHub API using your token`}
      onClose={busy ? () => undefined : onClose}
    >
      <form className="commit-form" onSubmit={handleSubmit}>
        <fieldset className="choice-group">
          <legend>Where should this commit go?</legend>
          <label className={`choice-card ${mode === 'current' ? 'is-selected' : ''}`}>
            <input type="radio" name="commit-mode" checked={mode === 'current'} onChange={() => setMode('current')} />
            <GitCommitHorizontal size={18} />
            <span>
              <strong>Commit to {currentRef}</strong>
              <small>Updates the branch you are viewing. If it changed on GitHub, the commit is rejected.</small>
            </span>
          </label>
          <label className={`choice-card ${mode === 'new' ? 'is-selected' : ''}`}>
            <input type="radio" name="commit-mode" checked={mode === 'new'} onChange={() => setMode('new')} />
            <GitBranch size={18} />
            <span>
              <strong>Create a new branch</strong>
              <small>Branch from {currentRef}, commit there, and keep the current branch untouched.</small>
            </span>
          </label>
        </fieldset>

        {mode === 'new' ? (
          <label className="field">
            <span>New branch name</span>
            <input
              type="text"
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              placeholder="mdweave/my-edit"
              spellCheck={false}
              autoCapitalize="off"
            />
          </label>
        ) : (
          <div className="commit-target">
            <GitCommitHorizontal size={15} /> Committing directly to <code>{currentRef}</code>
          </div>
        )}

        <label className="field">
          <span>Commit message</span>
          <textarea
            rows={3}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder="Describe this change"
          />
        </label>

        {error ? <div className="inline-error">{error}</div> : null}

        <div className="modal-actions">
          <button className="button button-quiet" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={busy}>
            {busy ? 'Committing…' : mode === 'new' ? 'Create branch & commit' : 'Commit changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
