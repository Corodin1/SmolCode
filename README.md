<div align="center">

<img src="./docs/assets/logo.png" width="132" height="132" alt="SmolCode Logo" />

<h1>SmolCode</h1>

<p>
  <strong>The desktop coding agent powered by the SmolCode JSON System—engineered to make 4B–14B local models code with frontier-grade precision, zero wasted turns, and 90%+ KV-cache hits.</strong>
</p>

<p>
  <a href="https://github.com/Corodin1/SmolCode/releases"><img src="https://img.shields.io/badge/release-v0.1.0-7C3AED?style=flat-square" alt="Release v0.1.0" /></a>
  <img src="https://img.shields.io/badge/tool%20engine-SmolCode%20JSON%20%2B%20Codemode-2563EB?style=flat-square" alt="SmolCode JSON + Codemode" />
  <img src="https://img.shields.io/badge/inference-Ollama%20%C2%B7%20llama.cpp%20%C2%B7%206%20Cloud%20APIs-059669?style=flat-square" alt="Local and Cloud Inference" />
  <img src="https://img.shields.io/badge/platform-Windows%20x64-4F46E5?style=flat-square" alt="Platform Windows x64" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-10B981?style=flat-square" alt="MIT License" /></a>
</p>

<p>
  <a href="#-the-smolcode-json-revolution">The SmolCode JSON Revolution</a> •
  <a href="#-screenshots">Screenshots</a> •
  <a href="#%EF%B8%8F-architecture">Architecture</a> •
  <a href="#-hybrid-inference--providers">Providers</a> •
  <a href="#-benchmarks">Benchmarks</a> •
  <a href="#-quick-start">Quick Start</a>
</p>

<br />

<img src="./docs/screenshots/01-main-thread.png" alt="SmolCode workspace thread showing patch_hashline edits, structured plan, Swarm summary card, and composer" width="96%" />
<br />
<sub><em>Main workspace thread in <b>Antigravity Void</b>: line-anchored <code>patch_hashline</code> edits, structured plan tracking, multi-agent Swarm summary, and dual-model composer.</em></sub>

</div>

---

## Why SmolCode Exists

Most AI coding agents are built for massive 200K-token cloud APIs and treat local models like second-class citizens. When you run a standard agent against a local `4B–14B` quantized model (`Q4_K_M`), three things break immediately:

1. **Tool Schema Bloat:** Dumping 30–50 verbose JSON tool schemas and full file contents blows past `8K–32K` local context windows and triggers slow CPU VRAM spill.
2. **Broken JSON & Failed Turns:** Small local models emit unescaped newlines inside JSON strings, trailing commas, truncated braces, or wrong parameter names—causing naive harnesses to error out and burn thousands of tokens retrying.
3. **KV-Cache Thrashing:** Mutating system prompts (step counters, timestamps, or shifting context prefixes) invalidates Ollama and `llama.cpp` KV caches on every step, crushing tokens-per-second.

**SmolCode solves all three at the protocol level with the SmolCode JSON System.**

---

## ⚡ The SmolCode JSON Revolution

Instead of forcing small models to mimic giant cloud agents—or abandoning cloud power when you want it—SmolCode introduces an **adaptive, self-healing JSON execution layer** designed around byte-level KV-cache stability and deterministic recovery.

### 1. Intent-Scoped Compact JSON Schemas (`Adaptive` · `SmolCode JSON`)
`buildToolListForThread` dynamically scopes JSON tool definitions to the thread's mode and prompt intent:
- Specialized tools (`save_skill`, `delete_file`, `move_file`, `copy_file`, `generate_image`, and Swarm orchestration) are omitted unless triggered by the prompt or attached `/skills`.
- On `<= 14.5B` local models, MCP tool injection is automatically capped (`4` tools/server, `6` total) and system rules collapse into a compact tier (`<= 9.5B`) so the model spends its context on your code—not schema boilerplate.

### 2. State-Machine JSON Repair & Multi-Format Recovery
Small models fail in predictable ways. Rather than rejecting malformed payloads, `repairJsonString`, `repairAndParseToolArgs`, `extractFallbackToolCalls`, and `normalizeToolArguments` deterministically salvage tool calls **in a single pass**:

