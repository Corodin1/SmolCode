import { Code2, FileJson, Plug } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { McpServerConfig, ProjectRecord, ScaffoldMcpInput } from '../../../shared/types';
import { envRowsToRecord, McpEnvEditor, type EnvRow } from './McpEnvEditor';
import { parseMcpServersJson } from './mcp-json-utils';

export type CreatePanelMode = 'connect' | 'json' | 'scaffold';

interface McpCreatePanelProps {
  project: ProjectRecord | null;
  initialMode?: CreatePanelMode;
  onClose: () => void;
  onSaveServer: (server: Partial<McpServerConfig> & { name: string }) => Promise<McpServerConfig | void>;
  onScaffoldServer: (input: ScaffoldMcpInput) => Promise<McpServerConfig | void>;
  onSelectServerId: (id: string) => void;
}

const SAMPLE_JSON = `{
  "mcpServers": {
    "my-server": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-everything"]
    }
  }
}`;

export function McpCreatePanel({
  project,
  initialMode = 'connect',
  onClose,
  onSaveServer,
  onScaffoldServer,
  onSelectServerId,
}: McpCreatePanelProps) {
  const [mode, setMode] = useState<CreatePanelMode>(initialMode);
  const [saving, setSaving] = useState(false);

  // Connect Existing state
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'stdio' | 'http'>('stdio');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);

  // Paste JSON state
  const [jsonText, setJsonText] = useState('');
  const parsedJson = useMemo(() => parseMcpServersJson(jsonText), [jsonText]);

  // Create New MCP (Scaffold) state
  const [scaffoldName, setScaffoldName] = useState('');
  const [scaffoldDesc, setScaffoldDesc] = useState('');
  const [scaffoldToolName, setScaffoldToolName] = useState('');
  const [scaffoldToolDesc, setScaffoldToolDesc] = useState('');
  const [scaffoldScope, setScaffoldScope] = useState<'repo' | 'global'>(
    project ? 'repo' : 'global',
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setErrorMsg(null);
    setSaving(true);
    try {
      const saved = await onSaveServer({
        name: name.trim(),
        transport,
        command: transport === 'stdio' ? command.trim() : undefined,
        args: transport === 'stdio' ? argsText.split(/\s+/).filter(Boolean) : [],
        url: transport === 'http' ? url.trim() : undefined,
        env: envRowsToRecord(envRows),
        description: description.trim() || undefined,
        category: 'custom',
        enabled: true,
      });
      if (saved && 'id' in saved) onSelectServerId(saved.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleJsonImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedJson.servers.length === 0) return;
    setErrorMsg(null);
    setSaving(true);
    try {
      let lastId: string | undefined;
      for (const entry of parsedJson.servers) {
        const saved = await onSaveServer(entry);
        if (saved && 'id' in saved) lastId = saved.id;
      }
      if (lastId) onSelectServerId(lastId);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleScaffoldSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scaffoldName.trim()) return;
    setErrorMsg(null);
    setSaving(true);
    try {
      const saved = await onScaffoldServer({
        projectId: project?.id,
        scope: project ? scaffoldScope : 'global',
        name: scaffoldName.trim(),
        description: scaffoldDesc.trim(),
        toolName: scaffoldToolName.trim() || undefined,
        toolDescription: scaffoldToolDesc.trim() || undefined,
      });
      if (saved && 'id' in saved) onSelectServerId(saved.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="codex-popover"
      style={{
        padding: '16px 24px',
        borderBottom: '1px solid var(--border-subtle)',
        background: 'var(--bg-sidebar)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        '--transform-origin': 'top right',
      } as React.CSSProperties}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 6 }}>
          {(
            [
              { id: 'connect', label: 'Connect Existing', icon: Plug },
              { id: 'json', label: 'Paste JSON', icon: FileJson },
              { id: 'scaffold', label: 'Create New MCP', icon: Code2 },
            ] as Array<{ id: CreatePanelMode; label: string; icon: typeof Plug }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className="pressable hover-surface"
                onClick={() => {
                  setMode(tab.id);
                  setErrorMsg(null);
                }}
                style={{
                  height: 30,
                  padding: '0 11px',
                  borderRadius: 8,
                  border: active
                    ? '1px solid var(--accent-brand)'
                    : '1px solid var(--border-default)',
                  background: active ? 'var(--accent-brand-soft)' : 'var(--bg-surface)',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  fontSize: 'calc(12px * var(--text-scale, 1))',
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="pressable hover-surface"
          onClick={onClose}
          style={{
            height: 28,
            padding: '0 10px',
            borderRadius: 7,
            border: '1px solid var(--border-subtle)',
            background: 'transparent',
            color: 'var(--text-secondary)',
            fontSize: 'calc(12px * var(--text-scale, 1))',
          }}
        >
          Close
        </button>
      </div>

      {errorMsg && (
        <div
          className="mono"
          style={{
            padding: '8px 10px',
            borderRadius: 8,
            border: '1px solid color-mix(in srgb, var(--accent-red) 40%, var(--border-subtle))',
            background: 'var(--accent-red-soft)',
            color: 'var(--accent-red)',
            fontSize: 'calc(11.5px * var(--text-scale, 1))',
          }}
        >
          {errorMsg}
        </div>
      )}

      {mode === 'connect' && (
        <form onSubmit={(e) => void handleConnectSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px 1.3fr', gap: 8 }}>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Server slug (e.g. linear)"
              aria-label="MCP server name"
              required
              style={{
                height: 32,
                padding: '0 10px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-canvas)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
              }}
            />
            <select
              value={transport}
              onChange={(e) => setTransport(e.target.value as 'stdio' | 'http')}
              aria-label="MCP transport"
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
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short description (optional)"
              aria-label="MCP server description"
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

          {transport === 'stdio' ? (
            <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 1.6fr', gap: 8 }}>
              <input
                type="text"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Command (e.g. npx, uvx, node)"
                aria-label="MCP command"
                required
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
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                placeholder="Arguments (space separated, e.g. -y @upstash/context7-mcp)"
                aria-label="MCP arguments"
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
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Streamable HTTP endpoint (e.g. https://mcp.figma.com/mcp)"
              aria-label="MCP HTTP URL"
              required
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

          <McpEnvEditor rows={envRows} onChange={setEnvRows} transport={transport} />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="submit"
              disabled={saving}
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
              Add MCP server
            </button>
          </div>
        </form>
      )}

      {mode === 'json' && (
        <form onSubmit={(e) => void handleJsonImport(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <textarea
            rows={6}
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder={SAMPLE_JSON}
            aria-label="Paste mcpServers JSON"
            className="mono"
            style={{
              width: '100%',
              padding: 10,
              borderRadius: 8,
              border: '1px solid var(--border-default)',
              background: 'var(--bg-canvas)',
              fontSize: 'calc(12px * var(--text-scale, 1))',
            }}
          />

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 'calc(11.5px * var(--text-scale, 1))' }}>
              {parsedJson.servers.length > 0 ? (
                parsedJson.servers.map((srv) => (
                  <span key={srv.name} className="codex-pill mono" style={{ height: 22, fontSize: 'calc(11px * var(--text-scale, 1))' }}>
                    {srv.name} ({srv.transport})
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--text-muted)' }}>
                  {parsedJson.error ?? 'Supports Claude Desktop, Cursor, and VS Code mcpServers JSON.'}
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={saving || parsedJson.servers.length === 0}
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
              Import {parsedJson.servers.length > 0 ? `${parsedJson.servers.length} server${parsedJson.servers.length > 1 ? 's' : ''}` : 'JSON'}
            </button>
          </div>
        </form>
      )}

      {mode === 'scaffold' && (
        <form onSubmit={(e) => void handleScaffoldSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr 140px', gap: 8 }}>
            <input
              type="text"
              value={scaffoldName}
              onChange={(e) => setScaffoldName(e.target.value)}
              placeholder="Server slug (e.g. sprite-atlas)"
              aria-label="New MCP server slug"
              required
              style={{
                height: 32,
                padding: '0 10px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-canvas)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
              }}
            />
            <input
              type="text"
              value={scaffoldDesc}
              onChange={(e) => setScaffoldDesc(e.target.value)}
              placeholder="What does this custom MCP server do?"
              aria-label="New MCP server description"
              style={{
                height: 32,
                padding: '0 10px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-canvas)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
              }}
            />
            <select
              value={scaffoldScope}
              onChange={(e) => setScaffoldScope(e.target.value as 'repo' | 'global')}
              aria-label="New MCP server scope"
              style={{
                height: 32,
                padding: '0 8px',
                borderRadius: 8,
                border: '1px solid var(--border-default)',
                background: 'var(--bg-canvas)',
                fontSize: 'calc(12.5px * var(--text-scale, 1))',
              }}
            >
              {project && <option value="repo">Workspace</option>}
              <option value="global">Global</option>
            </select>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: 8 }}>
            <input
              type="text"
              value={scaffoldToolName}
              onChange={(e) => setScaffoldToolName(e.target.value)}
              placeholder="Starter tool name (optional, e.g. analyze_atlas)"
              aria-label="Starter tool name"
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
              value={scaffoldToolDesc}
              onChange={(e) => setScaffoldToolDesc(e.target.value)}
              placeholder="Starter tool description (optional)"
              aria-label="Starter tool description"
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

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
              Generates a zero-dependency Node.js <code className="mono">server.mjs</code> in{' '}
              <code className="mono">
                {project && scaffoldScope === 'repo' ? '.smolcode/mcp/' : '~/.smolcode/mcp/'}
              </code>{' '}
              and verifies it immediately.
            </span>
            <button
              type="submit"
              disabled={saving}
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
              Create &amp; connect
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
