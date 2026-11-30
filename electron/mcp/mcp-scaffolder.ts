import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { ScaffoldMcpInput } from '../../src/shared/types';

export interface ScaffoldedMcpResult {
  slug: string;
  dirPath: string;
  serverScriptPath: string;
  command: string;
  args: string[];
  description: string;
}

export function sanitizeMcpSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned) {
    throw new Error('MCP server name must contain at least one alphanumeric character.');
  }
  return cleaned;
}

function sanitizeToolIdentifier(raw: string | undefined, fallback: string): string {
  const candidate = (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return candidate || fallback;
}

/**
 * Generates a zero-dependency Node.js ESM stdio MCP server implementing
 * JSON-RPC 2.0 (protocolVersion 2024-11-05) so it works immediately with McpManager.
 */
export function scaffoldLocalMcpServer(
  input: ScaffoldMcpInput,
  projectRoot?: string,
): ScaffoldedMcpResult {
  const slug = sanitizeMcpSlug(input.name);
  if (input.scope === 'repo' && !projectRoot) {
    throw new Error('Workspace scope requires an open project folder.');
  }

  const baseRoot =
    input.scope === 'repo' && projectRoot
      ? join(projectRoot, '.smolcode', 'mcp')
      : join(homedir(), '.smolcode', 'mcp');

  const resolvedBase = resolve(baseRoot);
  const targetDir = resolve(resolvedBase, slug);
  const rel = relative(resolvedBase, targetDir);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Invalid MCP directory target for slug "${slug}".`);
  }

  mkdirSync(targetDir, { recursive: true });

  const description = input.description.trim() || `Custom MCP server "${slug}"`;
  const toolName = sanitizeToolIdentifier(input.toolName, `${slug.replace(/-/g, '_')}_ping`);
  const toolDesc =
    input.toolDescription?.trim() ||
    `Starter tool for ${slug}. Echoes input text and returns server metadata.`;

  const serverScript = `import readline from 'node:readline';

const SERVER_INFO = {
  name: ${JSON.stringify(slug)},
  version: '0.1.0',
};

const TOOLS = [
  {
    name: ${JSON.stringify(toolName)},
    description: ${JSON.stringify(toolDesc)},
    inputSchema: {
      type: 'object',
      properties: {
        input: {
          type: 'string',
          description: 'Input payload to process',
        },
      },
      required: ['input'],
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (method === 'notifications/initialized') {
    return;
  }
  if (id === undefined || id === null) {
    return;
  }

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    });
    return;
  }

  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (name === ${JSON.stringify(toolName)}) {
      const value = typeof args.input === 'string' ? args.input : JSON.stringify(args);
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: \`[${slug}] processed: \${value}\` }],
          isError: false,
        },
      });
      return;
    }
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: \`Unknown tool: \${String(name)}\` },
    });
    return;
  }

  send({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: \`Method not found: \${String(method)}\` },
  });
});
`;

  const readme = `# ${slug} MCP Server

${description}

## Run Manually
\`\`\`bash
node "${join(targetDir, 'server.mjs')}"
\`\`\`

## Starter Tool
- \`${toolName}\`: ${toolDesc}
`;

  const serverScriptPath = join(targetDir, 'server.mjs');
  writeFileSync(serverScriptPath, serverScript, 'utf8');
  writeFileSync(join(targetDir, 'README.md'), readme, 'utf8');

  return {
    slug,
    dirPath: targetDir,
    serverScriptPath,
    command: 'node',
    args: [serverScriptPath],
    description,
  };
}