```text
  Small-Model Output (Broken JSON / Mixed Tags / Aliased Keys)
    {"path":"src/pricing.mjs","edits":[{"op":"replace_range",
      "startAnchor":"L2:k4","content":"2:k4| return total + tax;\n",}]}
                                  │
                                  ▼  1-Pass Deterministic Normalization
    • repairJsonString()           → escapes raw \n/\t, strips trailing commas, closes braces
    • extractFallbackToolCalls()   → recovers <tool_call>, <function=x>, [TOOL_CALLS], ```json
    • normalizeToolArguments()     → maps path→filePath, cmd→command, old_text→oldText, L2:k4→2:k4
    • stripCopiedHashlinePrefixes()→ strips accidental "2:k4| " prefixes from patched content
                                  │
                                  ▼
                 Clean 1-Step Execution (0 Wasted Retry Turns)
```

### 3. `line:hash|` Content-Anchored Edits & Shrink-Guarded Tags
Every file read (`read_range`, `read_symbol`, `repo_search`) returns compact FNV-1a content-hashed line anchors (`42:a7| <code>`):
- **`patch_hashline`:** Targets exact `line:hash` anchors with automatic **±15-line drift resolution** if neighboring lines shifted.
- **Zero-Placeholder Tag Blocks:** For multi-line rewrites or new files where JSON string escaping trips up smaller models, SmolCode accepts `<file_write>`, `<replace_symbol>`, and `<replace_range>` blocks—while automatically rejecting placeholder omissions (`// ... existing code ...`) and accidental `> 60%` file-shrink deletions.

### 4. KV-Cache-Locked 3-Zone Context Packer (`Zone A / Zone A2 / Zone B`)
SmolCode separates prompt memory into immutable and append-only zones so Ollama (`slotId` / `promptCacheKey`), `llama.cpp` (`cache_prompt`), Anthropic (`cache_control`), DeepSeek, OpenAI, and Gemini reuse prompt prefixes at **90%+ hit rates**:

| Zone | Contents | Mutability | Why It Matters |
| :--- | :--- | :--- | :--- |
| **Zone A** | System rules, `AGENTS.md`, skills catalog, PageRank-ranked `web-tree-sitter` AST repo skeleton, deterministic JSON tool schemas (`SHA-256` hashed) | **Immutable** within & across turns | Guarantees byte-for-byte KV prefix matches across steps `2..N` and follow-up turns |
| **Zone A2** | Prior conversation turns, approved plans, and resolved user Q&A | **Append-only** | Preserves cross-turn prefix continuity without re-evaluating history |
| **Zone B** | Active step tool outputs, 4-step epoch folding past `74%` soft budget, and **tail-anchored Working State** | **Tail-appended** | Keeps working memory fresh at the end of context without ever invalidating Zone A |

### 5. Dual-Engine Synergy: `SmolCode JSON` ↔ `Codemode (TS SDK)`
In **Settings → Models & Inference**, you control the execution engine per workflow:

| Mode | Best For | How It Works |
| :--- | :--- | :--- |
| **`Adaptive (Auto)`** *(Default)* | Mixed local & cloud setups | Automatically selects **SmolCode JSON** for `< 27B` local models & non-tool-capable models, and **Codemode TS SDK** for `>= 27B` local and Frontier Cloud models. |
| **`SmolCode JSON`** | `4B–32B` local models (`Ollama`, `llama.cpp`) | Tight intent-scoped JSON tools, deterministic JSON repair, `line:hash|` patches, and `<file_write>` / `<replace_symbol>` tags. |
| **`Codemode (TS SDK)`** | Frontier cloud & large local models (`>= 27B`) | Exposes a sandboxed `node:vm` TypeScript runtime (`execute_code`) with the `smolcode.*` SDK (`fs`, `intel`, `swarm`, `shell`, `mcp`, `skills`, `web`) to batch multi-step workflows in a single turn. |

---

## 📸 Screenshots

<p align="center">
  <img src="./docs/screenshots/03-models-json-system.png" alt="Models and Inference settings showing 10 providers, Tool Call System switcher, and Hybrid Role Routing" width="96%" />
  <br />
  <sub><em><b>Tool Call System & Hybrid Routing:</b> Switch between <b>Adaptive (Auto)</b>, <b>SmolCode JSON</b>, and <b>Codemode (TS SDK)</b> across 10 local & cloud providers, with per-role Scout / Main / Verify routing.</em></sub>
