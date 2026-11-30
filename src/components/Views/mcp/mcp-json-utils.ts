import type { McpServerConfig } from '../../../shared/types';

export const DEFAULT_MCP_NAMES = [
  'blender',
  'artcraft',
  'figma',
  'canva',
  'context7',
  'playwright',
  'github',
  'sequential-thinking',
  'memory',
] as const;

export type ParsedMcpEntry = Partial<McpServerConfig> & { name: string };

function normalizeRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k.trim() && v !== undefined && v !== null) {
      out[k.trim()] = String(v);
    }
  }
  return out;
}

function toEntry(name: string, obj: Record<string, unknown>): ParsedMcpEntry | null {
  const cleanName = name.trim();
  if (!cleanName) return null;

  const url = typeof obj.url === 'string' ? obj.url.trim() : undefined;
  const command = typeof obj.command === 'string' ? obj.command.trim() : undefined;
  const rawType = typeof obj.type === 'string' ? obj.type.toLowerCase() : '';
  const rawTransport = typeof obj.transport === 'string' ? obj.transport.toLowerCase() : '';

  const transport: 'stdio' | 'http' =
    rawTransport === 'http' ||
    rawType === 'http' ||
    rawType === 'streamable-http' ||
    rawType === 'sse' ||
    (Boolean(url) && !command)
      ? 'http'
      : 'stdio';

  if (transport === 'http' && !url) return null;
  if (transport === 'stdio' && !command) return null;

  const args = Array.isArray(obj.args)
    ? obj.args.map((a) => String(a)).filter(Boolean)
    : typeof obj.args === 'string'
      ? obj.args.split(/\s+/).filter(Boolean)
      : [];

  const env = {
    ...normalizeRecord(obj.env),
    ...normalizeRecord(obj.headers),
  };

  return {
    name: cleanName,
    transport,
    command: transport === 'stdio' ? command : undefined,
    args: transport === 'stdio' ? args : [],
    url: transport === 'http' ? url : undefined,
    env,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
    description: typeof obj.description === 'string' ? obj.description.trim() : undefined,
    category: 'custom',
  };
}

/**
 * Parses standard Claude Desktop / Cursor / VS Code `{ "mcpServers": { ... } }`
 * JSON, a `{ "servers": { ... } }` map, or a single server config object.
 */
export function parseMcpServersJson(rawText: string): {
  servers: ParsedMcpEntry[];
  error?: string;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { servers: [], error: 'Paste a JSON object to preview and import.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      servers: [],
      error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { servers: [], error: 'Expected a JSON object containing mcpServers or a server config.' };
  }

  const root = parsed as Record<string, unknown>;
  const mapCandidate =
    (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : null) ??
    (root.servers && typeof root.servers === 'object' && !Array.isArray(root.servers)
      ? (root.servers as Record<string, unknown>)
      : null);

  if (mapCandidate) {
    const servers: ParsedMcpEntry[] = [];
    for (const [key, val] of Object.entries(mapCandidate)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const entry = toEntry(key, val as Record<string, unknown>);
      if (entry) servers.push(entry);
    }
    if (servers.length === 0) {
      return {
        servers: [],
        error: 'No valid stdio (command) or http (url) servers found inside mcpServers.',
      };
    }
    return { servers };
  }

  if (typeof root.name === 'string' && (typeof root.command === 'string' || typeof root.url === 'string')) {
    const single = toEntry(root.name, root);
    return single
      ? { servers: [single] }
      : { servers: [], error: 'Server config is missing command or url.' };
  }

  // Handle direct map `{ "blender": { "command": "uvx", ... } }`
  const directEntries: ParsedMcpEntry[] = [];
  for (const [key, val] of Object.entries(root)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const entry = toEntry(key, val as Record<string, unknown>);
    if (entry) directEntries.push(entry);
  }
  if (directEntries.length > 0) {
    return { servers: directEntries };
  }

  return {
    servers: [],
    error: 'Could not find { "mcpServers": { ... } } or valid command/url entries.',
  };
}

export function formatMcpServerJson(srv: McpServerConfig): string {
  const payload: Record<string, unknown> =
    srv.transport === 'http'
      ? {
          type: 'http',
          url: srv.url ?? '',
          ...(srv.env && Object.keys(srv.env).length > 0 ? { headers: srv.env } : {}),
        }
      : {
          command: srv.command ?? '',
          args: srv.args ?? [],
          ...(srv.env && Object.keys(srv.env).length > 0 ? { env: srv.env } : {}),
        };

  return JSON.stringify(
    {
      mcpServers: {
        [srv.name]: payload,
      },
    },
    null,
    2,
  );
}
