// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../../src/components/Composer/Composer';
import { ComposerBar } from '../../src/components/Composer/ComposerBar';
import { EffortSlider } from '../../src/components/Composer/EffortSlider';
import { FrostedSurface } from '../../src/components/Common/FrostedSurface';
import {
  THEME_PRESETS,
  deriveCustomThemeVariables,
  resolveWindowMaterial,
} from '../../src/shared/theme-presets';
import { CommandPalette } from '../../src/components/Modals/CommandPalette';
import { UndoConfirmModal } from '../../src/components/Modals/UndoConfirmModal';
import { ActivityTimeline } from '../../src/components/Thread/ActivityTimeline';
import { PlanCard } from '../../src/components/Thread/PlanCard';
import { QuestionCard } from '../../src/components/Thread/QuestionCard';
import { NewThreadHero } from '../../src/components/Thread/NewThreadHero';
import { ApprovalCard } from '../../src/components/Thread/ApprovalCard';
import { SubagentLaneCard } from '../../src/components/Thread/SubagentLaneCard';
import { ThreadView } from '../../src/components/Thread/ThreadView';
import { TurnItem } from '../../src/components/Thread/TurnItem';
import { SettingsView } from '../../src/components/Views/SettingsView';
import { McpView } from '../../src/components/Views/McpView';
import { SkillsView } from '../../src/components/Views/SkillsView';
import { Sidebar } from '../../src/components/Sidebar/Sidebar';
import { Titlebar } from '../../src/components/Titlebar';
import { Tooltip } from '../../src/components/Common/Tooltip';
import { BrowserTab } from '../../src/components/RightPanel/BrowserTab';
import { FilesInspectorTab } from '../../src/components/RightPanel/FilesInspectorTab';
import { RightWorkbenchPanel } from '../../src/components/RightPanel/RightWorkbenchPanel';
import { App } from '../../src/App';
import { DEFAULT_MCP_SERVERS, toDefaultServerConfig } from '../../electron/mcp/default-mcps';
import { SwarmMissionControl } from '../../src/components/Swarm/SwarmMissionControl';
import { SwarmSummaryCard } from '../../src/components/Swarm/SwarmSummaryCard';
import { DEFAULT_APP_SETTINGS } from '../../src/state/defaults';
import { formatElapsedDuration } from '../../src/utils/format-duration';
import type { OllamaModelInfo, SwarmSession, ThreadRecord, TurnRecord } from '../../src/shared/types';

afterEach(() => {
  cleanup();
});

const SAMPLE_THREAD: ThreadRecord = {
  id: 't1',
  projectId: 'p1',
  title: 'Fix auth token expiry',
  interactionMode: 'build',
  mainModel: 'qwen3.5:9b',
  fastModel: 'qwen3:1.7b',
  effort: 'medium',
  approvalPolicy: 'auto',
  draftText: '',
  draftChips: [],
  queuedPrompts: [],
  status: 'idle',
  unread: false,
  pinned: false,
  archived: false,
  createdAt: 1,
  updatedAt: 1,
};

const SAMPLE_MODELS: OllamaModelInfo[] = [
  {
    name: 'qwen3.5:9b',
    sizeBytes: 6550811412,
    parameterSize: '9.0B',
    quantizationLevel: 'Q4_K_M',
    capabilities: { tools: true, thinking: true, vision: true },
    contextLength: 262144,
  },
  {
    name: 'llama3.3:70b',
    sizeBytes: 42000000000,
    parameterSize: '70B',
    quantizationLevel: 'Q4_K_M',
    capabilities: { tools: true, thinking: false, vision: false },
    contextLength: 131072,
  },
];

