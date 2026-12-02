<div align="center">

<img src="./docs/assets/logo.png" width="112" height="112" alt="SmolCode Logo" />

<h1>SmolCode</h1>

<p>
  Local-first desktop coding agent built around an adaptive tool call pipeline for <code>4B–32B</code> local models and cloud APIs.
</p>

<p>
  <a href="https://github.com/Corodin1/SmolCode/releases"><img src="https://img.shields.io/badge/release-v0.1.0-4474d5?style=flat-square" alt="Release v0.1.0" /></a>
  <img src="https://img.shields.io/badge/tool%20system-SmolCode%20JSON%20%2B%20Codemode-1f2937?style=flat-square" alt="SmolCode JSON + Codemode" />
  <img src="https://img.shields.io/badge/inference-Ollama%20%C2%B7%20llama.cpp%20%C2%B7%207%20Cloud%20APIs-1f2937?style=flat-square" alt="Local and Cloud Inference" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-1f2937?style=flat-square" alt="Platform Windows x64" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1f2937?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#tool-call-system">Tool Call System</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#providers--routing">Providers</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="#quick-start">Quick Start</a>
</p>

<br />

<img src="./docs/screenshots/07-new-thread.png" alt="SmolCode New Thread interface in blackHole theme with centered composer" width="96%" />
<br />
<sub><em>SmolCode in the <b>blackHole</b> theme: New Thread workspace with mode, dual-model, and reasoning controls.</em></sub>

</div>

---

## Why SmolCode

Most coding agents assume a 200K-token cloud model with reliable native function calling. Against a local `4B–14B` quantized model (`Q4_K_M`), standard harnesses fail for three predictable reasons:

1. **Schema bloat:** Sending 30+ verbose JSON tool definitions and full-file reads exhausts `8K–32K` context windows and triggers CPU VRAM spill.
2. **Malformed tool payloads:** Smaller models emit literal newlines inside JSON strings, trailing commas, unclosed braces, XML/Markdown tool wrappers, or aliased parameter names. Rejecting those calls wastes turns and tokens.
3. **KV-cache invalidation:** Mutating system prompts (step counters, timestamps, or shifting prefixes) forces Ollama and `llama.cpp` to re-evaluate the entire prompt on every step.

SmolCode addresses all three in the tool call and context-packing layer.

---

## Tool Call System

SmolCode routes every turn through one of two execution engines—**SmolCode JSON** or **Codemode (TS SDK)**—controlled per workflow in **Settings → Models & Inference**.

| Mode | Selection Rule (`resolveEffectiveToolSystem`) | Execution Strategy |
| :--- | :--- | :--- |
| **Adaptive (Auto)** *(Default)* | `SmolCode JSON` for local models `< 27B` or non-tool-capable models; `Codemode` for `>= 27B` local models and cloud APIs | Balances schema compactness on small models with single-turn script batching on larger ones |
| **SmolCode JSON** | Explicit override | Intent-scoped JSON tools, single-pass JSON/tag recovery, and `line:hash\|` anchored edits |
| **Codemode (TS SDK)** | Explicit override | Exposes one `execute_code` tool backed by a sandboxed `node:vm` TypeScript runtime (`smolcode.*` SDK) |

### 1. Intent-Scoped Tool Schemas (`buildToolListForThread`)

Instead of dumping every tool schema on every turn:
- Infrequent mutating tools (`save_skill`, `delete_file`, `move_file`, `copy_file`, `generate_image`) and Swarm orchestration tools are omitted unless matched by prompt intent or attached `/skills`.
- For `<= 14.5B` local models (`isSmallLocalModelTier`), MCP tool injection is capped at `4` tools per server and `6` total.
- For `<= 9.5B` local models (`isCompactModelTier`), Zone A switches to compact system instructions and disables native thinking by default unless explicitly toggled.
- Plan Mode (`Shift+Tab`) restricts the tool list to read-only inspection (`list_dir`, `find_files`, `repo_search`, `read_symbol`, `read_range`, `read_skill`, `web_lookup`) plus `request_user_input` and `propose_plan`.

### 2. Single-Pass JSON Repair & Fallback Extraction

Malformed local-model outputs are normalized deterministically before hitting the dispatcher:

```text
Model Output (native tool_calls, <tool_call>, <function=...>, [TOOL_CALLS], or ```json)
  │
  ├─► repairJsonString()           escapes raw \n/\r/\t in strings, drops trailing commas, closes quotes/braces
  ├─► extractFallbackToolCalls()   parses inline XML/Mistral/fenced JSON from content (or thinking fallback)
  ├─► normalizeToolArguments()     maps aliases (path→filePath, cmd→command, old_text→oldText, L42:a7→42:a7)
  └─► stripCopiedHashlinePrefixes() removes accidental "42:a7| " prefixes copied from read slices