</p>

<br />

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/02-swarm-mission-control.png" alt="Swarm Mission Control side pane with outcome threads and isolated Git worktree merge controls" width="100%" />
      <p align="center"><sub><b>Antigravity Swarm Mission Control:</b> Outcome thread groups, shared message board, worker token telemetry, and 1-click isolated Git worktree diff/merge.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/04-mcp-studio.png" alt="MCP Servers Studio with starter integrations and JSON config tools" width="100%" />
      <p align="center"><sub><b>MCP Servers Studio:</b> 9 pre-wired starter servers (<code>context7</code>, <code>blender</code>, <code>figma</code>, <code>playwright</code>, <code>github</code>…), drop-in <code>mcpServers</code> JSON import/export, and local server scaffolding.</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="./docs/screenshots/05-terminal-workbench.png" alt="Integrated xterm.js terminal drawer running SmolCode offline JSON repair and KV invariance benchmarks" width="96%" />
  <br />
  <sub><em><b>Integrated <code>xterm.js</code> + <code>node-pty</code> Terminal (<code>Ctrl+J</code>):</b> Run tests, benchmarks, or send terminal selections straight back to the composer.</em></sub>
</p>

---

## 🏗️ Architecture

SmolCode runs as a local-first Electron + React 19 desktop application backed by a **4-stage orchestrator** (`electron/agent/orchestrator.ts`) and local SQLite persistence (`~/.smolcode/smolcode.db`):

```mermaid
flowchart LR
    U["User Prompt + @Chips + /Skills"] --> S1

    subgraph S1["Stage 1: Zero-Token Prefetch"]
        AST["Tree-Sitter AST + PageRank Map"]
        TRI["SQLite Trigram Index & TS Aliases"]
        SNAP["Git-Free Blob Snapshot"]
    end

    S1 --> ZA["Zone A: KV-Cache-Locked Prefix (SHA-256)"]
    ZA --> S2["Stage 2: Fast Scout (Local 1.5B / Role Route)"]
    S2 --> S3

    subgraph S3["Stage 3: Dual-Engine Execution"]
        JSON["SmolCode JSON + Repair + line:hash"]
        CODE["Codemode TS SDK (execute_code)"]
        SWARM["Swarm Workers + Git Worktrees"]
    end

    S3 --> S4["Stage 4: Persistent TS Diagnostic Daemon & Verify Gate"]
    S4 -->|"Pass or Rollback"| OUT["Verified Edits & Telemetry HUD"]
```

- **Git-Free Turn Rollbacks (`~/.smolcode/blobs/`):** Every turn snapshots touched files into content-addressed blobs so you can preview diffs and undo or redo any turn cleanly—even in non-Git folders—without polluting `git log` or stashes.
- **Persistent TypeScript Diagnostic Daemon:** Keeps an incremental TS program warm in memory for instant post-edit type checks across `patch_hashline`, `create_file`, and `<file_write>` edits.
- **LoopGuard & Read Deduplication:** `TurnReadCache` coalesces overlapping `read_range` requests and `LoopGuard` catches stalling or repetitive tool loops before they burn your context budget.

---

## 🔌 Hybrid Inference & Providers

Run **100% offline** on your own GPU, connect **cloud frontier APIs** (keys encrypted at rest via Electron `safeStorage`), or **mix them per role** (`Scout → Main → Verify`):

| Tier | Supported Providers | Highlights |
| :--- | :--- | :--- |
| **Local Engines** | **Ollama**, **llama.cpp**, **LM Studio**, **vLLM**, Custom OpenAI-compatible | `llama.cpp` KV slot + `cache_prompt`, Ollama model pre-warming, VRAM Spill Guard (`adaptiveNumCtx`) |
| **Cloud APIs (BYOK)** | **Anthropic**, **OpenAI**, **Gemini**, **DeepSeek**, **Mistral AI**, **OpenRouter** | Provider-reported prompt cache telemetry (`cache_control` / cached input tokens), reasoning streams, custom gateway URLs |

### Hardware & Local Model Guide

