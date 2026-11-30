import type { McpServerCategory, McpServerConfig } from '../../src/shared/types';

export interface DefaultMcpTemplate {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  description: string;
  setupHint?: string;
  category: McpServerCategory;
}

/**
 * Curated starter MCP servers seeded once per database (disabled by default
 * so users can enable & test only the integrations they need).
 */
export const DEFAULT_MCP_SERVERS: DefaultMcpTemplate[] = [
  {
    id: 'default-mcp-blender',
    name: 'blender',
    transport: 'stdio',
    command: 'uvx',
    args: ['blender-mcp'],
    category: 'creative',
    description:
      'Control Blender 3D directly from SmolCode to inspect scenes, build meshes, assign materials, and render.',
    setupHint:
      'Requires uv/uvx and the Blender "MCP for Blender" add-on running inside Blender (3D Viewport -> N panel -> Connect).',
  },
  {
    id: 'default-mcp-artcraft',
    name: 'artcraft',
    transport: 'stdio',
    command: 'artcraft-mcp',
    args: [],
    category: 'creative',
    description:
      'Connect to ArtCraft creative tools and AI media generation pipelines (images, video, 3D, and Craft apps).',
    setupHint:
      'Point Command to your local artcraft-mcp binary or photocraft-cli (with args: mcp) and ensure your ArtCraft session is active.',
  },
  {
    id: 'default-mcp-figma',
    name: 'figma',
    transport: 'http',
    url: 'https://mcp.figma.com/mcp',
    env: {},
    category: 'creative',
    description:
      'Read Figma frames, design tokens, variables, and component specs directly into code reconstruction workflows.',
    setupHint:
      'Add an Authorization header in Env/Headers for remote Figma MCP, or switch URL to http://127.0.0.1:3845/mcp for the Figma Desktop app.',
  },
  {
    id: 'default-mcp-canva',
    name: 'canva',
    transport: 'http',
    url: 'https://mcp.canva.com/mcp',
    env: {},
    category: 'creative',
    description:
      'Search, inspect, export, and automate Canva designs, brand kits, and presentation assets via Streamable HTTP.',
    setupHint:
      'Add an Authorization: Bearer <token> header under Environment / HTTP Headers before testing the connection.',
  },
  {
    id: 'default-mcp-context7',
    name: 'context7',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp'],
    category: 'dev',
    description:
      'Fetch live, version-accurate library documentation and code examples directly into context.',
    setupHint: 'Requires Node.js / npx with internet access on first launch.',
  },
  {
    id: 'default-mcp-playwright',
    name: 'playwright',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    category: 'browser',
    description:
      'Automate real Chromium browser navigation, accessibility snapshots, console checks, and UI verification.',
    setupHint: 'Requires Node.js / npx and Playwright browser binaries.',
  },
  {
    id: 'default-mcp-github',
    name: 'github',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: '' },
    category: 'dev',
    description:
      'Manage GitHub repositories, issues, pull requests, branches, and code search from SmolCode.',
    setupHint: 'Set GITHUB_PERSONAL_ACCESS_TOKEN in Environment / HTTP Headers before enabling.',
  },
  {
    id: 'default-mcp-sequential-thinking',
    name: 'sequential-thinking',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    category: 'reasoning',
    description:
      'Structured multi-step problem decomposition, hypothesis branching, and revision scratchpad.',
    setupHint: 'Requires Node.js / npx; no API keys needed.',
  },
  {
    id: 'default-mcp-memory',
    name: 'memory',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
    category: 'reasoning',
    description:
      'Persistent local knowledge-graph memory for retaining entities, decisions, and relations across threads.',
    setupHint: 'Requires Node.js / npx; stores graph locally.',
  },
];

export function toDefaultServerConfig(tpl: DefaultMcpTemplate): McpServerConfig {
  return {
    id: tpl.id,
    name: tpl.name,
    transport: tpl.transport,
    command: tpl.command,
    args: tpl.args ? [...tpl.args] : [],
    url: tpl.url,
    env: tpl.env ? { ...tpl.env } : {},
    enabled: false,
    lastStatus: 'idle',
    tools: [],
    description: tpl.description,
    setupHint: tpl.setupHint,
    category: tpl.category,
    isDefault: true,
  };
}