```

### 3. `line:hash|` Anchored Edits & Shrink-Guarded Tags

Every `read_range`, `read_symbol`, and `repo_search` result tags lines with a 2-character FNV-1a base36 content hash (`42:a7| <code>`):
- **`patch_hashline`:** Edits target `startAnchor` / `endAnchor` pairs (`replace_range`, `insert_after`, `insert_before`, `delete_range`). If line numbers shifted, `resolveAnchorLine` searches within `±15` lines for the matching hash.
- **Tag-based code blocks (`code-paste.ts`):** Models that struggle with JSON-escaped multi-line strings can emit `<file_write>`, `<replace_symbol>`, or `<replace_range>` blocks. Blocks containing placeholder omissions (`// ... existing code ...`) or shrinking an existing `> 40`-line file by more than `60%` are rejected before touching disk.

### 4. Codemode TS SDK (`execute_code`)

When `Codemode` is active, the model writes async TypeScript/JavaScript executed inside a `node:vm` sandbox (`codeGeneration: { strings: false, wasm: false }`) using `node:module`'s `stripTypeScriptTypes`:

```ts
const [policy, registry] = await smolcode.fs.batchRead([
  { filePath: 'electron/tools/adaptive-tool-policy.ts', startLine: 1, endLine: 80 },
  { filePath: 'electron/tools/tool-registry.ts', symbolName: 'buildToolListForThread' },
]);

await smolcode.fs.patchHashline('electron/tools/adaptive-tool-policy.ts', [
  { op: 'replace_range', startAnchor: '67:k2', content: '  if (paramsB !== null && paramsB >= 27) {' },
]);

return await smolcode.intel.diagnostics(['electron/tools/adaptive-tool-policy.ts']);
```

The `smolcode` SDK exposes `fs`, `intel` (`getCallers`, `diagnostics`), `shell`, `web`, `skills`, `plan`, `mcp`, `agent`, and `swarm`, enforcing the same Plan Mode read-only guards and approval policies as direct JSON tool calls.

### 5. KV-Cache-Locked Context Packer (`Zone A / Zone A2 / Zone B`)

To preserve prompt prefixes across steps `2..N` and follow-up turns:

| Zone | Contents | Mutability | Behavior |
| :--- | :--- | :--- | :--- |
| **Zone A** | System rules, `AGENTS.md`, skills catalog, Tree-Sitter + PageRank repo map, tool schemas (`SHA-256` hashed) | Immutable within a turn | Keeps Ollama (`slotId`), `llama.cpp` (`cache_prompt`), and cloud prompt caches aligned byte-for-byte |
| **Zone A2** | Prior conversation turns, approved plans, resolved Q&A | Append-only | Preserves prefix continuity across multi-turn sessions |
| **Zone B** | Active step tool outputs, 4-step epoch folding past `74%` soft budget, tail-anchored Working State | Tail-appended | Compacts older read slices without mutating Zone A |

---

## Screenshots

<p align="center">
  <img src="./docs/screenshots/01-main-thread.png" alt="SmolCode main workspace in blackHole theme showing repo_search, read_symbol, patch_hashline edits, and run_command" width="96%" />
  <br />
  <sub><em><b>SmolCode JSON Execution:</b> Expanded <code>repo_search</code>, <code>read_symbol</code>, line-anchored <code>patch_hashline</code> edits, and verification runs in a single thread.</em></sub>
</p>

<br />

<p align="center">
  <img src="./docs/screenshots/03-models-json-system.png" alt="Settings Models and Inference view in blackHole theme showing Tool Call System switcher and Hybrid Role Routing" width="96%" />
  <br />
  <sub><em><b>Tool Call System &amp; Hybrid Routing:</b> Switch between <b>Adaptive (Auto)</b>, <b>SmolCode JSON</b>, and <b>Codemode (TS SDK)</b>, configure 11 local and cloud providers, and assign Scout / Main / Verify roles.</em></sub>
</p>

<br />

<p align="center">
  <img src="./docs/screenshots/06-codemode-hud.png" alt="Codemode execute_code execution and Efficiency, Cache & VRAM HUD in blackHole theme" width="96%" />
  <br />
  <sub><em><b>Codemode (TS SDK) &amp; Efficiency HUD:</b> Single-turn <code>execute_code</code> batching alongside live KV/prompt cache hit rate, token savings (AST/Hash/Fold), and VRAM telemetry.</em></sub>
