import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  McpServerConfig,
  ProjectRecord,
  ScaffoldMcpInput,
} from '../../shared/types';
import { McpCreatePanel } from './mcp/McpCreatePanel';
import { envRowsToRecord, McpEnvEditor, recordToEnvRows, type EnvRow } from './mcp/McpEnvEditor';
import { DEFAULT_MCP_NAMES, formatMcpServerJson } from './mcp/mcp-json-utils';

interface McpViewProps {
  project: ProjectRecord | null;
  mcpServers: McpServerConfig[];
  onBack: () => void;
  onSaveMcpServer: (
    server: Partial<McpServerConfig> & { name: string },
  ) => Promise<McpServerConfig | void>;
  onDeleteMcpServer: (id: string) => Promise<void>;
  onTestMcpServer: (id: string) => Promise<McpServerConfig | void>;
  onScaffoldMcpServer: (input: ScaffoldMcpInput) => Promise<McpServerConfig | void>;
  onRestoreDefaults: () => Promise<void>;
  onCreateWithAi?: () => void;
  onOpenSourceFile?: (filePath: string) => void;
}

type McpFilter = 'all' | 'active' | 'creative' | 'dev' | 'custom';

export function McpView({
  project,
  mcpServers,
  onBack,
  onSaveMcpServer,
  onDeleteMcpServer,
  onTestMcpServer,
  onScaffoldMcpServer,
  onRestoreDefaults,
  onCreateWithAi,
  onOpenSourceFile,
}: McpViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<McpFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(mcpServers[0]?.id ?? null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});

  // Edit form state
  const [editTransport, setEditTransport] = useState<'stdio' | 'http'>('stdio');
  const [editCommand, setEditCommand] = useState('');
  const [editArgs, setEditArgs] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editEnvRows, setEditEnvRows] = useState<EnvRow[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mcpServers.filter((srv) => {
      if (filter === 'active' && !srv.enabled) return false;
      if (filter === 'creative' && srv.category !== 'creative') return false;
      if (filter === 'dev' && srv.category !== 'dev' && srv.category !== 'browser' && srv.category !== 'reasoning') {
        return false;
      }
      if (filter === 'custom' && srv.isDefault) return false;
      if (!q) return true;
      return (
        srv.name.toLowerCase().includes(q) ||
        (srv.description ?? '').toLowerCase().includes(q) ||
        (srv.command ?? '').toLowerCase().includes(q) ||
        (srv.url ?? '').toLowerCase().includes(q) ||
        (srv.tools ?? []).some((t) => t.name.toLowerCase().includes(q))
      );
    });
  }, [filter, mcpServers, query]);

  const selected = filtered.find((s) => s.id === selectedId) ?? filtered[0] ?? null;

  const hasMissingDefaults = useMemo(() => {
    const presentNames = new Set(mcpServers.map((s) => s.name.toLowerCase()));
    return DEFAULT_MCP_NAMES.some((name) => !presentNames.has(name));
  }, [mcpServers]);

  const openEdit = (srv: McpServerConfig) => {
    setEditTransport(srv.transport);
    setEditCommand(srv.command ?? '');
    setEditArgs((srv.args ?? []).join(' '));
    setEditUrl(srv.url ?? '');
    setEditDescription(srv.description ?? '');
    setEditEnvRows(recordToEnvRows(srv.env));
    setEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSavingEdit(true);
    try {
      await onSaveMcpServer({
        ...selected,
        transport: editTransport,
        command: editTransport === 'stdio' ? editCommand.trim() : undefined,
        args: editTransport === 'stdio' ? editArgs.split(/\s+/).filter(Boolean) : [],
        url: editTransport === 'http' ? editUrl.trim() : undefined,
        description: editDescription.trim() || undefined,
        env: envRowsToRecord(editEnvRows),
      });
      setEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleTest = async (srv: McpServerConfig) => {
    setTestingId(srv.id);
    try {
      await onTestMcpServer(srv.id);
    } finally {
      setTestingId((curr) => (curr === srv.id ? null : curr));
    }
  };

  const handleCopyJson = async (srv: McpServerConfig) => {
    const text = formatMcpServerJson(srv);
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(srv.id);
      setTimeout(() => setCopiedId((curr) => (curr === srv.id ? null : curr)), 1600);
    } catch {
      // Clipboard may be unavailable in headless tests
    }
  };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 24px',
          borderBottom: '1px solid var(--border-subtle)',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            className="pressable hover-surface"
            onClick={onBack}
            style={{
              height: 30,
              padding: '0 10px',
              borderRadius: 8,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 'calc(12.5px * var(--text-scale, 1))',
            }}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>Thread</span>
          </button>
          <div>
            <h1 style={{ margin: 0, fontSize: 'calc(16px * var(--text-scale, 1))', fontWeight: 600 }}>MCP Servers</h1>
            <p style={{ margin: 0, fontSize: 'calc(12px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
              Connect external stdio &amp; Streamable HTTP tool servers or scaffold custom local MCP tools
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {hasMissingDefaults && (
            <button
              type="button"
              className="pressable hover-surface"
              onClick={() => void onRestoreDefaults()}
              style={{
                height: 32,
                padding: '0 11px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface)',
                color: 'var(--text-secondary)',
                fontSize: 'calc(12px * var(--text-scale, 1))',
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>Restore defaults</span>
            </button>
          )}
          {onCreateWithAi && (
            <button
              type="button"
              className="pressable hover-surface"
              onClick={onCreateWithAi}
              style={{
                height: 32,
                padding: '0 12px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface)',
                color: 'var(--text-primary)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
                fontWeight: 500,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Wand2 size={13} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
              <span>Create with AI</span>
            </button>
          )}
          <button
            type="button"
            className="pressable codex-primary-btn"
            onClick={() => setCreateOpen((v) => !v)}
            style={{
              height: 32,
              padding: '0 12px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--accent-primary)',
              color: 'var(--accent-primary-fg)',
              fontSize: 'calc(12.5px * var(--text-scale, 1))',
              fontWeight: 500,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Add / Create MCP</span>
          </button>
        </div>
      </div>

      {createOpen && (
        <McpCreatePanel
          project={project}
          onClose={() => setCreateOpen(false)}
          onSaveServer={onSaveMcpServer}
          onScaffoldServer={onScaffoldMcpServer}
          onSelectServerId={(id) => {
            setSelectedId(id);
            setEditing(false);
          }}
        />
      )}

      {/* Master-Detail Body */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* Left List */}
        <div
          style={{
            width: 300,
            borderRight: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
          }}
        >
          <div
            style={{
              padding: 12,
              borderBottom: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              className="codex-input-shell"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                height: 32,
                padding: '0 10px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-surface)',
              }}
            >
              <Search size={13} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search MCP servers..."
                aria-label="Search MCP servers"
                style={{
                  flex: 1,
                  border: 'none',
                  background: 'transparent',
                  outline: 'none',
                  fontSize: 'calc(12.5px * var(--text-scale, 1))',
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 4 }}>
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'creative', label: 'Creative' },
                  { id: 'dev', label: 'Dev' },
                  { id: 'custom', label: 'Custom' },
                ] as Array<{ id: McpFilter; label: string }>
              ).map((pill) => {
                const active = filter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    className="pressable hover-surface"
                    onClick={() => setFilter(pill.id)}
                    style={{
                      flex: 1,
                      height: 24,
                      borderRadius: 6,
                      border: active
                        ? '1px solid var(--accent-brand)'
                        : '1px solid var(--border-subtle)',
                      background: active ? 'var(--accent-brand-soft)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                      fontSize: 'calc(11px * var(--text-scale, 1))',
                      fontWeight: 500,
                    }}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
            {filtered.length === 0 ? (
              <p style={{ padding: 16, textAlign: 'center', fontSize: 'calc(12.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
                No matching MCP servers.
              </p>
            ) : (
              filtered.map((srv) => {
                const isSel = selected?.id === srv.id;
                const statusColor =
                  srv.lastStatus === 'ok'
                    ? 'var(--accent-green)'
                    : srv.lastStatus === 'error'
                      ? 'var(--accent-red)'
                      : 'var(--text-muted)';

                return (
                  <div
                    key={srv.id}
                    role="button"
                    tabIndex={0}
                    className="pressable hover-surface"
                    onClick={() => {
                      setSelectedId(srv.id);
                      setEditing(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(srv.id);
                        setEditing(false);
                      }
                    }}
                    style={{
                      width: '100%',
                      padding: '9px 10px',
                      borderRadius: 9,
                      border: isSel ? '1px solid var(--border-subtle)' : '1px solid transparent',
                      background: isSel ? 'var(--bg-surface-active)' : 'transparent',
                      textAlign: 'left',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      marginBottom: 2,
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: statusColor,
                          flexShrink: 0,
                        }}
                      />
                      <span
                        className="mono"
                        style={{
                          fontSize: 'calc(12.5px * var(--text-scale, 1))',
                          fontWeight: 600,
                          flex: 1,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {srv.name}
                      </span>
                      <span
                        className="mono"
                        style={{ fontSize: 'calc(10px * var(--text-scale, 1))', color: 'var(--text-muted)', flexShrink: 0 }}
                      >
                        {srv.transport}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={srv.enabled}
                        aria-label={`Toggle ${srv.name}`}
                        className="pressable"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onSaveMcpServer({ ...srv, enabled: !srv.enabled });
                        }}
                        style={{
                          width: 30,
                          height: 17,
                          borderRadius: 999,
                          border: '1px solid var(--border-default)',
                          background: srv.enabled ? 'var(--accent-brand)' : 'var(--bg-canvas)',
                          padding: 2,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: srv.enabled ? 'flex-end' : 'flex-start',
                          flexShrink: 0,
                        }}
                      >
                        <span
                          style={{
                            width: 11,
                            height: 11,
                            borderRadius: '50%',
                            background: srv.enabled ? 'var(--accent-primary-fg)' : 'var(--text-muted)',
                          }}
                        />
                      </button>
                    </div>

                    {srv.description && (
                      <span
                        style={{
                          fontSize: 'calc(11.5px * var(--text-scale, 1))',
                          color: 'var(--text-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {srv.description}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 24 }}>
          {selected ? (
            <div style={{ maxWidth: 700, display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Plug size={16} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
                  <h2 className="mono" style={{ margin: 0, fontSize: 'calc(16px * var(--text-scale, 1))' }}>
                    {selected.name}
                  </h2>
                  <span className="codex-pill mono" style={{ height: 22, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
                    {selected.transport}
                  </span>
                  {selected.category && (
                    <span className="codex-pill" style={{ height: 22, fontSize: 'calc(11px * var(--text-scale, 1))', textTransform: 'capitalize' }}>
                      {selected.category}
                    </span>
                  )}
                  <span
                    className="mono tabular-nums"
                    style={{
                      fontSize: 'calc(11.5px * var(--text-scale, 1))',
                      color:
                        selected.lastStatus === 'ok'
                          ? 'var(--accent-green)'
                          : selected.lastStatus === 'error'
                            ? 'var(--accent-red)'
                            : 'var(--text-muted)',
                    }}
                  >
                    {selected.lastStatus === 'ok'
                      ? `${selected.tools?.length ?? 0} tools ready`
                      : selected.lastStatus === 'error'
                        ? 'error'
                        : selected.enabled
                          ? 'enabled (untested)'
                          : 'disabled'}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="pressable hover-surface"
                    onClick={() => (editing ? setEditing(false) : openEdit(selected))}
                    style={{
                      height: 30,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-surface)',
                      fontSize: 'calc(12px * var(--text-scale, 1))',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <Pencil size={12} aria-hidden="true" />
                    <span>{editing ? 'Cancel edit' : 'Edit'}</span>
                  </button>

                  <button
                    type="button"
                    className="pressable hover-surface"
                    onClick={() => void handleCopyJson(selected)}
                    style={{
                      height: 30,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-surface)',
                      fontSize: 'calc(12px * var(--text-scale, 1))',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {copiedId === selected.id ? (
                      <Check size={12} style={{ color: 'var(--accent-green)' }} aria-hidden="true" />
                    ) : (
                      <Copy size={12} aria-hidden="true" />
                    )}
                    <span>{copiedId === selected.id ? 'Copied' : 'Copy JSON'}</span>
                  </button>

                  {selected.sourcePath && onOpenSourceFile && (
                    <button
                      type="button"
                      className="pressable hover-surface"
                      onClick={() => onOpenSourceFile(selected.sourcePath!)}
                      style={{
                        height: 30,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-surface)',
                        fontSize: 'calc(12px * var(--text-scale, 1))',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      <ExternalLink size={12} aria-hidden="true" />
                      <span>Open code</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="pressable hover-surface"
                    onClick={() => void onDeleteMcpServer(selected.id)}
                    aria-label={`Delete MCP server ${selected.name}`}
                    style={{
                      height: 30,
                      padding: '0 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle)',
                      background: 'transparent',
                      color: 'var(--accent-red)',
                      fontSize: 'calc(12px * var(--text-scale, 1))',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    <span>Delete</span>
                  </button>

                  <button
                    type="button"
                    disabled={testingId === selected.id}
                    className="pressable codex-primary-btn"
                    onClick={() => void handleTest(selected)}
                    style={{
                      height: 30,
                      padding: '0 13px',
                      borderRadius: 8,
                      border: 'none',
                      background: 'var(--accent-primary)',
                      color: 'var(--accent-primary-fg)',
                      fontSize: 'calc(12.5px * var(--text-scale, 1))',
                      fontWeight: 500,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    {testingId === selected.id && (
                      <Loader2 size={12} className="codex-spinner" aria-hidden="true" />
                    )}
                    <span>{testingId === selected.id ? 'Testing...' : 'Test'}</span>
                  </button>
                </div>
              </div>

              {selected.description && (
                <p style={{ margin: 0, fontSize: 'calc(13.5px * var(--text-scale, 1))', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  {selected.description}
                </p>
              )}

              {selected.setupHint && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid color-mix(in srgb, var(--accent-brand) 28%, var(--border-subtle))',
                    background: 'var(--bg-elevated)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    fontSize: 'calc(12px * var(--text-scale, 1))',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Info size={14} style={{ color: 'var(--accent-brand)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                  <span>{selected.setupHint}</span>
                </div>
              )}

              {selected.lastError && (
                <div
                  className="mono"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: '1px solid color-mix(in srgb, var(--accent-red) 35%, var(--border-subtle))',
                    background: 'var(--accent-red-soft)',
                    color: 'var(--accent-red)',
                    fontSize: 'calc(11.5px * var(--text-scale, 1))',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {selected.lastError}
                </div>
              )}

              {editing ? (
                <form
                  onSubmit={(e) => void handleSaveEdit(e)}
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-elevated)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 8 }}>
                    <select
                      value={editTransport}
                      onChange={(e) => setEditTransport(e.target.value as 'stdio' | 'http')}
                      aria-label="Edit transport"
                      style={{
                        height: 32,
                        padding: '0 8px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-canvas)',
                        fontSize: 'calc(12.5px * var(--text-scale, 1))',
                      }}
                    >
                      <option value="stdio">stdio</option>
                      <option value="http">http</option>
                    </select>
                    <input
                      type="text"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      placeholder="Server description"
                      aria-label="Edit description"
                      style={{
                        height: 32,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-canvas)',
                        fontSize: 'calc(12.5px * var(--text-scale, 1))',
                      }}
                    />
                  </div>

                  {editTransport === 'stdio' ? (
                    <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 1.6fr', gap: 8 }}>
                      <input
                        type="text"
                        value={editCommand}
                        onChange={(e) => setEditCommand(e.target.value)}
                        placeholder="Command"
                        aria-label="Edit command"
                        className="mono"
                        style={{
                          height: 32,
                          padding: '0 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-canvas)',
                          fontSize: 'calc(12px * var(--text-scale, 1))',
                        }}
                      />
                      <input
                        type="text"
                        value={editArgs}
                        onChange={(e) => setEditArgs(e.target.value)}
                        placeholder="Arguments"
                        aria-label="Edit arguments"
                        className="mono"
                        style={{
                          height: 32,
                          padding: '0 10px',
                          borderRadius: 8,
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-canvas)',
                          fontSize: 'calc(12px * var(--text-scale, 1))',
                        }}
                      />
                    </div>
                  ) : (
                    <input
                      type="url"
                      value={editUrl}
                      onChange={(e) => setEditUrl(e.target.value)}
                      placeholder="https://..."
                      aria-label="Edit HTTP URL"
                      className="mono"
                      style={{
                        height: 32,
                        padding: '0 10px',
                        borderRadius: 8,
                        border: '1px solid var(--border-default)',
                        background: 'var(--bg-canvas)',
                        fontSize: 'calc(12px * var(--text-scale, 1))',
                      }}
                    />
                  )}

                  <McpEnvEditor
                    rows={editEnvRows}
                    onChange={setEditEnvRows}
                    transport={editTransport}
                  />

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="pressable codex-primary-btn"
                      style={{
                        height: 30,
                        padding: '0 14px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent-primary)',
                        color: 'var(--accent-primary-fg)',
                        fontSize: 'calc(12.5px * var(--text-scale, 1))',
                        fontWeight: 500,
                      }}
                    >
                      Save configuration
                    </button>
                  </div>
                </form>
              ) : (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-sidebar)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    fontSize: 'calc(12px * var(--text-scale, 1))',
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>Connection</div>
                  {selected.transport === 'http' ? (
                    <div className="mono" style={{ color: 'var(--text-primary)', wordBreak: 'break-all' }}>
                      {selected.url || '(no URL set)'}
                    </div>
                  ) : (
                    <div className="mono" style={{ color: 'var(--text-primary)', wordBreak: 'break-all' }}>
                      {[selected.command, ...(selected.args ?? [])].filter(Boolean).join(' ') || '(no command set)'}
                    </div>
                  )}
                  {selected.env && Object.keys(selected.env).length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                      {Object.entries(selected.env).map(([k, v]) => (
                        <span key={k} className="codex-pill mono" style={{ height: 22, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
                          {k}={v ? 'configured' : 'unset'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Discovered Tools */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    Discovered Tools ({selected.tools?.length ?? 0})
                  </span>
                </div>

                {!selected.tools || selected.tools.length === 0 ? (
                  <div
                    style={{
                      padding: 16,
                      borderRadius: 10,
                      border: '1px dashed var(--border-subtle)',
                      fontSize: 'calc(12.5px * var(--text-scale, 1))',
                      color: 'var(--text-muted)',
                    }}
                  >
                    No tools discovered yet. Click <strong>Test</strong> to connect and list available tools.
                  </div>
                ) : (
                  selected.tools.map((tool) => {
                    const open = Boolean(expandedTools[tool.name]);
                    const safeSrv = selected.name.replace(/[^a-zA-Z0-9_-]/g, '_');
                    const safeTool = tool.name.replace(/[^a-zA-Z0-9_-]/g, '_');
                    return (
                      <div
                        key={tool.name}
                        style={{
                          borderRadius: 10,
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--bg-elevated)',
                          overflow: 'hidden',
                        }}
                      >
                        <button
                          type="button"
                          className="pressable hover-surface"
                          aria-expanded={open}
                          onClick={() =>
                            setExpandedTools((prev) => ({ ...prev, [tool.name]: !prev[tool.name] }))
                          }
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            border: 'none',
                            background: 'transparent',
                            textAlign: 'left',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <ChevronRight
                            size={13}
                            className="chevron-rotator"
                            data-open={open}
                            style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                            aria-hidden="true"
                          />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="mono" style={{ fontSize: 'calc(12px * var(--text-scale, 1))', fontWeight: 600 }}>
                              mcp__{safeSrv}__{safeTool}
                            </div>
                            {tool.description && (
                              <div
                                style={{
                                  fontSize: 'calc(11.5px * var(--text-scale, 1))',
                                  color: 'var(--text-secondary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {tool.description}
                              </div>
                            )}
                          </div>
                        </button>
                        {open && tool.inputSchema && (
                          <pre
                            className="mono"
                            style={{
                              margin: 0,
                              padding: '10px 12px',
                              borderTop: '1px solid var(--border-subtle)',
                              background: 'var(--bg-canvas)',
                              fontSize: 'calc(11.5px * var(--text-scale, 1))',
                              lineHeight: 1.45,
                              whiteSpace: 'pre-wrap',
                            }}
                          >
                            {JSON.stringify(tool.inputSchema, null, 2)}
                          </pre>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)', fontSize: 'calc(13px * var(--text-scale, 1))' }}>
              Select an MCP server to inspect or add a new one.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
