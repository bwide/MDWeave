import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import type { AuthController } from '../hooks/useAuth';
import Modal from './Modal';

interface TokenModalProps {
  open: boolean;
  auth: AuthController;
  onClose: () => void;
}

export default function TokenModal({ open, auth, onClose }: TokenModalProps) {
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(auth.remembered);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setToken('');
      setRemember(auth.remembered);
      setLocalError(null);
    }
  }, [open, auth.remembered]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    const result = await auth.connect(token, remember);
    if (result.ok) {
      setToken('');
      onClose();
    } else {
      setLocalError(result.error);
    }
  };

  const error = localError ?? auth.error;

  return (
    <Modal
      open={open}
      title={auth.user ? 'GitHub connection' : 'Connect GitHub'}
      subtitle={
        auth.user
          ? 'MDWeave talks to GitHub directly from this browser. No MDWeave server sees your token.'
          : 'Paste a fine-grained personal access token to edit repositories.'
      }
      onClose={onClose}
    >
      {auth.user ? (
        <div className="connected-card">
          <img className="avatar avatar-large" src={auth.user.avatarUrl} alt="" referrerPolicy="no-referrer" />
          <div className="connected-meta">
            <strong>{auth.user.name || auth.user.login}</strong>
            <span>@{auth.user.login}</span>
            <span className="token-storage-note">
              {auth.remembered ? 'Token remembered on this device.' : 'Token kept for this tab only.'}
            </span>
          </div>
          <button className="button button-quiet" type="button" onClick={auth.disconnect}>
            <LogOut size={16} /> Disconnect
          </button>
        </div>
      ) : null}

      <form className="token-form" onSubmit={handleSubmit}>
        {auth.user ? <h3>Use a different token</h3> : null}
        <div className="instructions-card">
          <div className="instructions-title">
            <ShieldCheck size={18} />
            <span>Create a fine-grained token</span>
          </div>
          <ol>
            <li>
              Open GitHub’s{' '}
              <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">
                new fine-grained token <ExternalLink size={12} />
              </a>{' '}
              page.
            </li>
            <li>
              Under <strong>Repository access</strong>, choose the repositories you want to edit.
            </li>
            <li>
              Under <strong>Repository permissions</strong>, set <strong>Contents</strong> to{' '}
              <strong>Read and write</strong>. Metadata access is added automatically.
            </li>
            <li>Generate the token and paste it below. It is sent only to api.github.com.</li>
          </ol>
        </div>

        <label className="field">
          <span>Personal access token</span>
          <div className="input-with-icon">
            <KeyRound size={16} />
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="github_pat_…"
              autoComplete="off"
              spellCheck={false}
              autoFocus
            />
          </div>
        </label>

        <label className="checkbox-row">
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          <span>
            Remember on this device
            <small>Stores the token in this browser’s localStorage. Leave off to keep it for this tab only.</small>
          </span>
        </label>

        {error ? <div className="inline-error">{error}</div> : null}

        <div className="modal-actions">
          <button className="button button-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={auth.connecting || !token.trim()}>
            {auth.connecting ? 'Checking…' : 'Connect token'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