</p>

<br />

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/02-swarm-mission-control.png" alt="Swarm Mission Control side pane in blackHole theme" width="100%" />
      <p align="center"><sub><b>Swarm Mission Control:</b> Outcome thread groups, shared message board, worker token counts, and isolated Git worktree diff/merge controls.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/04-mcp-studio.png" alt="MCP Servers Studio in blackHole theme" width="100%" />
      <p align="center"><sub><b>MCP Servers Studio:</b> 9 starter templates (<code>context7</code>, <code>blender</code>, <code>figma</code>, <code>playwright</code>, <code>github</code>, etc.), <code>mcpServers</code> JSON import/export, and local server scaffolding.</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./docs/screenshots/05-terminal-workbench.png" alt="Integrated xterm.js terminal drawer in blackHole theme running SmolCode offline benchmark" width="96%" />
  <br />
  <sub><em><b>Integrated Terminal (<code>Ctrl+J</code>):</b> Embedded <code>xterm.js</code> + <code>node-pty</code> shell running the offline harness regression suite.</em></sub>
</p>

---

## Architecture

SmolCode is an Electron + React 19 desktop app backed by an agent orchestrator (`electron/agent/orchestrator.ts`) and local SQLite persistence (`~/.smolcode/smolcode.db`):

```mermaid
flowchart LR
    U["User Prompt + @Chips + /Skills"] --> S1

    subgraph S1["Prefetch & Indexing"]
        AST["Tree-Sitter AST + PageRank Map"]
        TRI["SQLite Trigram Index & TS Aliases"]
        SNAP["Content-Addressed Blob Snapshot"]
    end

    S1 --> ZA["Zone A: Immutable Prefix (SHA-256)"]
    ZA --> S2["Optional Fast Scout (Local 1.5B / Role Route)"]
    S2 --> S3

    subgraph S3["Tool Call Engine"]
        JSON["SmolCode JSON + Repair + line:hash"]
        CODE["Codemode TS SDK (execute_code)"]
        SWARM["Swarm Workers + Git Worktrees"]
    end

    S3 --> S4["Persistent TS Diagnostic Daemon & Verify"]
    S4 -->|"Pass or Rollback"| OUT["Verified Edits & Telemetry HUD"]
```

- **Git-free turn rollbacks (`~/.smolcode/blobs/`):** Each turn snapshots modified files as content-addressed blobs for diff previews and undo/redo without touching `git log` or stashes.
- **Persistent TypeScript diagnostic daemon:** Keeps an incremental TS program in memory for fast post-edit type checks after `patch_hashline`, `patch_file`, `create_file`, and `<file_write>`.
- **LoopGuard & read deduplication:** `TurnReadCache` coalesces overlapping `read_range` calls and `LoopGuard` intercepts stalling or repetitive tool call loops.
- **Swarm worktree isolation:** Parallel `coder` workers can run in temporary Git worktrees (`~/.smolcode/worktrees/`) with diff inspection and merge controls.
- **Desktop workspace tooling:** 23 theme presets (17 dark, 6 light; `blackHole` default), compact Mini Window (`Ctrl+Shift+M`), Whisper STT dictation, scheduled automations, and local image generation (`Ollama`, `stable-diffusion.cpp`, `ComfyUI`, `Automatic1111`).

---

## Providers & Routing

Run fully offline on local hardware, connect cloud APIs (keys encrypted via Electron `safeStorage`), or route `Scout`, `Main`, and `Verify` roles independently.

| Tier | Supported Providers | Notes |
| :--- | :--- | :--- |
| **Local** | **Ollama**, **llama.cpp**, **LM Studio**, **vLLM**, Custom OpenAI-compatible | `llama.cpp` KV slot + `cache_prompt`, Ollama pre-warming, adaptive `num_ctx` VRAM Spill Guard |
| **Cloud (BYOK)** | **Anthropic**, **DeepSeek**, **Gemini**, **Mistral AI**, **NVIDIA NIM**, **OpenAI**, **OpenRouter** | Provider prompt-cache telemetry (`cache_control` / cached tokens), reasoning streams, custom base URLs |

### Local Model Sizing

