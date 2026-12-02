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

const SPLASH_GREETINGS = [
  'Welcome back. Ready to work?',
  'Ready to build something new?',
  'What are we shipping today?',
  'Systems nominal. Ready when you are.',
  'New thread. Clean slate, full context.',
  'Standing by. Point me at the codebase.',
  "Back at the helm. What's next?",
  'Locked in. What should we tackle?',
] as const;

function pickSplashGreeting(seed?: string | null): string {
  if (!seed) return SPLASH_GREETINGS[0];
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return SPLASH_GREETINGS[hash % SPLASH_GREETINGS.length];
}

export function NewThreadHero({
  project,
  thread,
  embedAboveComposer = false,
  onOpenProject,
}: NewThreadHeroProps) {
  const splashGreeting = pickSplashGreeting(thread?.id ?? project?.id);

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
          style={{ maxWidth: 420, position: 'relative', zIndex: 1 }}
        >
          <div className="ag-hero-emblem">
            <CodexLogo size={64} variant="glyph" className="ag-hero-logo" />
          </div>
          <div className="ag-logo-text-group">
            <h2 className="ag-logo-splash" style={{ margin: '4px 0 2px' }}>
              {SPLASH_GREETINGS[0]}
            </h2>
            <span className="ag-logo-wordmark">SmolCode</span>
          </div>
          <p
            style={{
              margin: '2px 0 18px',
              fontSize: 'calc(13px * var(--text-scale, 1))',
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
              fontSize: 'calc(13.5px * var(--text-scale, 1))',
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
        <CodexLogo size={64} variant="glyph" className="ag-hero-logo" />
      </div>
      <div className="ag-logo-text-group">
        <h2 className="ag-logo-splash">{splashGreeting}</h2>
        <div className="ag-logo-meta">
          <span className="ag-logo-wordmark">SmolCode</span>
          {thread && project.name && (
            <>
              <span className="ag-logo-dot" aria-hidden="true">
                ·
              </span>
              <span className="ag-logo-workspace">{project.name}</span>
            </>
          )}
        </div>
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
