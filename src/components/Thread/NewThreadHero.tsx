import { FolderOpen } from 'lucide-react';
import type {
  HybridRoutingPolicy,
  InferenceProvider,
  ProjectRecord,
  ThreadRecord,
  ToolSystemMode,
} from '../../shared/types';
import { CodexLogo } from '../Brand/CodexLogo';

interface NewThreadHeroProps {
  project: ProjectRecord | null;
  thread: ThreadRecord | null;
  embedAboveComposer?: boolean;
  inferenceProvider?: InferenceProvider;
  toolSystem?: ToolSystemMode;
  hybridRouting?: HybridRoutingPolicy;
  skillsCount?: number;
  mcpCount?: number;
  onQuickPrompt: (prompt: string) => void;
  onOpenProject: () => void;
  onOpenModelSettings?: () => void;
  onToggleInteractionMode?: () => void;
}

export function NewThreadHero({
  project,
  thread,
  embedAboveComposer = false,
  onOpenProject,
}: NewThreadHeroProps) {
  if (!project) {
    return (
      <div
        className="empty-hero-stage"
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 32,
          position: 'relative',
        }}
      >
        <div className="ag-stage-gradient" aria-hidden="true" />
        <div
          className="ag-logo-lockup"
          style={{ maxWidth: 400, position: 'relative', zIndex: 1 }}
        >
          <div className="ag-hero-emblem">
            <CodexLogo size={38} variant="glyph" />
          </div>
          <h2 className="ag-logo-wordmark" style={{ margin: '10px 0 4px' }}>
            SmolCode
          </h2>
          <p
            style={{
              margin: '0 0 18px',
              fontSize: 13,
              color: 'var(--text-secondary)',
              lineHeight: 1.5,
              textAlign: 'center',
            }}
          >
            Open a local folder to start coding.
          </p>
          <button
            type="button"
            className="pressable codex-primary-btn"
            onClick={onOpenProject}
            style={{
              height: 36,
              padding: '0 18px',
              borderRadius: 10,
              border: 'none',
              background: 'var(--accent-primary)',
              color: 'var(--accent-primary-fg)',
              fontSize: 13.5,
              fontWeight: 500,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <FolderOpen size={15} aria-hidden="true" />
            <span>Open project folder</span>
          </button>
        </div>
      </div>
    );
  }

  const lockup = (
    <div className="ag-logo-lockup" data-embedded={embedAboveComposer ? 'true' : 'false'}>
      <div className="ag-hero-emblem">
        <CodexLogo size={38} variant="glyph" />
      </div>
      <div className="ag-logo-text-group">
        <span className="ag-logo-wordmark">SmolCode</span>
        {thread && project.name && (
          <span className="ag-logo-workspace">{project.name}</span>
        )}
      </div>
    </div>
  );

  if (embedAboveComposer) {
    return lockup;
  }

  return (
    <div
      className="empty-hero-stage"
      style={{
        flex: 1,
        overflowY: 'auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '28px 24px calc(var(--composer-dock-height, 144px) + 28px)',
        position: 'relative',
      }}
    >
      <div className="ag-stage-gradient" aria-hidden="true" />
      {lockup}
    </div>
  );
}