| Tier | Primary Model | Fast Scout Model | Context | Hardware Target | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Ultra-Light (JSON)** | `qwen3.5:9b` / `qwen2.5-coder:7b` | `qwen2.5-coder:1.5b` | `16K–32K` | 6–8 GB VRAM (or 16 GB RAM) | Fast fixes, single-file edits, unit tests |
| **Balanced** | `qwen2.5-coder:14b` | `qwen2.5-coder:1.5b` | `32K–64K` | 12–16 GB VRAM | Multi-file refactors, Swarm verification |
| **Heavy / Codemode** | `qwen2.5-coder:32b` / `deepseek-r1:14b` | `qwen2.5-coder:3b` | `64K–128K` | 24 GB+ VRAM (or 32 GB+ RAM) | Complex architecture, batched `execute_code` scripts |

> **VRAM Stage Scheduling:** Pick **Stage-Batched**, **Pin Fast Model to CPU RAM (`num_gpu: 0`)**, or **Strict Role Split** in Settings, and let **Adaptive `num_ctx` & VRAM Spill Guard** prevent silent CPU layer offloading.

---

## ✨ Full Desktop Capabilities

- **Antigravity-Style Multi-Agent Swarms (`/swarm`):** Coordinate `scout`, `researcher`, `coder`, `verifier`, and `reviewer` workers across outcome-grouped threads, a shared `@mention` board, and **isolated Git worktrees** (`~/.smolcode/worktrees/`) with interactive diff review and 1-click merge.
- **MCP Studio & Drop-In JSON Interop:** Persistent `stdio` and Streamable HTTP pooling, one-click `{ "mcpServers": { ... } }` JSON import/export (compatible with Claude Desktop, Cursor, and VS Code), 9 starter templates (`blender`, `artcraft`, `figma`, `canva`, `context7`, `playwright`, `github`, `sequential-thinking`, `memory`), and autonomous local Node.js MCP server scaffolding in `.smolcode/mcp/`.
- **Skills Ecosystem (`SKILL.md`):** Discovers project and global skills from `.smolcode/skills/`, `.agents/skills/`, `.codex/skills/`, and `~/.smolcode/skills/`, plus built-in `/skill-creator`, `/bug-triage`, `/test-authoring`, `/code-review`, `/grill-me`, `/image-gen`, `/swarm`, and `/emil-design-eng`.
- **Build & Plan Modes (`Shift+Tab`):** Switch between **Build Mode** for active code edits and **Plan Mode** for read-only architectural exploration with interactive multi-question interviews (`request_user_input`) and one-click plan approval.
- **21 Theme Presets & Appearance Studio:** 15 dark and 6 light themes (including `Antigravity Void`, `Obsidian`, `Claude Dark`, `Tokyo Night`, `Catppuccin Mocha`, `Nord`, `Dracula`, `Warm Paper`), 8 accent colors, frosted glass controls, and compact pop-out Mini Mode (`Ctrl+Shift+M`).
- **Local Image Generation, Voice & Automations:** Generate assets offline via `Ollama` (`x/flux2-klein`, `x/z-image-turbo`), bundled `stable-diffusion.cpp`, `ComfyUI`, or `Automatic1111`; dictate prompts via Whisper STT; schedule recurring workspace automations.

---

## 📊 Benchmarks

SmolCode includes an A/B harness benchmark (`bench/runner.ts`) comparing the **SmolCode JSON** pipeline against a naive full-file, timestamp-mutating baseline—plus an offline deterministic regression suite (`npm run bench -- --mock`):

```text
SmolCode Small-Model (4B-9B) Harness Offline Regression Benchmark (--mock)

┌─────────┬──────────────────────────────────────┬────────┬─────────────────────────────┐
│ (index) │ Check                                │ Result │ Detail                      │
├─────────┼──────────────────────────────────────┼────────┼─────────────────────────────┤
│ 0       │ 'json-repair + alias + prefix-strip' │ 'PASS' │ 'Applied cleanly in 1 step' │
│ 1       │ 'Zone A cross-turn KV invariance'    │ 'PASS' │ 'Turn2 KV rate=95%'         │
│ 2       │ 'Adaptive num_ctx sizing'            │ 'PASS' │ 'num_ctx=12288'             │
│ 3       │ 'Total 2-turn harness overhead'      │ 'PASS' │ '1211ms'                    │
└─────────┴──────────────────────────────────────┴────────┴─────────────────────────────┘
```