| Tier | Main Model | Fast Scout | Context | Target Hardware |
| :--- | :--- | :--- | :--- | :--- |
| **Compact (SmolCode JSON)** | `qwen3.5:9b` / `qwen2.5-coder:7b` | `qwen2.5-coder:1.5b` | `16K–32K` | 6–8 GB VRAM (or 16 GB RAM) |
| **Balanced (SmolCode JSON)** | `qwen2.5-coder:14b` | `qwen2.5-coder:1.5b` | `32K–64K` | 12–16 GB VRAM |
| **Heavy (Codemode TS SDK)** | `qwen2.5-coder:32b` | `qwen2.5-coder:3b` | `64K–128K` | 24 GB+ VRAM (or 32 GB+ RAM) |

---

## Benchmarks

SmolCode includes an A/B benchmark (`bench/runner.ts`) comparing the harness against a naive full-file, timestamp-mutating baseline, plus an offline deterministic regression check (`npm run bench -- --mock`):

```text
SmolCode Small-Model (4B-9B) Harness Offline Regression Benchmark (--mock)

  PASS  json-repair + alias + prefix-strip   Applied cleanly in 1 step
  PASS  Zone A cross-turn KV invariance      Turn2 KV rate=95%
  PASS  Adaptive num_ctx sizing              num_ctx=12288
  PASS  Total 2-turn harness overhead        1211ms
```

Run locally:

```bash
# Offline deterministic harness regression check (no GPU / Ollama required)
npm run bench -- --mock

# Live A/B comparison (Naive baseline vs. SmolCode) across 4 coding tasks
npm run bench -- --model qwen3.5:9b --fast-model qwen2.5-coder:1.5b
```

---

## Quick Start

### Windows x64 Binaries

Download from [GitHub Releases](https://github.com/Corodin1/SmolCode/releases):
- `SmolCode-Setup-0.1.0.exe` (NSIS installer)
- `SmolCode-Portable-0.1.0.exe` (portable executable)

### Run from Source

Requires [Node.js](https://nodejs.org) v20+ (or v22) and `npm`.

```bash
git clone https://github.com/Corodin1/SmolCode.git
cd SmolCode
npm install

# Optional: pull local Ollama models
ollama serve
ollama pull qwen3.5:9b
ollama pull qwen2.5-coder:1.5b

npm run dev
```

Build production Windows artifacts into `release/`:

```bash
npm run build
npm run dist
```

---

<details>
<summary><strong>Keyboard Shortcuts &amp; Repository Layout</strong></summary>

### Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + K` | Command Palette |
| `Ctrl + N` | New thread in active project |
| `Ctrl + B` | Toggle left sidebar |
| `Ctrl + J` | Toggle integrated `xterm.js` terminal drawer |
| `Ctrl + Shift + M` | Toggle compact Mini Window |
| `Shift + Tab` | Switch between Build and Plan mode |
| `Ctrl + ,` | Open Settings |
| `Ctrl + /` | Open Keyboard Shortcuts |
| `@` / `/` | Mention files/symbols or invoke slash skills |

### Project Structure

```text
SmolCode/
├── electron/
│   ├── agent/       # AgentOrchestrator, SwarmManager, SubagentManager, LoopGuard, fallback-parsers
│   ├── inference/   # InferenceRouter, CloudClient (7 APIs), LocalOpenAiClient
│   ├── intel/       # Zone A/A2/B ContextPacker, Tree-Sitter + PageRank, Hashline, TrigramIndex, TS Daemon
│   ├── mcp/         # Persistent McpManager (stdio/HTTP), 9 starter templates, local scaffolder
│   ├── ollama/      # OllamaClient + repairJsonString(), VRAM scheduler, effort profiles
│   ├── store/       # SQLite persistence, content-addressed SnapshotManager, safeStorage SecretsManager
│   └── tools/       # Adaptive tool policy, Codemode VM SDK, FS/Shell tools, ImageGen, Git worktrees, Skills
├── src/             # React 19 UI (ThreadView, SwarmMissionControl, McpView, SettingsView, TerminalDrawer)
├── bench/           # Live A/B harness benchmark & --mock regression runner
├── tests/           # 25 Vitest unit, integration, and jsdom UI test suites
└── scripts/         # Icon generator & Electron screenshot capture harness
```

</details>

---

## Development

```bash
npm run typecheck    # Typecheck main/preload and renderer TypeScript targets
npm run lint         # Run ESLint across the repository
npm test             # Run Vitest unit, integration, and UI suites
npm run build        # Build production Electron + Vite bundles
npm run screenshots  # Regenerate docs/screenshots/ via mock Electron preload
```

---

## License

[MIT License](LICENSE) &copy; 2026 SmolCode Contributors.
