import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_MCP_SERVERS } from '../../electron/mcp/default-mcps';
import { McpManager } from '../../electron/mcp/mcp-manager';
import { scaffoldLocalMcpServer } from '../../electron/mcp/mcp-scaffolder';
import { SmolCodeStore } from '../../electron/store/database';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('Default MCP suite, migration v8, and custom MCP scaffolder', () => {
  it('seeds all 9 curated defaults disabled once on first boot and respects deletions across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-mcp-seed-'));
    const dbPath = join(dir, 'smolcode.db');
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const store1 = new SmolCodeStore(dbPath);
    const seeded = store1.listMcpServers();
    expect(seeded).toHaveLength(9);

    const names = seeded.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'blender',
        'artcraft',
        'figma',
        'canva',
        'context7',
        'playwright',
        'github',
        'sequential-thinking',
        'memory',
      ]),
    );
    expect(seeded.every((s) => s.enabled === false && s.isDefault === true)).toBe(true);

    const figma = seeded.find((s) => s.name === 'figma')!;
    expect(figma.transport).toBe('http');
    expect(figma.url).toBe('https://mcp.figma.com/mcp');

    const blender = seeded.find((s) => s.name === 'blender')!;
    expect(blender.transport).toBe('stdio');
    expect(blender.command).toBe('uvx');
    expect(blender.args).toEqual(['blender-mcp']);

    // Customize artcraft and delete memory
    const artcraft = seeded.find((s) => s.name === 'artcraft')!;
    store1.saveMcpServer({ ...artcraft, command: 'C:/ArtCraft/artcraft-mcp.exe', enabled: true });
    const memory = seeded.find((s) => s.name === 'memory')!;
    store1.deleteMcpServer(memory.id);
    store1.close();

    // Restart against same DB: memory must remain deleted, customized artcraft preserved
    const store2 = new SmolCodeStore(dbPath);
    const afterRestart = store2.listMcpServers();
    expect(afterRestart).toHaveLength(8);
    expect(afterRestart.some((s) => s.name === 'memory')).toBe(false);
    expect(afterRestart.find((s) => s.name === 'artcraft')?.command).toBe(
      'C:/ArtCraft/artcraft-mcp.exe',
    );

    // Restore defaults brings back memory without overwriting customized artcraft
    const restored = store2.restoreDefaultMcpServers();
    expect(restored).toHaveLength(DEFAULT_MCP_SERVERS.length);
    expect(restored.some((s) => s.name === 'memory')).toBe(true);
    expect(restored.find((s) => s.name === 'artcraft')?.command).toBe(
      'C:/ArtCraft/artcraft-mcp.exe',
    );
    store2.close();
  });

  it('scaffolds a runnable Node.js stdio MCP server inside workspace .smolcode/mcp/ and executes tools via McpManager', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-mcp-scaffold-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const result = scaffoldLocalMcpServer(
      {
        scope: 'repo',
        name: 'Sprite Atlas Helper',
        description: 'Inspects sprite atlas JSON sheets',
        toolName: 'inspect_atlas',
        toolDescription: 'Inspect sprite frames from an atlas path',
      },
      dir,
    );

    expect(result.slug).toBe('sprite-atlas-helper');
    expect(existsSync(result.serverScriptPath)).toBe(true);
    expect(readFileSync(join(result.dirPath, 'README.md'), 'utf8')).toContain('inspect_atlas');

    const store = new SmolCodeStore(':memory:', { seedDefaults: false });
    const saved = store.saveMcpServer({
      name: result.slug,
      transport: 'stdio',
      command: result.command,
      args: result.args,
      enabled: true,
      description: result.description,
      category: 'custom',
      sourcePath: result.serverScriptPath,
    });

    const mcp = new McpManager();
    cleanups.push(() => mcp.closeAll());

    const tools = await mcp.listTools(saved);
    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe('inspect_atlas');

    const callRes = await mcp.callTool(saved, 'inspect_atlas', { input: 'hero.json' });
    expect(callRes.isError).toBe(false);
    expect(callRes.output).toContain('[sprite-atlas-helper] processed: hero.json');

    store.close();
  });
});