Run the benchmarks locally against your own Ollama models:

```bash
# Offline deterministic harness regression check (no GPU / Ollama required)
npm run bench -- --mock

# Live A/B comparison (Naive baseline vs. SmolCode) across 4 multi-file coding tasks
npm run bench -- --model qwen3.5:9b --fast-model qwen2.5-coder:1.5b
```

---

## 🚀 Quick Start

### Option A: Pre-Built Windows Binaries (x64)

Download from [GitHub Releases](https://github.com/Corodin1/SmolCode/releases):
- **Installer:** `SmolCode-Setup-0.1.0.exe` (NSIS installer with Desktop & Start Menu shortcuts)
- **Portable:** `SmolCode-Portable-0.1.0.exe` (single-file executable, zero install)

### Option B: Run from Source

**Prerequisites:** [Node.js](https://nodejs.org) v20+ (or v22), `npm`, and optionally [Ollama](https://ollama.com) (or any supported local/cloud provider).

```bash
# 1. Clone and install dependencies
git clone https://github.com/Corodin1/SmolCode.git
cd SmolCode
npm install

# 2. (Optional) Pull recommended local models
ollama serve
ollama pull qwen3.5:9b
ollama pull qwen2.5-coder:1.5b

# 3. Launch SmolCode in development mode
npm run dev
```

To build production installers locally into `release/`:

```bash
npm run build
npm run dist
```

---

<details>
<summary><strong>⌨️ Keyboard Shortcuts &amp; Repository Layout</strong></summary>

### Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + K` | Open Command Palette |
| `Ctrl + N` | New thread in active project |
| `Ctrl + B` | Toggle left sidebar |
| `Ctrl + J` | Toggle integrated `xterm.js` terminal drawer |
| `Ctrl + Shift + M` | Toggle compact pop-out Mini Window |
| `Shift + Tab` | Switch between Build and Plan mode |
| `Ctrl + ,` | Open Settings |
| `Ctrl + /` | Open Keyboard Shortcuts |
| `@` / `/` | Mention files/symbols or invoke slash skills |

### Project Structure

```text
📦 SmolCode
┣ 📂 electron
┃ ┣ 📂 agent        # 4-stage AgentOrchestrator, SwarmManager, SubagentManager, LoopGuard, JSON fallback parsers
┃ ┣ 📂 inference    # Hybrid InferenceRouter, CloudClient (6 APIs), LocalOpenAiClient (llama.cpp/LM Studio/vLLM)
┃ ┣ 📂 intel        # Zone A/A2/B ContextPacker, Tree-Sitter AST + PageRank, Hashline, TrigramIndex, TS Daemon
┃ ┣ 📂 mcp          # Persistent McpManager (stdio/HTTP), 9 default templates, local MCP scaffolder
┃ ┣ 📂 ollama       # OllamaClient + state-machine repairJsonString(), VRAM scheduler, effort profiles
┃ ┣ 📂 store        # SQLite persistence (v8), content-addressed Blob Snapshots, safeStorage SecretsManager
┃ ┗ 📂 tools        # Adaptive tool policy, Codemode VM SDK, FS/Shell tools, ImageGen, Git worktrees, Skills
┣ 📂 src            # React 19 UI (ThreadView, SwarmMissionControl, McpView, SettingsView, TerminalDrawer, 21 themes)
┣ 📂 bench          # Live A/B harness benchmark & --mock regression runner
┣ 📂 tests          # 23 Vitest unit, integration, and jsdom UI test suites
┗ 📂 scripts        # Build icon generator & Electron screenshot capture harness
```

</details>

---

## 🛠️ Development

```bash
npm run typecheck    # Typecheck Node (main/preload) and Web (React) targets
npm run lint         # Run ESLint across the repository
npm test             # Run Vitest unit, integration, and UI suites
npm run build        # Build production Electron + Vite bundles
npm run screenshots  # Regenerate docs/screenshots/ via mock Electron preload
```

---

## 📄 License

[MIT License](LICENSE) &copy; 2026 SmolCode Contributors.