describe('SmolCode UI components', () => {
  it('switches Build/Plan mode, Model, and Effort in ComposerBar without git controls', () => {
    const onUpdate = vi.fn();
    render(
      <ComposerBar
        thread={SAMPLE_THREAD}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        latestTelemetry={null}
        showAdvancedDualModel={false}
        pinFastToCpu={false}
        activeContextTokens={3200}
        contextBudget={16384}
        isBusy={false}
        canSend={true}
        followUpMode="queue"
        recording={false}
        transcribing={false}
        onToggleFollowUpMode={vi.fn()}
        onToggleRecording={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
        onCompactThread={vi.fn()}
        onUpdateThread={onUpdate}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );

    expect(screen.queryByTitle(/Base branch:/i)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/Environment:/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle(/Toggle Build \/ Plan mode/i));
    expect(onUpdate).toHaveBeenCalledWith({ interactionMode: 'plan' });

    fireEvent.click(screen.getByTitle(/Reasoning Effort: Medium/i));
    fireEvent.click(screen.getByRole('button', { name: 'Ultra' }));
    expect(onUpdate).toHaveBeenCalledWith({ effort: 'xhigh' });

    fireEvent.click(screen.getByTitle(/^Model:/i));
    fireEvent.click(screen.getByText('llama3.3:70b'));
    expect(onUpdate).toHaveBeenCalledWith({
      mainModel: 'llama3.3:70b',
      fastModel: 'llama3.3:70b',
    });
  });

  it('renders Antigravity-style live file inspection pills, active TurnItem status, and Plan/Question cards', () => {
    const onApprove = vi.fn();
    const onAnswer = vi.fn();
    render(
      <div>
        <TurnItem
          isStreaming={true}
          threadStatus="thinking"
          turn={{
            id: 'turn-live',
            threadId: 't1',
            role: 'assistant',
            content: '',
            createdAt: Date.now(),
            toolCalls: [
              {
                id: 'r1',
                toolName: 'read_range',
                summary: 'src/auth.ts L1-90',
                argsPreview: '{}',
                status: 'running',
                filePath: 'src/auth.ts',
              },
            ],
          }}
        />
        <ActivityTimeline
          toolCalls={[
            {
              id: '1',
              toolName: 'repo_search',
              summary: '"auth"',
              argsPreview: '{}',
              status: 'ok',
              filePath: 'src/auth.ts',
            },
            {
              id: '2',
              toolName: 'read_symbol',
              summary: 'src/session.ts::login',
              argsPreview: '{}',
              status: 'ok',
              filePath: 'src/session.ts',
            },
            {
              id: '3',
              toolName: 'patch_file',
              summary: 'src/auth.ts',
              argsPreview: '{}',
              status: 'ok',
              filePath: 'src/auth.ts',
              linesAdded: 4,
              linesRemoved: 1,
            },
          ]}
        />
        <PlanCard
          plan={{
            id: 'p1',
            title: 'Refactor auth session',
            summary: 'Update token TTL cleanly',
            architecture: 'Stateless JWT verifier backed by rotating signing keys',
            stack: ['TypeScript', 'Node.js'],
            components: ['TokenSigner', 'SessionMiddleware'],
            designNotes: ['Rotate keys without invalidating active sessions'],
            steps: [{ id: 's1', title: 'Update ttl constant', status: 'pending' }],
          }}
          onApproveAndImplement={onApprove}
        />
        <QuestionCard
          prompt={{
            id: 'q1',
            question: 'Which storage backend?',
            options: [{ label: 'SQLite' }, { label: 'Postgres' }],
            allowCustom: true,
          }}
          onSubmitAnswer={onAnswer}
        />
      </div>,
    );

    expect(screen.getByText('Looking at auth.ts...')).toBeInTheDocument();
    expect(screen.getByText('Analyzed 2 files')).toBeInTheDocument();
    expect(screen.getByText('session.ts')).toBeInTheDocument();
    expect(screen.getByText('Edited')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Implement plan'));
    expect(onApprove).toHaveBeenCalled();

    fireEvent.click(screen.getByText('SQLite'));
    expect(onAnswer).toHaveBeenCalledWith(['SQLite']);
  });

  it('supports Appearance Studio theme presets, accent swatches, density, and glass settings', async () => {
    const onSaveSettings = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsView
        tab="appearance"
        onChangeTab={vi.fn()}
        settings={DEFAULT_APP_SETTINGS}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        projects={[]}
        activeProject={null}
        onBack={vi.fn()}
        onSaveSettings={onSaveSettings}
        onRefreshModels={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.queryByText('Git & Worktrees')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('Midnight Slate'));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ themePreset: 'midnight', theme: 'dark' });

    await act(async () => {
      fireEvent.click(screen.getByText('Violet'));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ accentColor: 'violet' });

    await act(async () => {
      fireEvent.click(screen.getByText('compact'));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ uiDensity: 'compact' });

    await act(async () => {
      fireEvent.click(screen.getByText('rich'));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ glassIntensity: 'rich' });
  });

  it('renders ThreadView empty state without git copy and exposes Latest pill when scrolled up', () => {
    const { rerender } = render(
      <ThreadView
        project={{ id: 'p1', name: 'DemoApp', rootPath: 'C:/tmp/demo', createdAt: 1 }}
        thread={SAMPLE_THREAD}
        turns={[]}
        approvals={[]}
        onQuickPrompt={vi.fn()}
        onOpenProject={vi.fn()}
        onResolveApproval={vi.fn()}
        onRestoreSnapshot={vi.fn()}
        onForkTurn={vi.fn()}
        onApprovePlan={vi.fn()}
        onAnswerQuestion={vi.fn()}
        onEditUserPrompt={vi.fn()}
      />,
    );

    expect(screen.getByAltText('SmolCode')).toBeInTheDocument();
    expect(screen.getByText('SmolCode')).toBeInTheDocument();
    expect(screen.getByText('DemoApp')).toBeInTheDocument();
    expect(screen.queryByText('Review local diff')).not.toBeInTheDocument();

    rerender(
      <ThreadView
        project={{ id: 'p1', name: 'DemoApp', rootPath: 'C:/tmp/demo', createdAt: 1 }}
        thread={SAMPLE_THREAD}
        turns={[
          { id: 'u1', threadId: 't1', role: 'user', content: 'Hello', createdAt: 1 },
          { id: 'a1', threadId: 't1', role: 'assistant', content: 'World', createdAt: 2 },
        ]}
        approvals={[]}
        onQuickPrompt={vi.fn()}
        onOpenProject={vi.fn()}
        onResolveApproval={vi.fn()}
        onRestoreSnapshot={vi.fn()}
        onForkTurn={vi.fn()}
        onApprovePlan={vi.fn()}
        onAnswerQuestion={vi.fn()}
        onEditUserPrompt={vi.fn()}
      />,
    );

    const scrollContainer = document.querySelector('[style*="overflow-y: auto"]') as HTMLDivElement;
    expect(scrollContainer).toBeTruthy();
    Object.defineProperty(scrollContainer, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 400, configurable: true });
    Object.defineProperty(scrollContainer, 'scrollTop', { value: 200, configurable: true, writable: true });

    fireEvent.wheel(scrollContainer, { deltaY: -120 });
    fireEvent.scroll(scrollContainer);
    expect(screen.getByLabelText('Scroll to latest message')).toBeInTheDocument();
  });

  it('filters CommandPalette, places MCP tab below Skills in Sidebar, and supports McpView defaults, JSON import & scaffolding', async () => {
    const onSelectThread = vi.fn();
    const onClose = vi.fn();
    const onNavigateView = vi.fn();
    const onSaveMcpServer = vi.fn().mockImplementation(async (srv) => ({
      id: srv.id ?? 'new-mcp',
      name: srv.name,
      transport: srv.transport ?? 'stdio',
      enabled: srv.enabled ?? true,
      ...srv,
    }));
    const onTestMcpServer = vi.fn().mockResolvedValue(undefined);
    const onScaffoldMcpServer = vi.fn().mockResolvedValue({
      id: 'scaff-1',
      name: 'sprite-tools',
      transport: 'stdio',
      command: 'node',
      args: ['server.mjs'],
      enabled: true,
    });
    const onCreateWithAi = vi.fn();
    const defaultServers = DEFAULT_MCP_SERVERS.map(toDefaultServerConfig);

    render(
      <div>
        <Sidebar
          width={268}
          centerView="mcp"
          projects={[]}
          threads={[]}
          activeThreadId={null}
          skillsCount={4}
          mcpCount={defaultServers.length}
          enabledMcpCount={0}
          automationsCount={1}
          onNewThread={vi.fn()}
          onAddProject={vi.fn()}
          onRemoveProject={vi.fn()}
          onOpenProjectEnv={vi.fn()}
          onToggleProject={vi.fn()}
          onSelectThread={vi.fn()}
          onRenameThread={vi.fn()}
          onTogglePin={vi.fn()}
          onArchiveThread={vi.fn()}
          onDeleteThread={vi.fn()}
          onNavigateView={onNavigateView}
          onOpenShortcuts={vi.fn()}
        />
        <CommandPalette
          threads={[SAMPLE_THREAD]}
          commands={[{ id: 'c1', label: 'Toggle Sidebar', group: 'View', run: vi.fn() }]}
          onSelectThread={onSelectThread}
          onClose={onClose}
        />
        <SettingsView
          tab="general"
          onChangeTab={vi.fn()}
          settings={DEFAULT_APP_SETTINGS}
          models={SAMPLE_MODELS}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          projects={[]}
          activeProject={null}
          onBack={vi.fn()}
          onSaveSettings={async () => {}}
          onRefreshModels={async () => {}}
        />
        <McpView
          project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:/repo', createdAt: 1 }}
          mcpServers={defaultServers}
          onBack={vi.fn()}
          onSaveMcpServer={onSaveMcpServer}
          onDeleteMcpServer={vi.fn().mockResolvedValue(undefined)}
          onTestMcpServer={onTestMcpServer}
          onScaffoldMcpServer={onScaffoldMcpServer}
          onRestoreDefaults={vi.fn().mockResolvedValue(undefined)}
          onCreateWithAi={onCreateWithAi}
        />
      </div>,
    );

    const input = screen.getByLabelText('Search commands and threads');
    fireEvent.change(input, { target: { value: 'auth token' } });
    fireEvent.click(screen.getByText('Fix auth token expiry'));
    expect(onSelectThread).toHaveBeenCalledWith('t1');

    // SettingsView no longer carries duplicate MCP tab
    expect(screen.queryByRole('button', { name: 'MCP Servers' })).not.toBeInTheDocument();

    // Sidebar places MCP directly below Skills
    const sidebar = screen.getByLabelText('Workspace and thread navigation');
    const skillsBtn = within(sidebar).getByRole('button', { name: /Skills/i });
    const mcpBtn = within(sidebar).getByRole('button', { name: /MCP/i });
    expect(skillsBtn.compareDocumentPosition(mcpBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(mcpBtn);
    expect(onNavigateView).toHaveBeenCalledWith('mcp');

    // McpView renders Blender, ArtCraft, Figma, Canva and other defaults
    expect(screen.getByText('artcraft')).toBeInTheDocument();
    expect(screen.getByText('figma')).toBeInTheDocument();
    expect(screen.getByText('canva')).toBeInTheDocument();
    expect(screen.getByText('playwright')).toBeInTheDocument();

    // Toggle Blender enablement & Test
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Toggle blender' }));
    });
    expect(onSaveMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'blender', enabled: true }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Test' }));
    });
    expect(onTestMcpServer).toHaveBeenCalled();

    // Create with AI trigger
    fireEvent.click(screen.getByRole('button', { name: 'Create with AI' }));
    expect(onCreateWithAi).toHaveBeenCalled();

    // Open Add / Create panel -> Paste JSON import
    fireEvent.click(screen.getByRole('button', { name: 'Add / Create MCP' }));
    fireEvent.click(screen.getByRole('button', { name: 'Paste JSON' }));
    const jsonBox = screen.getByLabelText('Paste mcpServers JSON');
    fireEvent.change(jsonBox, {
      target: {
        value: JSON.stringify({
          mcpServers: {
            linear: { type: 'http', url: 'https://mcp.linear.app/mcp' },
          },
        }),
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Import 1 server/i }));
    });
    expect(onSaveMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'linear',
        transport: 'http',
        url: 'https://mcp.linear.app/mcp',
      }),
    );

    // Re-open -> Create New MCP scaffold
    fireEvent.click(screen.getByRole('button', { name: 'Add / Create MCP' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create New MCP' }));
    fireEvent.change(screen.getByLabelText('New MCP server slug'), {
      target: { value: 'sprite-tools' },
    });
    fireEvent.change(screen.getByLabelText('New MCP server description'), {
      target: { value: 'Sprite helper tools' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Create & connect/i }));
    });
    expect(onScaffoldMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'sprite-tools',
        description: 'Sprite helper tools',
        scope: 'repo',
      }),
    );
  });

  it('renders live command output, interactive file pills, Retry/Fix action, PlanCard progress, and Obscura settings', async () => {
    const onPreviewFile = vi.fn();
    const onOpenFileInEditor = vi.fn();
    const onRetryToolError = vi.fn();
    const onSaveSettings = vi.fn().mockResolvedValue(undefined);

    render(
      <div>
        <ActivityTimeline
          isStreaming={true}
          onPreviewFile={onPreviewFile}
          onOpenFileInEditor={onOpenFileInEditor}
          onRetryToolError={onRetryToolError}
          toolCalls={[
            {
              id: 't-read',
              toolName: 'read_range',
              summary: 'src/app.ts L10-20',
              argsPreview: '{}',
              filePath: 'src/app.ts',
              status: 'ok',
              durationMs: 4,
            },
            {
              id: 't-cmd',
              toolName: 'run_command',
              summary: 'npm test',
              argsPreview: '{"command":"npm test"}',
              liveOutput: 'RUN v5.1.1\nPASS tests/a.test.ts',
              status: 'running',
            },
            {
              id: 't-err',
              toolName: 'patch_hashline',
              summary: 'src/broken.ts',
              argsPreview: '{}',
              resultPreview: 'Anchor mismatch at 10:aa',
              filePath: 'src/broken.ts',
              status: 'error',
              durationMs: 8,
            },
          ]}
        />
        <PlanCard
          plan={{
            id: 'p1',
            title: 'Upgrade agent',
            summary: 'Live steps',
            approved: true,
            steps: [
              { id: 'step-1', title: 'Read files', status: 'done' },
              { id: 'step-2', title: 'Patch code', status: 'in_progress' },
            ],
          }}
          onApproveAndImplement={vi.fn()}
        />
        <SettingsView
          tab="general"
          onChangeTab={vi.fn()}
          settings={DEFAULT_APP_SETTINGS}
          models={SAMPLE_MODELS}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          projects={[]}
          activeProject={null}
          onBack={vi.fn()}
          onSaveSettings={onSaveSettings}
          onRefreshModels={vi.fn().mockResolvedValue(undefined)}
        />
      </div>,
    );

    // Live command output visible while running
    expect(screen.getByText(/PASS tests\/a\.test\.ts/)).toBeInTheDocument();

    // Clicking file pill triggers preview; Ctrl+Click opens in external editor
    const pill = screen.getByRole('button', { name: 'Preview src/app.ts' });
    fireEvent.click(pill);
    expect(onPreviewFile).toHaveBeenCalledWith('src/app.ts', 10, 20);
    fireEvent.click(pill, { ctrlKey: true });
    expect(onOpenFileInEditor).toHaveBeenCalledWith('src/app.ts');

    // Failed tool calls are hidden cleanly instead of surfacing Retry/Fix error banners
    expect(screen.queryByText('Tool failed')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry / Fix' })).not.toBeInTheDocument();
    expect(onRetryToolError).not.toHaveBeenCalled();

    // PlanCard shows progress counter & active step status
    expect(screen.getByText('1/2 steps')).toBeInTheDocument();
    expect(screen.getByText('Patch code').closest('li')).toHaveAttribute('data-status', 'in_progress');

    // Obscura toggle in SettingsView (binary path input removed since Obscura is bundled)
    expect(screen.queryByLabelText(/Obscura Binary Path/i)).not.toBeInTheDocument();
    const toggle = screen.getByLabelText(/Internet Lookup via Obscura/i);
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ webLookupEnabled: false });
  });

  it('attaches clean skill chips via Composer SlashMenu and supports SkillsView scopes, delete, and Generate with AI', async () => {
    const onUpdateThread = vi.fn();
    const onDeleteSkill = vi.fn().mockResolvedValue(undefined);
    const onGenerateWithAi = vi.fn();

    const sampleSkills = [
      {
        id: 'sk-repo',
        name: 'smolcode-testing',
        description: 'Vitest conventions',
        sourcePath: 'C:/repo/.smolcode/skills/smolcode-testing/SKILL.md',
        scope: 'repo' as const,
        content: 'Run npm test.',
        tags: ['testing'],
      },
      {
        id: 'sk-bi',
        name: 'skill-creator',
        description: 'Author skills',
        sourcePath: 'builtin://skill-creator/SKILL.md',
        scope: 'builtin' as const,
        content: 'Use save_skill.',
      },
    ];

    render(
      <div>
        <Composer
          thread={SAMPLE_THREAD}
          models={SAMPLE_MODELS}
          skills={sampleSkills}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          latestTelemetry={null}
          showAdvancedDualModel={false}
          pinFastToCpu={false}
          activeContextTokens={100}
          contextBudget={8192}
          onUpdateThread={onUpdateThread}
          onSendPrompt={vi.fn()}
          onSteerThread={vi.fn()}
          onEnqueuePrompt={vi.fn()}
          onRemoveQueuedPrompt={vi.fn()}
          onStopThread={vi.fn()}
          onSlashAction={vi.fn()}
          onAttachFiles={vi.fn()}
          onOpenSkills={vi.fn()}
        />
        <SkillsView
          project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:/repo', createdAt: 1 }}
          skills={sampleSkills}
          onBack={vi.fn()}
          onUseSkill={vi.fn()}
          onCreateSkill={vi.fn().mockResolvedValue(undefined)}
          onUpdateSkill={vi.fn().mockResolvedValue(undefined)}
          onDeleteSkill={onDeleteSkill}
          onGenerateWithAi={onGenerateWithAi}
        />
      </div>,
    );

    const textarea = screen.getByLabelText('Prompt composer');
    await act(async () => {
      fireEvent.change(textarea, { target: { value: '/smolcode' } });
    });

    const option = screen.getByRole('option', { name: /\/smolcode-testing/i });
    fireEvent.click(option);
    expect(onUpdateThread).toHaveBeenCalledWith({
      draftChips: [
        {
          id: 'skill:smolcode-testing',
          kind: 'skill',
          label: '/smolcode-testing',
          skillName: 'smolcode-testing',
        },
      ],
      draftText: '',
    });

    // SkillsView filter & actions
    fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
    expect(onGenerateWithAi).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete skill smolcode-testing' }));
    expect(onDeleteSkill).toHaveBeenCalledWith(
      'C:/repo/.smolcode/skills/smolcode-testing/SKILL.md',
      'p1',
    );
  });

  it('triggers slash skill autocomplete anywhere in the chat field while preserving surrounding prompt text', async () => {
    const onUpdateThread = vi.fn();
    const skills = [
      {
        id: 'builtin-emil-design-eng',
        name: 'emil-design-eng',
        description: "Emil Kowalski's design engineering philosophy for UI polish.",
        sourcePath: 'builtin://emil-design-eng/SKILL.md',
        scope: 'builtin' as const,
        content: '# Design Engineering',
      },
      {
        id: 'builtin-swarm',
        name: 'swarm',
        description: 'Multi-agent swarm orchestration.',
        sourcePath: 'builtin://swarm/SKILL.md',
        scope: 'builtin' as const,
        content: '# Swarm',
      },
    ];

    render(
      <Composer
        thread={SAMPLE_THREAD}
        models={SAMPLE_MODELS}
        skills={skills}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        latestTelemetry={null}
        showAdvancedDualModel={false}
        pinFastToCpu={false}
        activeContextTokens={100}
        contextBudget={8192}
        onUpdateThread={onUpdateThread}
        onSendPrompt={vi.fn()}
        onSteerThread={vi.fn()}
        onEnqueuePrompt={vi.fn()}
        onRemoveQueuedPrompt={vi.fn()}
        onStopThread={vi.fn()}
        onSlashAction={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
      />,
    );

    const textarea = screen.getByLabelText('Prompt composer') as HTMLTextAreaElement;

    // File paths and URLs must not open SlashMenu
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Check https://example.com/foo and src/App.tsx' } });
    });
    expect(screen.queryByRole('listbox', { name: 'Slash commands and skills' })).not.toBeInTheDocument();

    // Typing /emil mid-sentence after prompt text opens SlashMenu with matching skills (and hides /new /compact)
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Polish this modal /emil' } });
    });
    expect(screen.queryByRole('option', { name: /\/new/i })).not.toBeInTheDocument();
    const emilOption = screen.getByRole('option', { name: /\/emil-design-eng/i });
    fireEvent.click(emilOption);

    expect(onUpdateThread).toHaveBeenCalledWith({
      draftChips: [
        {
          id: 'skill:emil-design-eng',
          kind: 'skill',
          label: '/emil-design-eng',
          skillName: 'emil-design-eng',
        },
      ],
      draftText: 'Polish this modal ',
    });
    expect(textarea.value).toBe('Polish this modal ');

    // Editing /swa in the middle of existing text (cursor between /swa and trailing words) preserves both sides
    textarea.focus();
    await act(async () => {
      fireEvent.change(textarea, {
        target: { value: 'Run /swa audit now', selectionStart: 8 },
      });
    });
    const swarmOption = screen.getByRole('option', { name: /\/swarm/i });
    fireEvent.click(swarmOption);
    expect(onUpdateThread).toHaveBeenLastCalledWith({
      draftChips: [
        {
          id: 'skill:swarm',
          kind: 'skill',
          label: '/swarm',
          skillName: 'swarm',
        },
      ],
      draftText: 'Run audit now',
    });
  });

  it('supports TurnItem Undo triggers, multi-question Antigravity QuestionCard, and UndoConfirmModal diff preview', async () => {
    const onUndoTrigger = vi.fn();
    const onAnswer = vi.fn();
    const onConfirmUndo = vi.fn().mockResolvedValue(undefined);

    const prevSmolcode = window.smolcode;
    (window as unknown as { smolcode: unknown }).smolcode = {
      previewUndoToTurn: vi.fn().mockResolvedValue({
        threadId: 't1',
        targetTurnId: 'u-1',
        rollbackStartTurnId: 'u-1',
        hasSnapshot: true,
        snapshotId: 'snap-1',
        restoredPrompt: 'Refactor auth check',
        restoredChips: [],
        turnsToRemoveCount: 2,
        fileChanges: [
          {
            path: 'src/auth.ts',
            status: 'modified',
            additions: 1,
            deletions: 1,
            lines: [
              { kind: 'remove', oldLine: 10, text: 'return false;' },
              { kind: 'add', newLine: 10, text: 'return true;' },
            ],
          },
        ],
      }),
    };

    try {
      render(
        <div>
          <TurnItem
            isStreaming={false}
            canUndo={true}
            onRestoreSnapshot={onUndoTrigger}
            turn={{
              id: 'u-1',
              threadId: 't1',
              role: 'user',
              content: 'Refactor auth check',
              createdAt: 100,
            }}
          />
          <TurnItem
            isStreaming={false}
            canUndo={true}
            onRestoreSnapshot={onUndoTrigger}
            turn={{
              id: 'a-1',
              threadId: 't1',
              role: 'assistant',
              content: 'Completed',
              createdAt: 101,
            }}
          />
          <QuestionCard
            prompt={{
              id: 'q-multi',
              question: 'Confirm confirmation style?',
              options: [
                { label: '(Recommended) Preview modal', description: 'Show file diffs first' },
                { label: 'Immediate undo' },
              ],
              allowCustom: true,
              questions: [
                {
                  id: 'q-style',
                  question: 'Confirm confirmation style?',
                  options: [
                    { label: '(Recommended) Preview modal', description: 'Show file diffs first' },
                    { label: 'Immediate undo' },
                  ],
                  allowCustom: true,
                },
                {
                  id: 'q-triggers',
                  question: 'Which triggers to include?',
                  multiSelect: true,
                  options: [
                    { label: 'User turns' },
                    { label: 'Assistant turns' },
                  ],
                  allowCustom: true,
                },
              ],
            }}
            onSubmitAnswer={onAnswer}
          />
          <UndoConfirmModal
            threadId="t1"
            targetTurnId="u-1"
            onConfirm={onConfirmUndo}
            onClose={vi.fn()}
          />
        </div>,
      );

      // TurnItem shows "Undo to this point" on both user and assistant turns
      const undoBtns = screen.getAllByRole('button', { name: /Undo to this point/i });
      expect(undoBtns.length).toBeGreaterThanOrEqual(2);
      fireEvent.click(undoBtns[0]);
      expect(onUndoTrigger).toHaveBeenCalledWith('u-1');

      // Multi-question QuestionCard shows Step indicator & Recommended badge
      expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
      expect(screen.getByText('Recommended')).toBeInTheDocument();
      fireEvent.click(screen.getByText('Preview modal'));

      // Advances automatically to Question 2 (multiSelect checkboxes)
      expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
      expect(screen.getByText('Select multiple')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('checkbox', { name: /User turns/i }));
      fireEvent.click(screen.getByRole('checkbox', { name: /Assistant turns/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
      expect(onAnswer).toHaveBeenCalledWith(
        [
          'Confirm confirmation style?: (Recommended) Preview modal',
          'Which triggers to include?: User turns, Assistant turns',
        ],
        {
          'q-style': ['(Recommended) Preview modal'],
          'q-triggers': ['User turns', 'Assistant turns'],
        },
      );

      // UndoConfirmModal displays fetched file diff & confirms
      expect(await screen.findByText('src/auth.ts')).toBeInTheDocument();
      expect(screen.getByText('return false;')).toBeInTheDocument();
      expect(screen.getByText('2 turns removed')).toBeInTheDocument();
      const dialog = screen.getByRole('dialog');
      const modalConfirm = within(dialog).getByRole('button', {
        name: 'Undo to this point',
      });
      await act(async () => {
        fireEvent.click(modalConfirm);
      });
      expect(onConfirmUndo).toHaveBeenCalledTimes(1);
    } finally {
      (window as unknown as { smolcode: unknown }).smolcode = prevSmolcode;
    }
  });

  it('renders FrostedSurface variants and resolves Windows Acrylic material by glassIntensity and preset', () => {
    const onPillClick = vi.fn();

    render(
      <div>
        <FrostedSurface variant="composer" cornerRadius={22} aria-label="Floating composer">
          <span>Composer content</span>
        </FrostedSurface>
        <FrostedSurface
          variant="pill"
          cornerRadius={999}
          asButton
          onClick={onPillClick}
          aria-label="Latest pill"
        >
          <span>Latest</span>
        </FrostedSurface>
      </div>,
    );

    const composerSurface = screen.getByLabelText('Floating composer');
    expect(composerSurface).toHaveAttribute('data-frosted-variant', 'composer');
    expect(composerSurface).toHaveClass('codex-frosted-surface');

    const pillButton = screen.getByRole('button', { name: 'Latest pill' });
    expect(pillButton).toHaveAttribute('data-frosted-variant', 'pill');
    fireEvent.click(pillButton);
    expect(onPillClick).toHaveBeenCalledTimes(1);

    const acrylicDark = resolveWindowMaterial('dark', 'obsidian', 'subtle', true);
    expect(acrylicDark.useAcrylic).toBe(true);
    expect(acrylicDark.backgroundColor).toBe('#00000000');
    expect(acrylicDark.overlayColor).toBe('#00000000');

    const acrylicOff = resolveWindowMaterial('light', 'alabaster', 'off', false);
    expect(acrylicOff.useAcrylic).toBe(false);
    expect(acrylicOff.backgroundColor).toBe('#ffffff');
    expect(acrylicOff.overlayColor).toBe('#f7f7f8');

    const highContrast = resolveWindowMaterial('dark', 'high-contrast', 'rich', true);
    expect(highContrast.useAcrylic).toBe(false);
    expect(highContrast.backgroundColor).toBe('#070709');
  });

  it('hides failed read_range / explore calls while preserving successful reads', () => {
    render(
      <ActivityTimeline
        toolCalls={[
          {
            id: 'r1',
            toolName: 'read_range',
            summary: 'main.py L105-145',
            argsPreview: '{}',
            resultPreview: 'File: main.py',
            status: 'ok',
            durationMs: 1,
            filePath: 'main.py',
          },
          {
            id: 'r2',
            toolName: 'read_range',
            summary: 'main.py L105-145',
            argsPreview: '{}',
            resultPreview: 'LoopGuard: "read_range" was already called on this unchanged workspace state.',
            status: 'error',
            durationMs: 0,
            filePath: 'main.py',
          },
          {
            id: 'r3',
            toolName: 'read_range',
            summary: 'main.py L1-20',
            argsPreview: '{}',
            resultPreview: 'File: main.py',
            status: 'ok',
            durationMs: 1,
            filePath: 'main.py',
          },
        ]}
      />,
    );

    expect(screen.queryByText('Tool failed')).not.toBeInTheDocument();
    expect(screen.queryByText(/already called on this unchanged workspace state/i)).not.toBeInTheDocument();
    expect(screen.getByText('Analyzed 1 file')).toBeInTheDocument();
  });

  it('supports Codex-style EffortSlider keyboard & drag interactions, Create image mode, and ChatGPT image cards + lightbox', async () => {
    const onUpdateThread = vi.fn();
    const onChangeSize = vi.fn();
    const onSaveImage = vi.fn().mockResolvedValue(undefined);
    const onCopyImage = vi.fn().mockResolvedValue(true);
    const onReusePrompt = vi.fn();

    render(
      <div>
        <ComposerBar
          thread={{
            ...SAMPLE_THREAD,
            draftChips: [
              {
                id: 'skill:image-gen',
                kind: 'skill',
                label: '/image-gen',
                skillName: 'image-gen',
              },
            ],
          }}
          models={SAMPLE_MODELS}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          latestTelemetry={null}
          showAdvancedDualModel={false}
          pinFastToCpu={false}
          activeContextTokens={1200}
          contextBudget={16384}
          isBusy={false}
          canSend={true}
          followUpMode="queue"
          recording={false}
          transcribing={false}
          imageGenSize="1024x1024"
          onChangeImageGenSize={onChangeSize}
          onToggleFollowUpMode={vi.fn()}
          onToggleRecording={vi.fn()}
          onAttachFiles={vi.fn()}
          onOpenSkills={vi.fn()}
          onCompactThread={vi.fn()}
          onUpdateThread={onUpdateThread}
          onSend={vi.fn()}
          onStop={vi.fn()}
        />
        <TurnItem
          isStreaming={true}
          threadStatus="thinking"
          turn={{
            id: 'turn-img-streaming',
            threadId: 't1',
            role: 'assistant',
            content: '',
            toolCalls: [
              {
                id: 'img-tool-1',
                toolName: 'generate_image',
                summary: 'Minimalist glass prism',
                argsPreview: '{"prompt":"Minimalist glass prism","size":"1024x576"}',
                status: 'running',
              },
            ],
            createdAt: Date.now(),
          }}
        />
        <TurnItem
          isStreaming={false}
          turn={{
            id: 'turn-img-done',
            threadId: 't1',
            role: 'assistant',
            content: 'Generated your prism artwork.',
            generatedImages: [
              {
                id: 'gen-1',
                threadId: 't1',
                turnId: 'turn-img-done',
                prompt: 'Minimalist glass prism on dark obsidian desk',
                filePath: 'C:\\tmp\\prism.png',
                dataUrl:
                  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW0cAAAAASUVORK5CYII=',
                width: 1024,
                height: 1024,
                steps: 8,
                seed: 12345,
                model: 'x/flux2-klein',
                backend: 'ollama',
                durationMs: 2400,
                createdAt: Date.now(),
              },
            ],
            createdAt: Date.now(),
          }}
          onSaveGeneratedImage={onSaveImage}
          onCopyGeneratedImage={onCopyImage}
          onReuseImagePrompt={onReusePrompt}
        />
      </div>,
    );

    // Codex Effort Slider keyboard stepping
    fireEvent.click(screen.getByTitle(/Reasoning Effort: Medium/i));
    const slider = screen.getByRole('slider', { name: 'Reasoning effort' });
    expect(slider).toHaveAttribute('aria-valuenow', '1');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onUpdateThread).toHaveBeenCalledWith({ effort: 'high' });
    fireEvent.keyDown(slider, { key: 'End' });
    expect(onUpdateThread).toHaveBeenCalledWith({ effort: 'xhigh' });
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onUpdateThread).toHaveBeenCalledWith({ effort: 'low' });

    // Inline aspect ratio selector when Create image is active
    fireEvent.click(screen.getByTitle(/Image size: Square/i));
    fireEvent.click(screen.getByText(/Landscape \(1024×576\)/i));
    expect(onChangeSize).toHaveBeenCalledWith('1024x576');

    // Generating placeholder procedural ocean canvas (no text, no icons) + aspect ratio + completed image card + lightbox
    const generatingStatus = screen.getByRole('status', { name: 'Generating image' });
    expect(generatingStatus).toBeInTheDocument();
    expect(generatingStatus.textContent).toBe('');
    expect(generatingStatus.querySelector('svg')).toBeNull();
    expect(generatingStatus.querySelector('canvas.gemini-ocean-canvas')).toBeInTheDocument();
    expect(generatingStatus).toHaveStyle({ aspectRatio: '1024 / 576' });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save image to workspace' }));
      await Promise.resolve();
    });
    expect(onSaveImage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Reuse image prompt' }));
    expect(onReusePrompt).toHaveBeenCalledWith('Minimalist glass prism on dark obsidian desk');

    fireEvent.click(
      screen.getByRole('button', { name: /Inspect generated image: Minimalist glass prism/i }),
    );
    const lightbox = screen.getByRole('dialog', { name: 'Generated image preview' });
    expect(lightbox).toBeInTheDocument();
    expect(within(lightbox).getByText(/Backend: ollama/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Generated image preview' })).not.toBeInTheDocument();
  });

  it('renders animated cosmic starfield on Ultra effort mode and inline description in Settings variant', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <EffortSlider variant="popover" value="low" onChange={onChange} />,
    );

    expect(screen.getByRole('slider', { name: 'Reasoning effort' })).toHaveAttribute(
      'aria-valuetext',
      'Low',
    );
    expect(container.querySelector('.codex-effort-stars')).not.toBeInTheDocument();
    expect(container.querySelector('.codex-effort-footer')).not.toBeInTheDocument();

    rerender(<EffortSlider variant="inline" value="xhigh" onChange={onChange} />);
    expect(screen.getByRole('slider', { name: 'Reasoning effort' })).toHaveAttribute(
      'aria-valuetext',
      'Ultra',
    );
    expect(container.querySelector('.codex-effort-stars')).toBeInTheDocument();
    expect(container.querySelectorAll('.codex-effort-star').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.codex-effort-nebula').length).toBe(2);
    expect(container.querySelectorAll('.codex-effort-glint').length).toBe(3);
    expect(screen.getByText(/24k ctx · 8k out/i)).toBeInTheDocument();

    // Switching from non-Ultra to Ultra triggers shockwave + sparks burst
    rerender(<EffortSlider variant="popover" value="medium" onChange={onChange} />);
    expect(container.querySelector('.codex-effort-ultra-burst')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ultra' }));
    expect(onChange).toHaveBeenCalledWith('xhigh');
    rerender(<EffortSlider variant="popover" value="xhigh" onChange={onChange} />);
    expect(container.querySelector('.codex-effort-ultra-burst')).toBeInTheDocument();
    expect(container.querySelector('.codex-effort-shockwave')).toBeInTheDocument();
    expect(container.querySelectorAll('.codex-effort-spark').length).toBe(10);
  });

  it('defaults to blackHole theme settings and organizes Fast Scout inside unified Model popover', () => {
    expect(DEFAULT_APP_SETTINGS.themePreset).toBe('blackHole');
    expect(DEFAULT_APP_SETTINGS.glassIntensity).toBe('off');
    expect(DEFAULT_APP_SETTINGS.fontSize).toBe('lg');
    expect(DEFAULT_APP_SETTINGS.toolTimelineStyle).toBe('minimal');
    expect(DEFAULT_APP_SETTINGS.showAdvancedDualModel).toBe(true);
    const onUpdate = vi.fn();

    render(
      <ComposerBar
        thread={SAMPLE_THREAD}
        models={[
          ...SAMPLE_MODELS,
          {
            name: 'qwen3:1.7b',
            sizeBytes: 1200000000,
            parameterSize: '1.7B',
            quantizationLevel: 'Q4_K_M',
            capabilities: { tools: true, thinking: false, vision: false },
            contextLength: 32768,
          },
        ]}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        latestTelemetry={null}
        showAdvancedDualModel={DEFAULT_APP_SETTINGS.showAdvancedDualModel}
        pinFastToCpu={false}
        activeContextTokens={1200}
        contextBudget={16384}
        isBusy={false}
        canSend={true}
        followUpMode="queue"
        recording={false}
        transcribing={false}
        onToggleFollowUpMode={vi.fn()}
        onToggleRecording={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
        onCompactThread={vi.fn()}
        onUpdateThread={onUpdate}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );

    // Fast Scout is no longer a separate pill on the bar, but indicated on Model trigger & selectable inside popover
    expect(screen.getByLabelText(/Fast Scout: qwen3:1\.7b/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTitle(/^Model:/i));
    fireEvent.click(screen.getByRole('tab', { name: /Fast Scout/i }));
    fireEvent.click(screen.getByText('llama3.3:70b'));
    expect(onUpdate).toHaveBeenCalledWith({ fastModel: 'llama3.3:70b' });
  });

  it('preserves measured turn offsets without overlapping when generating images in an existing chat', async () => {
    const origOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;

    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 800,
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get() {
        const idx = (this as HTMLElement).getAttribute?.('data-index');
        if (idx === '0' || idx === '1' || idx === '2') return 420;
        if (idx === '3') {
          return (this as HTMLElement).querySelector('.chatgpt-image-card') ? 480 : 120;
        }
        return 2000;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        const idx = (this as HTMLElement).getAttribute?.('data-index');
        if (idx === '0' || idx === '1' || idx === '2') return 420;
        if (idx === '3') {
          return (this as HTMLElement).querySelector('.chatgpt-image-card') ? 480 : 120;
        }
        return 2000;
      },
    });

    HTMLElement.prototype.getBoundingClientRect = function () {
      const idx = (this as HTMLElement).getAttribute?.('data-index');
      const h =
        idx === '0' || idx === '1' || idx === '2'
          ? 420
          : idx === '3'
            ? (this as HTMLElement).querySelector('.chatgpt-image-card')
              ? 480
              : 120
            : 2000;
      return {
        width: 800,
        height: h,
        top: 0,
        left: 0,
        bottom: h,
        right: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    };

    try {
      const project = { id: 'p1', name: 'DemoApp', rootPath: 'C:/tmp/demo', createdAt: 1 };
      const baseTurns: TurnRecord[] = [
        { id: 'u1', threadId: 't1', role: 'user', content: 'First prompt', createdAt: 1 },
        { id: 'a1', threadId: 't1', role: 'assistant', content: 'Long earlier answer', createdAt: 2 },
        { id: 'u2', threadId: 't1', role: 'user', content: 'Draw a prism', createdAt: 3 },
      ];

      const { rerender } = render(
        <ThreadView
          project={project}
          thread={SAMPLE_THREAD}
          turns={baseTurns}
          approvals={[]}
          onQuickPrompt={vi.fn()}
          onOpenProject={vi.fn()}
          onResolveApproval={vi.fn()}
          onRestoreSnapshot={vi.fn()}
          onForkTurn={vi.fn()}
          onApprovePlan={vi.fn()}
          onAnswerQuestion={vi.fn()}
          onEditUserPrompt={vi.fn()}
        />,
      );

      const streamingTurn: TurnRecord = {
        id: 'a2',
        threadId: 't1',
        role: 'assistant',
        content: '',
        toolCalls: [
          {
            id: 'tc-img',
            toolName: 'generate_image',
            summary: 'glass prism',
            argsPreview: '1024x1024',
            status: 'running',
          },
        ],
        createdAt: 4,
      };

      await act(async () => {
        rerender(
          <ThreadView
            project={project}
            thread={{ ...SAMPLE_THREAD, status: 'verifying' }}
            turns={[...baseTurns, streamingTurn]}
            approvals={[]}
            onQuickPrompt={vi.fn()}
            onOpenProject={vi.fn()}
            onResolveApproval={vi.fn()}
            onRestoreSnapshot={vi.fn()}
            onForkTurn={vi.fn()}
            onApprovePlan={vi.fn()}
            onAnswerQuestion={vi.fn()}
            onEditUserPrompt={vi.fn()}
          />,
        );
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(screen.getByRole('status', { name: 'Generating image' })).toBeInTheDocument();
      const row1 = document.querySelector('[data-index="1"]') as HTMLElement;
      const row2 = document.querySelector('[data-index="2"]') as HTMLElement;
      const row3 = document.querySelector('[data-index="3"]') as HTMLElement;
      expect(row1.style.transform).toBe('translateY(420px)');
      expect(row2.style.transform).toBe('translateY(840px)');
      expect(row3.style.transform).toBe('translateY(1260px)');

      const finishedTurn: TurnRecord = {
        id: 'a2',
        threadId: 't1',
        role: 'assistant',
        content: 'Generated image.',
        toolCalls: [
          {
            id: 'tc-img',
            toolName: 'generate_image',
            summary: 'glass prism',
            argsPreview: '1024x1024',
            status: 'ok',
            durationMs: 1200,
          },
        ],
        generatedImages: [
          {
            id: 'img-99',
            threadId: 't1',
            turnId: 'a2',
            filePath: 'C:/tmp/prism.png',
            dataUrl: 'data:image/png;base64,AAAA',
            prompt: 'glass prism',
            width: 1024,
            height: 1024,
            steps: 4,
            seed: 42,
            backend: 'sd-cpp',
            model: 'sdxl-turbo',
            durationMs: 1200,
            createdAt: 5,
          },
        ],
        createdAt: 4,
      };

      await act(async () => {
        rerender(
          <ThreadView
            project={project}
            thread={{ ...SAMPLE_THREAD, status: 'idle' }}
            turns={[...baseTurns, finishedTurn]}
            approvals={[]}
            onQuickPrompt={vi.fn()}
            onOpenProject={vi.fn()}
            onResolveApproval={vi.fn()}
            onRestoreSnapshot={vi.fn()}
            onForkTurn={vi.fn()}
            onApprovePlan={vi.fn()}
            onAnswerQuestion={vi.fn()}
            onEditUserPrompt={vi.fn()}
          />,
        );
      });

      const img = screen.getByAltText('glass prism');
      await act(async () => {
        fireEvent.load(img);
        await new Promise((r) => setTimeout(r, 30));
      });

      expect((document.querySelector('[data-index="1"]') as HTMLElement).style.transform).toBe(
        'translateY(420px)',
      );
      expect((document.querySelector('[data-index="2"]') as HTMLElement).style.transform).toBe(
        'translateY(840px)',
      );
      expect((document.querySelector('[data-index="3"]') as HTMLElement).style.transform).toBe(
        'translateY(1260px)',
      );
    } finally {
      if (origOffsetHeight) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetHeight);
      } else {
        delete (HTMLElement.prototype as { offsetHeight?: unknown }).offsetHeight;
      }
      if (origClientHeight) {
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
      } else {
        delete (HTMLElement.prototype as { clientHeight?: unknown }).clientHeight;
      }
      if (origClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
      }
      HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
    }
  });

  it('replaces top-right Open button with minimal Right Panel toggle and screenshot-faithful RightWorkbenchPanel home menu', () => {
    const onToggleRightPanel = vi.fn();
    const onOpenInEditor = vi.fn();
    const onChangeTab = vi.fn();
    const onToggleTerminal = vi.fn();

    const { rerender } = render(
      <Titlebar
        project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }}
        thread={SAMPLE_THREAD}
        centerView="thread"
        sidebarOpen={true}
        rightPanelOpen={false}
        onToggleSidebar={vi.fn()}
        onToggleRightPanel={onToggleRightPanel}
        onNewThread={vi.fn()}
        onRenameThread={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mini/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle right panel (Ctrl+Shift+B)' }));
    expect(onToggleRightPanel).toHaveBeenCalled();

    rerender(
      <RightWorkbenchPanel
        width={360}
        activeTab="home"
        project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }}
        thread={SAMPLE_THREAD}
        turns={[]}
        settings={{ ...DEFAULT_APP_SETTINGS, preferredEditor: 'auto' }}
        resolvedTheme="dark"
        activeSwarm={null}
        swarmActiveCount={0}
        gitSummary={{
          isGitRepo: true,
          branch: 'main',
          ahead: 0,
          behind: 0,
          changes: [{ relPath: 'src/App.tsx', status: 'modified', staged: false }],
        }}
        inspectTarget={null}
        terminalOpen={false}
        onChangeTab={onChangeTab}
        onClose={vi.fn()}
        onInspectFile={vi.fn()}
        onAttachChip={vi.fn()}
        onGitSummaryChange={vi.fn()}
        onOpenInEditor={onOpenInEditor}
        onToggleTerminal={onToggleTerminal}
        onToggleTheme={vi.fn()}
        onOpenFullSettings={vi.fn()}
        onRefreshTurns={vi.fn(async () => {})}
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByPlaceholderText('Search files or symbols')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Options' })).not.toBeInTheDocument();
    expect(screen.queryByText('Artifacts')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open in Editor' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Review/i }));
    expect(onChangeTab).toHaveBeenCalledWith('changes');
    fireEvent.click(screen.getByRole('button', { name: 'Open File' }));
    expect(onChangeTab).toHaveBeenCalledWith('files');
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
    expect(onToggleTerminal).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Browser' }));
    expect(onChangeTab).toHaveBeenCalledWith('browser');
    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }));
    expect(onOpenInEditor).toHaveBeenCalledWith('C:\\coding Q4 2026\\SmolCode', 'explorer', false);

    const moreBtn = screen.getByRole('button', { name: 'More panel options' });
    fireEvent.click(moreBtn);
    expect(screen.getByRole('menu', { name: 'Panel options menu' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('menuitem', { name: 'VS Code' }));
    expect(onOpenInEditor).toHaveBeenCalledWith('C:\\coding Q4 2026\\SmolCode', 'vscode', true);
    expect(screen.queryByRole('menu', { name: 'Panel options menu' })).not.toBeInTheDocument();

    fireEvent.click(moreBtn);
    expect(screen.getByRole('menu', { name: 'Panel options menu' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Panel options menu' })).not.toBeInTheDocument();
  });

  it('switches inference provider, manages API key, and switches Tool Call System in SettingsView', async () => {
    const onSaveSettings = vi.fn(async () => {});
    const onSetProviderApiKey = vi.fn(async () => ({
      provider: 'gemini' as const,
      hasKey: true,
      maskedHint: 'AIza••••9999',
    }));
    const onClearProviderApiKey = vi.fn(async () => ({
      provider: 'gemini' as const,
      hasKey: false,
    }));

    const { rerender } = render(
      <SettingsView
        tab="models"
        onChangeTab={vi.fn()}
        settings={DEFAULT_APP_SETTINGS}
        models={SAMPLE_MODELS}
        providerStatuses={[
          { provider: 'deepseek', hasKey: false },
          { provider: 'gemini', hasKey: false },
          { provider: 'openai', hasKey: false },
        ]}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        projects={[]}
        activeProject={null}
        onBack={vi.fn()}
        onSaveSettings={onSaveSettings}
        onRefreshModels={vi.fn(async () => {})}
        onSetProviderApiKey={onSetProviderApiKey}
        onClearProviderApiKey={onClearProviderApiKey}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Mistral AI/i }));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ inferenceProvider: 'mistral' });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /NVIDIA NIM/i }));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ inferenceProvider: 'nvidia' });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Gemini/i }));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ inferenceProvider: 'gemini' });

    const keyInput = screen.getByLabelText('Gemini API Key');
    fireEvent.change(keyInput, { target: { value: 'AIzaSyTestKey9999' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save & Fetch' }));
    });
    expect(onSetProviderApiKey).toHaveBeenCalledWith('gemini', 'AIzaSyTestKey9999');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Codemode \(TS SDK\)/i }));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ toolSystem: 'codemode' });

    rerender(
      <SettingsView
        tab="models"
        onChangeTab={vi.fn()}
        settings={{ ...DEFAULT_APP_SETTINGS, inferenceProvider: 'gemini', toolSystem: 'codemode' }}
        models={[
          {
            name: 'gemini-2.5-pro',
            provider: 'gemini',
            sizeBytes: 0,
            parameterSize: 'Cloud',
            quantizationLevel: 'API',
            capabilities: { tools: true, thinking: true, vision: true },
            contextLength: 1048576,
          },
        ]}
        providerStatuses={[{ provider: 'gemini', hasKey: true, maskedHint: 'AIza••••9999' }]}
        vram={{ totalMb: 0, freeMb: 0, loadedModels: [] }}
        projects={[]}
        activeProject={null}
        onBack={vi.fn()}
        onSaveSettings={onSaveSettings}
        onRefreshModels={vi.fn(async () => {})}
        onSetProviderApiKey={onSetProviderApiKey}
        onClearProviderApiKey={onClearProviderApiKey}
      />,
    );

    expect(screen.getByText(/Connected · 1 model/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear Gemini API key' }));
    });
    expect(onClearProviderApiKey).toHaveBeenCalledWith('gemini');
  });

  it('scopes ComposerBar model list to active cloud provider, shows Codemode badge, and offers settings jump when key missing', () => {
    const onUpdate = vi.fn();
    const onOpenSettings = vi.fn();

    const cloudModels: OllamaModelInfo[] = [
      {
        name: 'deepseek-chat',
        provider: 'deepseek',
        sizeBytes: 0,
        parameterSize: 'Cloud',
        quantizationLevel: 'API',
        capabilities: { tools: true, thinking: false, vision: false },
        contextLength: 131072,
      },
      {
        name: 'deepseek-reasoner',
        provider: 'deepseek',
        sizeBytes: 0,
        parameterSize: 'Cloud',
        quantizationLevel: 'API',
        capabilities: { tools: true, thinking: true, vision: false },
        contextLength: 131072,
      },
    ];

    const { rerender } = render(
      <ComposerBar
        thread={{ ...SAMPLE_THREAD, mainModel: 'deepseek-chat', fastModel: 'deepseek-chat' }}
        models={cloudModels}
        vram={{ totalMb: 0, freeMb: 0, loadedModels: [] }}
        latestTelemetry={null}
        inferenceProvider="deepseek"
        toolSystem="codemode"
        showAdvancedDualModel={true}
        pinFastToCpu={false}
        activeContextTokens={1200}
        contextBudget={131072}
        isBusy={false}
        canSend={true}
        followUpMode="queue"
        recording={false}
        transcribing={false}
        onOpenModelSettings={onOpenSettings}
        onToggleFollowUpMode={vi.fn()}
        onToggleRecording={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
        onCompactThread={vi.fn()}
        onUpdateThread={onUpdate}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );

    // Fast Scout pill is hidden in Cloud mode
    expect(screen.queryByTitle(/Fast Scout Model:/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle(/^Model:/i));
    expect(screen.getByText('DeepSeek Models')).toBeInTheDocument();
    expect(screen.getByText('Codemode')).toBeInTheDocument();
    fireEvent.click(screen.getByText('deepseek-reasoner'));
    expect(onUpdate).toHaveBeenCalledWith({
      mainModel: 'deepseek-reasoner',
      fastModel: 'deepseek-reasoner',
    });

    // When no API key / models, clicking Open Model Settings jumps to Settings
    rerender(
      <ComposerBar
        thread={{ ...SAMPLE_THREAD, mainModel: '' }}
        models={[]}
        vram={{ totalMb: 0, freeMb: 0, loadedModels: [] }}
        latestTelemetry={null}
        inferenceProvider="openai"
        toolSystem="smolcode"
        showAdvancedDualModel={false}
        pinFastToCpu={false}
        activeContextTokens={0}
        contextBudget={128000}
        isBusy={false}
        canSend={false}
        followUpMode="queue"
        recording={false}
        transcribing={false}
        onOpenModelSettings={onOpenSettings}
        onToggleFollowUpMode={vi.fn()}
        onToggleRecording={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
        onCompactThread={vi.fn()}
        onUpdateThread={onUpdate}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTitle(/^Model:/i));
    fireEvent.click(screen.getByRole('button', { name: 'Open Model Settings' }));
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it('renders Antigravity centered NewThreadHero, Composer centered dock, SubagentLaneCard, and ModelsRoutingTab hybrid routing', () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <div>
        <NewThreadHero
          embedAboveComposer
          project={{ id: 'p-hero', name: 'ArgonRepo', rootPath: 'C:/tmp/argon', createdAt: 1 }}
          thread={SAMPLE_THREAD}
          inferenceProvider="local"
          toolSystem="auto"
          skillsCount={3}
          mcpCount={1}
          onQuickPrompt={vi.fn()}
          onOpenProject={vi.fn()}
          onOpenModelSettings={vi.fn()}
        />
        <Composer
          centered
          thread={SAMPLE_THREAD}
          models={SAMPLE_MODELS}
          skills={[]}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          latestTelemetry={null}
          showAdvancedDualModel={false}
          pinFastToCpu={false}
          activeContextTokens={0}
          contextBudget={16384}
          onUpdateThread={vi.fn()}
          onSendPrompt={vi.fn()}
          onSteerThread={vi.fn()}
          onEnqueuePrompt={vi.fn()}
          onRemoveQueuedPrompt={vi.fn()}
          onStopThread={vi.fn()}
          onSlashAction={vi.fn()}
          onAttachFiles={vi.fn()}
          onOpenSkills={vi.fn()}
        />
        <SubagentLaneCard
          run={{
            id: 'sub-1',
            parentTurnId: 'turn-1',
            role: 'scout',
            provider: 'local',
            model: 'qwen3:1.7b',
            status: 'ok',
            tokensUsed: 420,
            durationMs: 420,
            worktreeBranch: 'smolcode/subagent-1',
            summary: 'Located call sites cleanly',
          }}
        />
        <SettingsView
          tab="models"
          onChangeTab={vi.fn()}
          settings={{
            ...DEFAULT_APP_SETTINGS,
            inferenceProvider: 'anthropic',
            toolSystem: 'auto',
            hybridRouting: {
              ...DEFAULT_APP_SETTINGS.hybridRouting!,
              enabled: true,
            },
          }}
          models={SAMPLE_MODELS}
          providerStatuses={[
            { provider: 'openai', hasKey: false },
            { provider: 'deepseek', hasKey: false },
            { provider: 'gemini', hasKey: false },
            { provider: 'anthropic', hasKey: true },
            { provider: 'openrouter', hasKey: false },
          ]}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          projects={[]}
          activeProject={null}
          onBack={vi.fn()}
          onSaveSettings={onSave}
          onRefreshModels={vi.fn(async () => {})}
          onSetProviderApiKey={vi.fn(async () => {})}
          onClearProviderApiKey={vi.fn(async () => {})}
        />
      </div>,
    );

    expect(screen.getByAltText('SmolCode')).toBeInTheDocument();
    expect(screen.getByAltText('SmolCode')).toHaveClass('ag-hero-logo');
    expect(container.querySelector('.ag-logo-splash')?.textContent?.trim().length).toBeGreaterThan(0);
    expect(screen.getByText('SmolCode')).toBeInTheDocument();
    expect(screen.getByText('ArgonRepo')).toBeInTheDocument();
    expect(container.querySelector('.floating-composer-dock[data-centered="true"]')).toBeInTheDocument();

    expect(screen.getByText('smolcode/subagent-1')).toBeInTheDocument();
    expect(screen.getByText('Located call sites cleanly')).toBeInTheDocument();
    expect(screen.getByText(/Hybrid Role Routing/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Anthropic/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Adaptive \(Auto\)/i })).toBeInTheDocument();
  });

  it('resets QuestionCard to Question 1 with clean selections when a follow-up grill-me question set arrives in the same turn', () => {
    const onAnswer = vi.fn();
    const round1: TurnRecord = {
      id: 'turn-grill-1',
      threadId: 't1',
      role: 'assistant',
      content: '',
      createdAt: 10,
      questionPrompt: {
        id: 'qp-round-1',
        question: 'First round Q1',
        options: [{ label: 'Opt A1' }, { label: 'Opt A2' }],
        allowCustom: false,
        questions: [
          {
            id: 'q-1',
            question: 'First round Q1',
            options: [{ label: 'Opt A1' }, { label: 'Opt A2' }],
            allowCustom: false,
          },
          {
            id: 'q-2',
            question: 'First round Q2',
            options: [{ label: 'Opt B1' }, { label: 'Opt B2' }],
            allowCustom: false,
          },
        ],
      },
    };

    const { rerender } = render(
      <TurnItem
        turn={round1}
        turnIndex={0}
        isStreaming={true}
        onRestoreSnapshot={vi.fn()}
        onForkTurn={vi.fn()}
        onApprovePlan={vi.fn()}
        onAnswerQuestion={onAnswer}
      />,
    );

    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Opt A1'));
    expect(screen.getByText('Question 2 of 2')).toBeInTheDocument();
    expect(screen.getByText('First round Q2')).toBeInTheDocument();

    // New follow-up question set arrives on the SAME turn
    const round2: TurnRecord = {
      ...round1,
      questionPrompt: {
        id: 'qp-round-2',
        question: 'Second round Q1',
        options: [{ label: 'Opt C1' }, { label: 'Opt C2' }],
        allowCustom: false,
        questions: [
          {
            id: 'q-1',
            question: 'Second round Q1',
            options: [{ label: 'Opt C1' }, { label: 'Opt C2' }],
            allowCustom: false,
          },
          {
            id: 'q-2',
            question: 'Second round Q2',
            options: [{ label: 'Opt D1' }, { label: 'Opt D2' }],
            allowCustom: false,
          },
          {
            id: 'q-3',
            question: 'Second round Q3',
            options: [{ label: 'Opt E1' }, { label: 'Opt E2' }],
            allowCustom: false,
          },
        ],
      },
    };

    rerender(
      <TurnItem
        turn={round2}
        turnIndex={0}
        isStreaming={true}
        onRestoreSnapshot={vi.fn()}
        onForkTurn={vi.fn()}
        onApprovePlan={vi.fn()}
        onAnswerQuestion={onAnswer}
      />,
    );

    expect(screen.getByText('Question 1 of 3')).toBeInTheDocument();
    expect(screen.getByText('Second round Q1')).toBeInTheDocument();
    expect(screen.queryByText('Second round Q3')).not.toBeInTheDocument();
  });

  it('renders SwarmSummaryCard, SwarmMissionControl tabs (Overview, Board, Workers, Timeline), and 21 theme presets', () => {
    const swarm: SwarmSession = {
      id: 'sw-1',
      threadId: 't1',
      turnId: 'turn-sw',
      title: 'UI Polish Swarm',
      status: 'completed',
      plan: {
        goalTitle: 'Polish components & verify tests',
        goalLine: 'Audit CSS and add unit coverage.',
        threads: [
          {
            id: 't-ui',
            title: 'Component Polish',
            goal: 'Update styling tokens',
            workerNames: ['css-coder'],
          },
        ],
        tasks: { 'css-coder': 'Update tokens.css' },
      },
      workers: [
        {
          id: 'w-1',
          name: 'css-coder',
          role: 'coder',
          brief: 'Update tokens.css',
          workspaceMode: 'worktree',
          model: 'deepseek-reasoner',
          provider: 'deepseek',
          status: 'done',
          threadGroupId: 't-ui',
          worktreeBranch: 'smolcode/t1-css',
          modifiedFiles: ['src/styles/tokens.css'],
          mergeStatus: 'pending',
          tokensUsed: 1420,
          durationMs: 2400,
          stepsCompleted: 3,
          toolCalls: [
            {
              id: 'tc-1',
              toolName: 'patch_hashline',
              summary: 'tokens.css',
              argsPreview: '{}',
              status: 'ok',
              durationMs: 22,
            },
          ],
          summary: 'Updated 21 themes.',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      messages: [
        {
          id: 'm-1',
          timestamp: 1000,
          from: 'coordinator',
          to: '@css-coder',
          kind: 'brief',
          content: 'Update theme tokens.',
          workerId: 'w-1',
        },
        {
          id: 'm-2',
          timestamp: 2000,
          from: 'css-coder',
          to: '@coordinator',
          kind: 'result',
          content: 'Updated 21 themes cleanly.',
          workerId: 'w-1',
        },
      ],
      timeline: [
        {
          id: 'ev-1',
          timestamp: 1000,
          kind: 'init',
          actor: 'coordinator',
          summary: 'Initialized swarm',
        },
      ],
      createdAt: 1,
      updatedAt: 2,
    };

    const onOpen = vi.fn();
    const { container: cardContainer } = render(
      <SwarmSummaryCard swarm={swarm} onOpenMissionControl={onOpen} />,
    );
    expect(screen.getByText('Polish components & verify tests')).toBeInTheDocument();
    expect(screen.getByText('1 diff ready')).toBeInTheDocument();
    expect(cardContainer.querySelector('[data-swarm-bee-icon="true"]')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Mission Control/i }));
    expect(onOpen).toHaveBeenCalledWith('turn-sw');

    render(
      <SwarmMissionControl
        swarm={swarm}
        width={390}
        onClose={vi.fn()}
        onRefreshTurns={vi.fn(async () => {})}
        onToast={vi.fn()}
      />,
    );

    const missionControl = screen.getByLabelText('Swarm Mission Control');
    expect(within(missionControl).getByText('Component Polish')).toBeInTheDocument();
    expect(within(missionControl).getByLabelText('Swarm Bee & Nodes Topology')).toBeInTheDocument();
    expect(missionControl.querySelector('[data-swarm-bee-icon="true"]')).toBeInTheDocument();

    // Clicking a worker node in the radial hive graph opens the inline node inspector
    fireEvent.click(within(missionControl).getByRole('button', { name: /Inspect worker @css-coder/i }));
    expect(within(missionControl).getByRole('button', { name: /Merge \(1\)/i })).toBeInTheDocument();

    fireEvent.click(within(missionControl).getByRole('tab', { name: /Board/i }));
    expect(within(missionControl).getByText('Updated 21 themes cleanly.')).toBeInTheDocument();

    fireEvent.click(within(missionControl).getByRole('tab', { name: /Workers/i }));
    expect(within(missionControl).getByText('smolcode/t1-css')).toBeInTheDocument();
    expect(within(missionControl).getByRole('button', { name: /View Diff/i })).toBeInTheDocument();

    fireEvent.click(within(missionControl).getByRole('tab', { name: /Timeline/i }));
    expect(within(missionControl).getByText('Initialized swarm')).toBeInTheDocument();

    // Embedded RightWorkbenchPanel Swarm view omits duplicate .swarm-pane-header
    const { container: panelContainer } = render(
      <RightWorkbenchPanel
        width={360}
        activeTab="swarm"
        project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }}
        thread={SAMPLE_THREAD}
        turns={[]}
        settings={DEFAULT_APP_SETTINGS}
        resolvedTheme="dark"
        activeSwarm={swarm}
        swarmActiveCount={0}
        gitSummary={null}
        inspectTarget={null}
        terminalOpen={false}
        onChangeTab={vi.fn()}
        onClose={vi.fn()}
        onInspectFile={vi.fn()}
        onAttachChip={vi.fn()}
        onGitSummaryChange={vi.fn()}
        onOpenInEditor={vi.fn()}
        onToggleTerminal={vi.fn()}
        onToggleTheme={vi.fn()}
        onOpenFullSettings={vi.fn()}
        onRefreshTurns={vi.fn(async () => {})}
        onToast={vi.fn()}
      />,
    );
    expect(panelContainer.querySelector('.swarm-pane-header')).toBeNull();
    expect(panelContainer.querySelector('[data-swarm-bee-icon="true"]')).toBeInTheDocument();

    expect(THEME_PRESETS.length).toBe(22);
    expect(THEME_PRESETS.find((p) => p.id === 'blackHole')).toMatchObject({
      label: 'blackHole',
      base: 'dark',
      sidebarBg: '#0a0a0a',
      canvasBg: '#000000',
      elevatedBg: '#000000',
      symbolColor: '#ffffff',
    });
    const onSave = vi.fn(async () => {});
    render(
      <SettingsView
        tab="appearance"
        onChangeTab={vi.fn()}
        settings={DEFAULT_APP_SETTINGS}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 0, freeMb: 0, loadedModels: [] }}
        projects={[]}
        activeProject={null}
        onBack={vi.fn()}
        onSaveSettings={onSave}
        onRefreshModels={vi.fn(async () => {})}
      />,
    );

    expect(screen.getByText('blackHole')).toBeInTheDocument();
    expect(screen.getByText('Tokyo Night')).toBeInTheDocument();
    expect(screen.getByText('Claude Warm')).toBeInTheDocument();
    expect(screen.getByText('Antigravity Void')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Tokyo Night'));
    expect(onSave).toHaveBeenCalledWith({
      themePreset: 'tokyo-night',
      theme: 'dark',
    });
  });

  it('clears the Composer chat field immediately on first message send and cancels pending draft debounce', async () => {
    vi.useFakeTimers();
    try {
      const callOrder: string[] = [];
      const onUpdateThread = vi.fn((patch: Partial<ThreadRecord>) => {
        callOrder.push(`update:${patch.draftText ?? ''}`);
      });
      const onSendPrompt = vi.fn(() => {
        callOrder.push('send');
      });

      const { rerender } = render(
        <Composer
          centered
          thread={{ ...SAMPLE_THREAD, draftText: '' }}
          models={SAMPLE_MODELS}
          skills={[]}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          latestTelemetry={null}
          showAdvancedDualModel={false}
          pinFastToCpu={false}
          activeContextTokens={0}
          contextBudget={16384}
          onUpdateThread={onUpdateThread}
          onSendPrompt={onSendPrompt}
          onSteerThread={vi.fn()}
          onEnqueuePrompt={vi.fn()}
          onRemoveQueuedPrompt={vi.fn()}
          onStopThread={vi.fn()}
          onSlashAction={vi.fn()}
          onAttachFiles={vi.fn()}
          onOpenSkills={vi.fn()}
        />,
      );

      const textarea = screen.getByLabelText('Prompt composer') as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: 'First prompt in thread' } });
      expect(textarea.value).toBe('First prompt in thread');

      // Press Enter before the 280ms debounce completes
      fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });
      expect(textarea.value).toBe('');
      expect(onUpdateThread).toHaveBeenCalledWith({ draftText: '', draftChips: [] });
      expect(onSendPrompt).toHaveBeenCalledWith('First prompt in thread', []);
      expect(callOrder).toEqual(['update:', 'send']);

      // Simulate remount transition when isEmptyActiveThread flips false after draft cleared
      rerender(
        <Composer
          centered={false}
          thread={{ ...SAMPLE_THREAD, draftText: '' }}
          models={SAMPLE_MODELS}
          skills={[]}
          vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
          latestTelemetry={null}
          showAdvancedDualModel={false}
          pinFastToCpu={false}
          activeContextTokens={0}
          contextBudget={16384}
          onUpdateThread={onUpdateThread}
          onSendPrompt={onSendPrompt}
          onSteerThread={vi.fn()}
          onEnqueuePrompt={vi.fn()}
          onRemoveQueuedPrompt={vi.fn()}
          onStopThread={vi.fn()}
          onSlashAction={vi.fn()}
          onAttachFiles={vi.fn()}
          onOpenSkills={vi.fn()}
        />,
      );

      act(() => {
        vi.advanceTimersByTime(400);
      });

    expect((screen.getByLabelText('Prompt composer') as HTMLTextAreaElement).value).toBe('');
    expect(onUpdateThread).not.toHaveBeenCalledWith({ draftText: 'First prompt in thread' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('organizes Thinking switch and Permissions inside Run Controls popover and respects model capability', () => {
    const onUpdate = vi.fn();
    const { rerender } = render(
      <ComposerBar
        thread={SAMPLE_THREAD}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        latestTelemetry={null}
        showAdvancedDualModel={false}
        pinFastToCpu={false}
        activeContextTokens={1200}
        contextBudget={12288}
        isBusy={false}
        canSend={true}
        followUpMode="queue"
        recording={false}
        transcribing={false}
        onToggleFollowUpMode={vi.fn()}
        onToggleRecording={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
        onCompactThread={vi.fn()}
        onUpdateThread={onUpdate}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );

    // Open unified Run Controls popover
    fireEvent.click(screen.getByTitle(/Reasoning Effort: Medium/i));

    // qwen3.5:9b (<=9.5B) defaults Thinking OFF when thinkingEnabled is unset
    const thinkSwitch = screen.getByRole('switch', { name: 'Toggle Thinking mode' });
    expect(thinkSwitch).toHaveAttribute('aria-checked', 'false');
    expect(thinkSwitch).not.toBeDisabled();

    fireEvent.click(thinkSwitch);
    expect(onUpdate).toHaveBeenCalledWith({ thinkingEnabled: true });

    // Permissions segmented control inside Run Controls
    fireEvent.click(screen.getByRole('radio', { name: 'Read-only' }));
    expect(onUpdate).toHaveBeenCalledWith({ approvalPolicy: 'read-only' });

    // Explicit thinkingEnabled: true turns the switch ON and shows Brain indicator on trigger
    rerender(
      <ComposerBar
        thread={{ ...SAMPLE_THREAD, thinkingEnabled: true, approvalPolicy: 'read-only' }}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        latestTelemetry={null}
        showAdvancedDualModel={false}
        pinFastToCpu={false}
        activeContextTokens={1200}
        contextBudget={12288}
        isBusy={false}
        canSend={true}
        followUpMode="queue"
        recording={false}
        transcribing={false}
        onToggleFollowUpMode={vi.fn()}
        onToggleRecording={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
        onCompactThread={vi.fn()}
        onUpdateThread={onUpdate}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Thinking enabled')).toBeInTheDocument();
    expect(screen.getByLabelText('Permissions: Read-only')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Toggle Thinking mode' })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Non-thinking model (llama3.3:70b capabilities.thinking=false) disables the switch
    rerender(
      <ComposerBar
        thread={{ ...SAMPLE_THREAD, mainModel: 'llama3.3:70b', thinkingEnabled: true }}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        latestTelemetry={null}
        showAdvancedDualModel={false}
        pinFastToCpu={false}
        activeContextTokens={1200}
        contextBudget={12288}
        isBusy={false}
        canSend={true}
        followUpMode="queue"
        recording={false}
        transcribing={false}
        onToggleFollowUpMode={vi.fn()}
        onToggleRecording={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
        onCompactThread={vi.fn()}
        onUpdateThread={onUpdate}
        onSend={vi.fn()}
        onStop={vi.fn()}
      />,
    );
    const disabledSwitch = screen.getByRole('switch', { name: 'Toggle Thinking mode' });
    expect(disabledSwitch).toBeDisabled();
    expect(disabledSwitch).toHaveAttribute('aria-checked', 'false');
  });

  it('supports creating, applying, deriving CSS tokens, and deleting custom themes', async () => {
    const onSaveSettings = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsView
        tab="appearance"
        onChangeTab={vi.fn()}
        settings={DEFAULT_APP_SETTINGS}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        projects={[]}
        activeProject={null}
        onBack={vi.fn()}
        onSaveSettings={onSaveSettings}
        onRefreshModels={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Create theme/i }));
    const nameInput = screen.getByLabelText('Custom theme name');
    fireEvent.change(nameInput, { target: { value: 'Cyber Mint' } });
    fireEvent.change(screen.getByLabelText('Canvas hex'), { target: { value: '#0a1210' } });
    fireEvent.change(screen.getByLabelText('Accent hex'), { target: { value: '#10b981' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Create & Apply/i }));
    });

    const saveCall = onSaveSettings.mock.calls.at(-1)?.[0];
    expect(saveCall.customThemes).toHaveLength(1);
    expect(saveCall.customThemes[0].name).toBe('Cyber Mint');
    expect(saveCall.customThemes[0].colors.canvasBg).toBe('#0a1210');
    expect(saveCall.customThemes[0].colors.accentBrand).toBe('#10b981');
    expect(saveCall.activeCustomThemeId).toBe(saveCall.customThemes[0].id);

    const derived = deriveCustomThemeVariables(saveCall.customThemes[0]);
    expect(derived['--bg-canvas']).toBe('#0a1210');
    expect(derived['--accent-brand']).toBe('#10b981');

    const mat = resolveWindowMaterial('dark', 'obsidian', 'off', true, saveCall.customThemes[0]);
    expect(mat.backgroundColor).toBe('#0a1210');

    // Delete the newly created custom theme
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete theme Cyber Mint' }));
    });
    const deleteCall = onSaveSettings.mock.calls.at(-1)?.[0];
    expect(deleteCall.customThemes).toHaveLength(0);
    expect(deleteCall.activeCustomThemeId).toBeNull();
  });

  it('applies Text Scale slider setting in SettingsView and syncs external prop updates', async () => {
    const onSaveSettings = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <SettingsView
        tab="appearance"
        onChangeTab={vi.fn()}
        settings={DEFAULT_APP_SETTINGS}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        projects={[]}
        activeProject={null}
        onBack={vi.fn()}
        onSaveSettings={onSaveSettings}
        onRefreshModels={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Text Scale' }) as HTMLInputElement;
    expect(slider.value).toBe('115');
    expect(slider).toHaveAttribute('aria-valuetext', '115%');
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(slider, { target: { value: '120' } });
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ fontSize: 1.2 });
    expect(slider.value).toBe('120');
    expect(slider).toHaveAttribute('aria-valuetext', '120%');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    });
    expect(onSaveSettings).toHaveBeenCalledWith({ fontSize: 1 });
    expect(slider.value).toBe('100');
    expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument();

    rerender(
      <SettingsView
        tab="appearance"
        onChangeTab={vi.fn()}
        settings={{ ...DEFAULT_APP_SETTINGS, fontSize: 0.9 }}
        models={SAMPLE_MODELS}
        vram={{ totalMb: 8192, freeMb: 4096, loadedModels: [] }}
        projects={[]}
        activeProject={null}
        onBack={vi.fn()}
        onSaveSettings={onSaveSettings}
        onRefreshModels={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect((screen.getByRole('slider', { name: 'Text Scale' }) as HTMLInputElement).value).toBe('90');
    expect(screen.getByRole('slider', { name: 'Text Scale' })).toHaveAttribute('aria-valuetext', '90%');
  });

  it('renders calm Antigravity-style working & tool indications without blinking orbs', () => {
    expect(formatElapsedDuration(420, true)).toBe('420ms');
    expect(formatElapsedDuration(12400)).toBe('12.4s');
    expect(formatElapsedDuration(271000)).toBe('4m 31s');

    const { container } = render(
      <div>
        <TurnItem
          isStreaming={true}
          turn={{
            id: 'turn-ag-1',
            threadId: 't1',
            role: 'assistant',
            content: '',
            createdAt: Date.now() - 271000,
            toolCalls: [
              {
                id: 'tc-run-1',
                toolName: 'run_command',
                summary: 'check all font-size occurrences in src and electron',
                argsPreview: '{"command":"git grep font-size"}',
                status: 'running',
                durationMs: 271000,
              },
            ],
          }}
        />
      </div>,
    );

    expect(container.querySelector('.ag-working-header')).toBeInTheDocument();
    expect(container.querySelector('.ag-working-label.shimmer-text')).toBeInTheDocument();
    expect(container.querySelector('.ag-working-timer')).toBeInTheDocument();
    expect(container.querySelector('.ag-working-chevron')).toBeInTheDocument();
    expect(container.querySelector('.status-orb')).not.toBeInTheDocument();
    expect(container.querySelector('.codex-spinner')).not.toBeInTheDocument();

    const stepRow = container.querySelector('.ag-step-row') as HTMLElement;
    expect(stepRow).toBeInTheDocument();
    expect(stepRow.querySelector('.ag-step-chevron.chevron-rotator')).toBeInTheDocument();
    expect(stepRow.querySelector('.ag-step-duration')?.textContent).toBe('4m 31s');
  });

  it('matches Composer working bar to active AI edit state and filters OpenRouter free/nemotron models', () => {
    const busyTurn: TurnRecord = {
      id: 'turn-live-edit',
      threadId: 't1',
      role: 'assistant',
      content: 'Let me inspect first.',
      createdAt: Date.now() - 8400,
      liveActivity: 'Editing App.tsx...',
      toolCalls: [
        {
          id: 'tc-read-done',
          toolName: 'read_range',
          summary: 'src/App.tsx L1-20',
          argsPreview: '{}',
          status: 'ok',
          filePath: 'src/App.tsx',
        },
        {
          id: 'tc-patch-run',
          toolName: 'patch_hashline',
          summary: 'src/App.tsx',
          argsPreview: '{}',
          status: 'running',
          filePath: 'src/App.tsx',
        },
      ],
    };

    const openRouterModels: OllamaModelInfo[] = [
      {
        name: 'nvidia/nemotron-3-super-120b-a12b:free',
        displayName: 'nvidia/nemotron-3-super-120b-a12b:free',
        provider: 'openrouter',
        sizeBytes: 0,
        parameterSize: 'Free',
        quantizationLevel: 'API',
        isFree: true,
        capabilities: { tools: true, thinking: true, vision: false },
        contextLength: 128000,
      },
      {
        name: 'qwen/qwen3-coder:free',
        displayName: 'qwen/qwen3-coder:free',
        provider: 'openrouter',
        sizeBytes: 0,
        parameterSize: 'Free',
        quantizationLevel: 'API',
        isFree: true,
        capabilities: { tools: true, thinking: false, vision: false },
        contextLength: 128000,
      },
      {
        name: 'anthropic/claude-sonnet-4',
        displayName: 'anthropic/claude-sonnet-4',
        provider: 'openrouter',
        sizeBytes: 0,
        parameterSize: 'Cloud',
        quantizationLevel: 'API',
        isFree: false,
        capabilities: { tools: true, thinking: true, vision: true },
        contextLength: 200000,
      },
    ];

    const { container } = render(
      <Composer
        thread={{
          ...SAMPLE_THREAD,
          status: 'thinking',
          mainModel: 'nvidia/nemotron-3-super-120b-a12b:free',
        }}
        activeTurn={busyTurn}
        models={openRouterModels}
        skills={[]}
        vram={{ totalMb: 0, freeMb: 0, loadedModels: [] }}
        latestTelemetry={null}
        inferenceProvider="openrouter"
        providerAccountTier="free"
        showAdvancedDualModel={false}
        pinFastToCpu={false}
        activeContextTokens={0}
        contextBudget={128000}
        onUpdateThread={vi.fn()}
        onSendPrompt={vi.fn()}
        onSteerThread={vi.fn()}
        onEnqueuePrompt={vi.fn()}
        onRemoveQueuedPrompt={vi.fn()}
        onStopThread={vi.fn()}
        onSlashAction={vi.fn()}
        onAttachFiles={vi.fn()}
        onOpenSkills={vi.fn()}
      />,
    );

    const composerWorking = container.querySelector('.ag-composer-working');
    expect(composerWorking).toBeInTheDocument();
    expect(composerWorking?.textContent).toContain('Editing App.tsx...');
    expect(container.querySelector('.status-orb')).not.toBeInTheDocument();

    // Open model selector on free OpenRouter tier -> hides paid model by default, shows nemotron free
    fireEvent.click(screen.getByTitle(/Model:/i));
    const menu = screen.getByRole('menu', { name: 'Select Model' });
    expect(within(menu).getByText('nemotron-3-super-120b-a12b:free')).toBeInTheDocument();
    expect(within(menu).getByText('qwen3-coder:free')).toBeInTheDocument();
    expect(within(menu).queryByText('claude-sonnet-4')).not.toBeInTheDocument();

    // Toggling Free API shows all models including paid ones
    fireEvent.click(within(menu).getByRole('button', { name: 'Free API' }));
    expect(within(menu).getByText('claude-sonnet-4')).toBeInTheDocument();
  });

  it('refines Titlebar breadcrumb, minimal right panel toggle, and avoids duplicate New thread when Sidebar is open', () => {
    const project = {
      id: 'p1',
      name: 'testsmolcode',
      rootPath: 'C:\\coding Q4 2026\\SmolCode',
      collapsed: false,
      createdAt: 1,
    };

    const { rerender, container } = render(
      <Titlebar
        project={project}
        thread={null}
        centerView="thread"
        sidebarOpen={true}
        rightPanelOpen={true}
        miniWindow={false}
        onToggleSidebar={vi.fn()}
        onToggleRightPanel={vi.fn()}
        onToggleMiniWindow={vi.fn()}
        onNewThread={vi.fn()}
        onRenameThread={vi.fn()}
      />,
    );

    const toggleSidebar = screen.getByRole('button', { name: 'Toggle sidebar (Ctrl+B)' });
    expect(toggleSidebar).toHaveAttribute('aria-pressed', 'true');
    expect(toggleSidebar).not.toHaveAttribute('data-active');
    expect(screen.queryByRole('button', { name: 'New thread (Ctrl+N)' })).not.toBeInTheDocument();
    expect(container.querySelector('.ag-titlebar-workspace')).toHaveTextContent('testsmolcode');
    expect(container.querySelector('.ag-titlebar-title')).toHaveTextContent('New thread');
    expect(container.querySelector('.ag-panel-toggle-btn')).toHaveAttribute('data-active', 'true');
    expect(container.querySelector('.ag-split-pill')).not.toBeInTheDocument();

    rerender(
      <Titlebar
        project={project}
        thread={SAMPLE_THREAD}
        centerView="thread"
        sidebarOpen={false}
        rightPanelOpen={false}
        miniWindow={false}
        onToggleSidebar={vi.fn()}
        onToggleRightPanel={vi.fn()}
        onToggleMiniWindow={vi.fn()}
        onNewThread={vi.fn()}
        onRenameThread={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'New thread (Ctrl+N)' })).toBeInTheDocument();
    expect(container.querySelector('.ag-titlebar-title')).toHaveTextContent(SAMPLE_THREAD.title);
  });

  it('opens SmolCode in a lazy New thread draft and only creates the thread on first message send', async () => {
    const existingProject = {
      id: 'p1',
      name: 'SmolCode',
      rootPath: 'C:\\coding Q4 2026\\SmolCode',
      collapsed: false,
      createdAt: 1,
    };
    const existingTurn: TurnRecord = {
      id: 'turn-existing',
      threadId: 't1',
      role: 'user',
      content: 'Existing turn prompt',
      createdAt: 10,
    };
    const createThreadMock = vi.fn(async (input: { projectId: string }) => ({
      ...SAMPLE_THREAD,
      id: 'created-t2',
      projectId: input.projectId,
      title: 'New thread',
    }));
    const sendPromptMock = vi.fn(async () => {});
    const prevSmolcode = window.smolcode;

    window.smolcode = {
      getSettings: vi.fn(async () => DEFAULT_APP_SETTINGS),
      updateSettings: vi.fn(async (patch) => ({ ...DEFAULT_APP_SETTINGS, ...patch })),
      listProjects: vi.fn(async () => [existingProject]),
      pickProjectFolder: vi.fn(async () => null),
      removeProject: vi.fn(async () => {}),
      setProjectCollapsed: vi.fn(async () => {}),
      listThreads: vi.fn(async () => [SAMPLE_THREAD]),
      createThread: createThreadMock,
      updateThread: vi.fn(async (id, patch) => ({ ...SAMPLE_THREAD, id, ...patch })),
      deleteThread: vi.fn(async () => {}),
      listTurns: vi.fn(async (tid) => (tid === 't1' ? [existingTurn] : [])),
      forkThreadFromTurn: vi.fn(),
      restoreSnapshot: vi.fn(),
      compactThread: vi.fn(),
      sendPrompt: sendPromptMock,
      steerThread: vi.fn(),
      enqueuePrompt: vi.fn(),
      removeQueuedPrompt: vi.fn(),
      stopThread: vi.fn(),
      resolveApproval: vi.fn(),
      approvePlanAndBuild: vi.fn(),
      answerQuestionPrompt: vi.fn(),
      listOllamaModels: vi.fn(async () => SAMPLE_MODELS),
      fetchProviderModels: vi.fn(async () => ({ models: SAMPLE_MODELS, accountTier: null })),
      getProviderStatuses: vi.fn(async () => []),
      setProviderApiKey: vi.fn(),
      clearProviderApiKey: vi.fn(),
      getVramStatus: vi.fn(async () => ({ totalMb: 8192, freeMb: 4096, loadedModels: [] })),
      searchSymbolsAndFiles: vi.fn(async () => []),
      pickAttachmentFiles: vi.fn(async () => []),
      readWorkspaceFilePreview: vi.fn(),
      saveGeneratedImageToWorkspace: vi.fn(),
      copyGeneratedImageToClipboard: vi.fn(),
      openExternalUrl: vi.fn(),
      listSkills: vi.fn(async () => []),
      createSkill: vi.fn(),
      updateSkill: vi.fn(),
      deleteSkill: vi.fn(),
      listAutomations: vi.fn(async () => []),
      saveAutomation: vi.fn(),
      deleteAutomation: vi.fn(),
      runAutomationNow: vi.fn(),
      listMcpServers: vi.fn(async () => []),
      saveMcpServer: vi.fn(),
      deleteMcpServer: vi.fn(),
      testMcpServer: vi.fn(),
      scaffoldMcpServer: vi.fn(),
      restoreDefaultMcpServers: vi.fn(),
      openInEditor: vi.fn(),
      toggleMiniWindow: vi.fn(),
      createTerminalSession: vi.fn(),
      writeTerminalInput: vi.fn(),
      resizeTerminalSession: vi.fn(),
      closeTerminalSession: vi.fn(),
      onAgentEvent: vi.fn(() => () => {}),
      onTerminalData: vi.fn(() => () => {}),
      onTerminalExit: vi.fn(() => () => {}),
    } as unknown as typeof window.smolcode;

    try {
      let renderResult!: ReturnType<typeof render>;
      await act(async () => {
        renderResult = render(<App />);
      });
      const { container } = renderResult;

      // Opens on draft New thread with empty hero even when older threads exist
      expect(createThreadMock).not.toHaveBeenCalled();
      expect(container.querySelector('.ag-empty-stage-enter')).toBeInTheDocument();
      expect(container.querySelector('.ag-titlebar-title')).toHaveTextContent('New thread');

      // Existing thread appears in sidebar without being active
      const existingRowBtn = screen.getByText('Fix auth token expiry').closest('.codex-thread-row');
      expect(existingRowBtn).toHaveAttribute('data-active', 'false');

      // Select existing thread -> transitions into ThreadView
      await act(async () => {
        fireEvent.click(screen.getByText('Fix auth token expiry'));
      });
      expect(container.querySelector('.ag-thread-stage-enter')).toBeInTheDocument();

      // Press Sidebar New thread multiple times -> returns to draft New thread with 0 DB creates
      const sidebar = screen.getByLabelText('Workspace and thread navigation');
      const newThreadBtn = within(sidebar).getByRole('button', { name: /New thread Ctrl\+N/i });
      await act(async () => {
        fireEvent.click(newThreadBtn);
        fireEvent.click(newThreadBtn);
      });
      expect(createThreadMock).not.toHaveBeenCalled();
      expect(container.querySelector('.ag-empty-stage-enter')).toBeInTheDocument();

      // Typing & submitting creates the thread once and dispatches sendPrompt to that thread
      const promptBox = screen.getByLabelText('Prompt composer');
      await act(async () => {
        fireEvent.change(promptBox, { target: { value: 'Build auth middleware' } });
        fireEvent.keyDown(promptBox, { key: 'Enter', shiftKey: false });
      });

      expect(createThreadMock).toHaveBeenCalledTimes(1);
      expect(sendPromptMock).toHaveBeenCalledWith({
        threadId: 'created-t2',
        content: 'Build auth middleware',
        chips: [],
      });
    } finally {
      window.smolcode = prevSmolcode;
    }
  });

  it('renders subtle answered QuestionCard, ApprovalCard, and redesigned UndoConfirmModal without status-orb', async () => {
    const onDecision = vi.fn();
    const { container } = render(
      <div>
        <QuestionCard
          prompt={{
            id: 'q-answered',
            question: 'Choose database?',
            options: [{ label: 'SQLite' }],
            allowCustom: false,
            answer: ['SQLite'],
          }}
          onSubmitAnswer={vi.fn()}
        />
        <ApprovalCard
          request={{
            id: 'req-1',
            threadId: 't1',
            kind: 'command',
            title: 'Run shell command',
            reason: 'Verify build',
            commandOrPath: 'npm test',
            cwd: 'C:\\repo',
          }}
          onDecision={onDecision}
        />
        <UndoConfirmModal
          threadId="t1"
          targetTurnId="u-1"
          onConfirm={vi.fn()}
          onClose={vi.fn()}
        />
      </div>,
    );

    expect(container.querySelector('.ag-question-card[data-answered="true"]')).toBeInTheDocument();
    expect(container.querySelector('.ag-approval-card')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    expect(onDecision).toHaveBeenCalledWith('req-1', 'allow-once');

    const modal = screen.getByRole('dialog', { name: 'Undo to this point?' });
    expect(modal).toHaveClass('ag-undo-modal');
    expect(modal.querySelector('.status-orb')).not.toBeInTheDocument();
  });

  it('syncs --composer-dock-height across centered-to-dock transition and keeps ThreadView bottom clearance spacer', async () => {
    const project = {
      id: 'p1',
      name: 'SmolCode',
      rootPath: 'C:\\coding Q4 2026\\SmolCode',
      collapsed: false,
      createdAt: 1,
    };
    const { container } = render(
      <ThreadView
        project={project}
        thread={SAMPLE_THREAD}
        turns={[
          {
            id: 'turn-1',
            threadId: 't1',
            role: 'assistant',
            content: 'Finished step.',
            thinking: 'Reasoning step',
            createdAt: 10,
          },
        ]}
        approvals={[]}
        onQuickPrompt={vi.fn()}
        onOpenProject={vi.fn()}
        onResolveApproval={vi.fn()}
        onRestoreSnapshot={vi.fn()}
        onForkTurn={vi.fn()}
        onApprovePlan={vi.fn()}
        onAnswerQuestion={vi.fn()}
        onEditUserPrompt={vi.fn()}
      />,
    );

    const spacer = container.querySelector('.thread-dock-spacer') as HTMLElement | null;
    expect(spacer).toBeInTheDocument();
    expect(spacer?.style.height).toContain('--composer-dock-height');
    const scroller = spacer?.closest('[style*="overflow-y"]') as HTMLElement | null;
    expect(scroller?.style.overflowAnchor).toBe('none');
  });

  it('supports RightWorkbenchPanel multi-tab switching, closing animation flags, Open folder, and BrowserTab', async () => {
    const onSelectWorkspaceTab = vi.fn();
    const onCloseWorkspaceTab = vi.fn();
    const onOpenInEditor = vi.fn();
    const onAttachChip = vi.fn();

    const { rerender, container } = render(
      <RightWorkbenchPanel
        width={380}
        activeTab="home"
        tabs={[
          { id: 'terminal:main', kind: 'terminal', title: 'Terminal' },
          { id: 'browser:1', kind: 'browser', title: 'Browser', url: 'http://localhost:3000' },
          { id: 'file:src/App.tsx', kind: 'file', title: 'App.tsx', filePath: 'src/App.tsx', dirty: true },
        ]}
        activeWorkspaceTabId="browser:1"
        closing={false}
        closed={false}
        project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }}
        thread={SAMPLE_THREAD}
        turns={[]}
        settings={DEFAULT_APP_SETTINGS}
        resolvedTheme="dark"
        activeSwarm={null}
        swarmActiveCount={0}
        gitSummary={null}
        inspectTarget={null}
        terminalOpen={true}
        onChangeTab={vi.fn()}
        onSelectWorkspaceTab={onSelectWorkspaceTab}
        onCloseWorkspaceTab={onCloseWorkspaceTab}
        onOpenWorkspaceTab={vi.fn()}
        onClose={vi.fn()}
        onInspectFile={vi.fn()}
        onAttachChip={onAttachChip}
        onGitSummaryChange={vi.fn()}
        onOpenInEditor={onOpenInEditor}
        onToggleTerminal={vi.fn()}
        onToggleTheme={vi.fn()}
        onOpenFullSettings={vi.fn()}
        onRefreshTurns={vi.fn(async () => {})}
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByRole('tab', { name: 'Panel home' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'App.tsx' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Terminal' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Browser' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('tab', { name: 'Panel home' }));
    expect(onSelectWorkspaceTab).toHaveBeenCalledWith('home');

    fireEvent.click(screen.getByRole('tab', { name: 'App.tsx' }));
    expect(onSelectWorkspaceTab).toHaveBeenCalledWith('file:src/App.tsx');

    fireEvent.click(screen.getByRole('button', { name: 'Close Terminal' }));
    expect(onCloseWorkspaceTab).toHaveBeenCalledWith('terminal:main');

    fireEvent.click(screen.getByRole('button', { name: 'Open folder' }));
    expect(onOpenInEditor).toHaveBeenCalledWith('C:\\coding Q4 2026\\SmolCode', 'explorer', false);

    // Attach current browser page chip
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Attach browser page to prompt' }));
    });
    expect(onAttachChip).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'comment',
        label: 'http://localhost:3000',
      }),
    );

    // Home remains accessible when there is a single tab even if persisted activeTab !== 'home'
    const onChangeSingle = vi.fn();
    const onSelectSingle = vi.fn();
    rerender(
      <RightWorkbenchPanel
        width={380}
        activeTab="files"
        tabs={[{ id: 'browser:1', kind: 'browser', title: 'Browser', url: 'http://localhost:3000' }]}
        activeWorkspaceTabId="home"
        closing={false}
        closed={false}
        project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }}
        thread={SAMPLE_THREAD}
        turns={[]}
        settings={DEFAULT_APP_SETTINGS}
        resolvedTheme="dark"
        activeSwarm={null}
        swarmActiveCount={0}
        gitSummary={null}
        inspectTarget={null}
        terminalOpen={false}
        onChangeTab={onChangeSingle}
        onSelectWorkspaceTab={onSelectSingle}
        onCloseWorkspaceTab={vi.fn()}
        onOpenWorkspaceTab={vi.fn()}
        onClose={vi.fn()}
        onInspectFile={vi.fn()}
        onAttachChip={onAttachChip}
        onGitSummaryChange={vi.fn()}
        onOpenInEditor={onOpenInEditor}
        onToggleTerminal={vi.fn()}
        onToggleTheme={vi.fn()}
        onOpenFullSettings={vi.fn()}
        onRefreshTurns={vi.fn(async () => {})}
        onToast={vi.fn()}
      />,
    );
    expect(screen.getByRole('tab', { name: 'Panel home' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Browser' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search files or symbols')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Panel home' }));
    expect(onSelectSingle).toHaveBeenCalledWith('home');
    expect(onChangeSingle).toHaveBeenCalledWith('home');

    // Closing & closed panel data attributes
    rerender(
      <RightWorkbenchPanel
        width={380}
        activeTab="home"
        tabs={[]}
        activeWorkspaceTabId="home"
        closing={true}
        closed={false}
        project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }}
        thread={SAMPLE_THREAD}
        turns={[]}
        settings={DEFAULT_APP_SETTINGS}
        resolvedTheme="dark"
        activeSwarm={null}
        swarmActiveCount={0}
        gitSummary={null}
        inspectTarget={null}
        terminalOpen={false}
        onChangeTab={vi.fn()}
        onClose={vi.fn()}
        onInspectFile={vi.fn()}
        onAttachChip={onAttachChip}
        onGitSummaryChange={vi.fn()}
        onOpenInEditor={onOpenInEditor}
        onToggleTerminal={vi.fn()}
        onToggleTheme={vi.fn()}
        onOpenFullSettings={vi.fn()}
        onRefreshTurns={vi.fn(async () => {})}
        onToast={vi.fn()}
      />,
    );
    expect(container.querySelector('.right-workbench-panel')).toHaveAttribute('data-closing', 'true');

    // FilesInspectorTab omits Hide build/ignored folders toggle and delegates file clicks to tabs
    const onOpenFileTab = vi.fn();
    render(
      <FilesInspectorTab
        project={{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }}
        theme="dark"
        preferredEditor="auto"
        inspectTarget={null}
        onOpenFileTab={onOpenFileTab}
        onAttachChip={vi.fn()}
        onOpenInEditor={vi.fn()}
        onToast={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Toggle ignored folders' })).not.toBeInTheDocument();

    // BrowserTab omnibar navigation
    render(
      <BrowserTab
        onAttachChip={onAttachChip}
        onToast={vi.fn()}
      />,
    );
    const urlInput = screen.getByRole('textbox', { name: 'Browser URL' });
    fireEvent.change(urlInput, { target: { value: 'localhost:5173' } });
    fireEvent.submit(urlInput.closest('form')!);
    expect((screen.getByRole('textbox', { name: 'Browser URL' }) as HTMLInputElement).value).toBe('http://localhost:5173');

    // Global portaled Tooltip renders into document.body with fixed viewport clamping
    vi.useFakeTimers();
    try {
      render(
        <Tooltip label="Clamped global tooltip near right viewport edge" placement="top">
          <button type="button">Hover me</button>
        </Tooltip>,
      );
      const hoverBtn = screen.getByRole('button', { name: 'Hover me' });
      const anchor = hoverBtn.parentElement!;
      anchor.getBoundingClientRect = () =>
        ({
          left: 1000,
          right: 1020,
          top: 4,
          bottom: 24,
          width: 20,
          height: 20,
          x: 1000,
          y: 4,
          toJSON: () => ({}),
        }) as DOMRect;
      fireEvent.mouseEnter(anchor);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      const portalTooltip = document.body.querySelector('.codex-tooltip') as HTMLElement | null;
      expect(portalTooltip).not.toBeNull();
      expect(portalTooltip?.parentElement).toBe(document.body);
      expect(portalTooltip).toHaveTextContent('Clamped global tooltip near right viewport edge');
      // Near top edge (top: 4) with placement="top" should flip to bottom and clamp left inside 1024px viewport
      expect(portalTooltip?.getAttribute('data-placement')).toBe('bottom');
      const resolvedLeft = parseInt(portalTooltip?.style.left || '0', 10);
      expect(resolvedLeft).toBeGreaterThanOrEqual(8);
      expect(resolvedLeft).toBeLessThanOrEqual(1024 - 120 - 8);
    } finally {
      vi.useRealTimers();
    }

    // Sidebar workspace 3-dots menu dismisses on click outside and Escape, and closing flags apply cleanly
    const { rerender: rerenderSidebar, container: sidebarContainer } = render(
      <Sidebar
        width={260}
        closing={false}
        closed={false}
        centerView="thread"
        projects={[{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }]}
        threads={[SAMPLE_THREAD]}
        activeThreadId={SAMPLE_THREAD.id}
        skillsCount={0}
        automationsCount={0}
        onNewThread={vi.fn()}
        onAddProject={vi.fn()}
        onRemoveProject={vi.fn()}
        onOpenProjectEnv={vi.fn()}
        onToggleProject={vi.fn()}
        onSelectThread={vi.fn()}
        onRenameThread={vi.fn()}
        onTogglePin={vi.fn()}
        onArchiveThread={vi.fn()}
        onDeleteThread={vi.fn()}
        onNavigateView={vi.fn()}
        onOpenShortcuts={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Workspace options for SmolCode' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    rerenderSidebar(
      <Sidebar
        width={260}
        closing={true}
        closed={false}
        centerView="thread"
        projects={[{ id: 'p1', name: 'SmolCode', rootPath: 'C:\\coding Q4 2026\\SmolCode', collapsed: false, createdAt: 1 }]}
        threads={[SAMPLE_THREAD]}
        activeThreadId={SAMPLE_THREAD.id}
        skillsCount={0}
        automationsCount={0}
        onNewThread={vi.fn()}
        onAddProject={vi.fn()}
        onRemoveProject={vi.fn()}
        onOpenProjectEnv={vi.fn()}
        onToggleProject={vi.fn()}
        onSelectThread={vi.fn()}
        onRenameThread={vi.fn()}
        onTogglePin={vi.fn()}
        onArchiveThread={vi.fn()}
        onDeleteThread={vi.fn()}
        onNavigateView={vi.fn()}
        onOpenShortcuts={vi.fn()}
      />,
    );
    expect(sidebarContainer.querySelector('.left-sidebar')).toHaveAttribute('data-closing', 'true');
  });
});
