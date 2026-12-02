import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

export interface EnvRow {
  id: string;
  key: string;
  value: string;
}

export function recordToEnvRows(env?: Record<string, string>): EnvRow[] {
  return Object.entries(env ?? {}).map(([key, value], idx) => ({
    id: `env-${idx}-${key}`,
    key,
    value,
  }));
}

export function envRowsToRecord(rows: EnvRow[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    const k = row.key.trim();
    if (k) out[k] = row.value;
  }
  return out;
}

function isSensitiveKey(key: string): boolean {
  return /(token|key|secret|auth|password|pass)/i.test(key);
}

interface McpEnvEditorProps {
  rows: EnvRow[];
  onChange: (rows: EnvRow[]) => void;
  transport: 'stdio' | 'http';
}

export function McpEnvEditor({ rows, onChange, transport }: McpEnvEditorProps) {
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const addRow = () => {
    onChange([
      ...rows,
      { id: `env-${Date.now()}-${rows.length}`, key: '', value: '' },
    ]);
  };

  const updateRow = (id: string, patch: Partial<EnvRow>) => {
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    onChange(rows.filter((r) => r.id !== id));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 'calc(12px * var(--text-scale, 1))', fontWeight: 500, color: 'var(--text-secondary)' }}>
          {transport === 'http'
            ? 'HTTP Headers (e.g. Authorization)'
            : 'Environment Variables (e.g. API tokens)'}
        </span>
        <button
          type="button"
          className="pressable hover-surface"
          onClick={addRow}
          style={{
            height: 24,
            padding: '0 8px',
            borderRadius: 6,
            border: '1px solid var(--border-default)',
            background: 'var(--bg-surface)',
            fontSize: 'calc(11.5px * var(--text-scale, 1))',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <Plus size={11} aria-hidden="true" />
          <span>Add entry</span>
        </button>
      </div>

      {rows.length === 0 ? (
        <div
          style={{
            fontSize: 'calc(11.5px * var(--text-scale, 1))',
            color: 'var(--text-muted)',
            padding: '6px 10px',
            borderRadius: 8,
            border: '1px dashed var(--border-subtle)',
          }}
        >
          No {transport === 'http' ? 'headers' : 'environment variables'} configured.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rows.map((row) => {
            const secret = isSensitiveKey(row.key);
            const revealed = Boolean(revealedIds[row.id]);
            return (
              <div
                key={row.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1.3fr auto',
                  gap: 6,
                  alignItems: 'center',
                }}
              >
                <input
                  type="text"
                  value={row.key}
                  onChange={(e) => updateRow(row.id, { key: e.target.value })}
                  placeholder={transport === 'http' ? 'Authorization' : 'KEY_NAME'}
                  aria-label="Variable or header name"
                  className="mono"
                  style={{
                    height: 30,
                    padding: '0 9px',
                    borderRadius: 7,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-canvas)',
                    fontSize: 'calc(12px * var(--text-scale, 1))',
                  }}
                />
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    type={secret && !revealed ? 'password' : 'text'}
                    value={row.value}
                    onChange={(e) => updateRow(row.id, { value: e.target.value })}
                    placeholder={transport === 'http' ? 'Bearer ...' : 'Value'}
                    aria-label="Variable or header value"
                    className="mono"
                    style={{
                      width: '100%',
                      height: 30,
                      padding: secret ? '0 30px 0 9px' : '0 9px',
                      borderRadius: 7,
                      border: '1px solid var(--border-default)',
                      background: 'var(--bg-canvas)',
                      fontSize: 'calc(12px * var(--text-scale, 1))',
                    }}
                  />
                  {secret && (
                    <button
                      type="button"
                      className="pressable"
                      onClick={() =>
                        setRevealedIds((prev) => ({ ...prev, [row.id]: !prev[row.id] }))
                      }
                      aria-label={revealed ? 'Hide value' : 'Reveal value'}
                      style={{
                        position: 'absolute',
                        right: 4,
                        width: 22,
                        height: 22,
                        border: 'none',
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {revealed ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="pressable hover-surface"
                  onClick={() => removeRow(row.id)}
                  aria-label="Remove entry"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 7,
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--accent-red)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
