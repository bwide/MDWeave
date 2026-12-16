import { useEffect, useMemo, useState } from 'react';
import { FolderSearch, ListFilter, SlidersHorizontal } from 'lucide-react';
import { mappingCounts } from '../lib/repo';
import type { MappingConfig, MappingPreset, TreeFile } from '../lib/types';
import Modal from './Modal';

interface MappingModalProps {
  open: boolean;
  owner: string;
  repo: string;
  files: TreeFile[];
  mapping: MappingConfig;
  onApply: (mapping: MappingConfig) => void;
  onClose: () => void;
}

const PRESETS: Array<{
  id: MappingPreset;
  title: string;
  description: string;
  icon: typeof FolderSearch;
}> = [
  {
    id: 'docs',
    title: 'Docs folders + READMEs',
    description: 'Markdown and HTML inside docs/.docs folders, plus README files anywhere in the repo.',
    icon: FolderSearch,
  },
  {
    id: 'all',
    title: 'All Markdown & HTML',
    description: 'Every .md and .html file, excluding build, vendor, dependency, and hidden tooling folders.',
    icon: ListFilter,
  },
  {
    id: 'custom',
    title: 'Custom patterns',
    description: 'Choose exactly which paths appear using include and exclude globs.',
    icon: SlidersHorizontal,
  },
];

function linesToList(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export default function MappingModal({ open, owner, repo, files, mapping, onApply, onClose }: MappingModalProps) {
  const [preset, setPreset] = useState<MappingPreset>(mapping.preset);
  const [includeText, setIncludeText] = useState(mapping.include.join('\n'));
  const [excludeText, setExcludeText] = useState(mapping.exclude.join('\n'));

  useEffect(() => {
    if (!open) return;
    setPreset(mapping.preset);
    setIncludeText(mapping.include.join('\n'));
    setExcludeText(mapping.exclude.join('\n'));
  }, [open, mapping]);

  const localMapping = useMemo<MappingConfig>(
    () => ({ preset, include: linesToList(includeText), exclude: linesToList(excludeText) }),
    [preset, includeText, excludeText],
  );

  const counts = useMemo(() => mappingCounts(files, localMapping), [files, localMapping]);

  const apply = () => {
    onApply({ preset, include: linesToList(includeText), exclude: linesToList(excludeText) });
  };

  return (
    <Modal
      open={open}
      title="Choose what appears in the navigator"
      subtitle={`${owner}/${repo} · only Markdown and HTML files can ever appear`}
      onClose={onClose}
      width="large"
      footer={
        <div className="mapping-footer">
          <span className="mapping-result">
            <ListFilter size={15} /> {counts.visible} of {counts.total} documents visible
          </span>
          <div className="modal-actions">
            <button className="button button-quiet" type="button" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" type="button" onClick={apply}>
              Apply mapping
            </button>
          </div>
        </div>
      }
    >
      <div className="preset-list" role="radiogroup" aria-label="Mapping preset">
        {PRESETS.map((item) => {
          const Icon = item.icon;
          const selected = preset === item.id;
          const preview = mappingCounts(files, { preset: item.id, include: [], exclude: [] });
          return (
            <label key={item.id} className={`preset-card ${selected ? 'is-selected' : ''}`}>
              <input
                type="radio"
                name="mapping-preset"
                checked={selected}
                onChange={() => setPreset(item.id)}
              />
              <span className="preset-icon">
                <Icon size={18} />
              </span>
              <span className="preset-copy">
                <strong>{item.title}</strong>
                <span>{item.description}</span>
              </span>
              <span className="preset-count">
                {item.id === 'docs' ? `${preview.docs} files` : item.id === 'all' ? `${preview.total} files` : ''}
              </span>
            </label>
          );
        })}
      </div>

      {preset === 'custom' ? (
        <div className="mapping-grid">
          <label className="field">
            <span>Include patterns</span>
            <textarea
              rows={5}
              value={includeText}
              onChange={(event) => setIncludeText(event.target.value)}
              placeholder={'docs/**\nApps/*/docs/**\n**/README.md'}
              spellCheck={false}
            />
            <small>One glob per line. A file must match at least one include pattern.</small>
          </label>
          <label className="field">
            <span>Exclude patterns</span>
            <textarea
              rows={5}
              value={excludeText}
              onChange={(event) => setExcludeText(event.target.value)}
              placeholder={'marketing/**\nFastlane/**\n**/archive/**'}
              spellCheck={false}
            />
            <small>Exclusions run after the preset and always win.</small>
          </label>
        </div>
      ) : (
        <label className="field mapping-exclude">
          <span>Additional exclusions for this map</span>
          <textarea
            rows={3}
            value={excludeText}
            onChange={(event) => setExcludeText(event.target.value)}
            placeholder={'marketing/**\nFastlane/**'}
            spellCheck={false}
          />
          <small>
            Optional. Use <code>*</code> within a folder and <code>**</code> across folders. The preset already
            skips build, vendor, dependency, and hidden tooling folders.
          </small>
        </label>
      )}

      {counts.visible === 0 ? (
        <div className="inline-warning">
          No files match this mapping. Broaden the preset or adjust your patterns before applying.
        </div>
      ) : null}
    </Modal>
  );
}
