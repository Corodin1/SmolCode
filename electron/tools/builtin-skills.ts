import type { SkillEntry } from '../../src/shared/types';

export const BUILTIN_SKILLS: SkillEntry[] = [
  {
    id: 'builtin-skill-creator',
    name: 'skill-creator',
    description:
      'Design and write reusable SmolCode SKILL.md workflows with crisp triggers, actionable steps, and optional references via save_skill.',
    sourcePath: 'builtin://skill-creator/SKILL.md',
    scope: 'builtin',
    tags: ['meta', 'workflow', 'skills'],
    content: `## Purpose
Create or refine reusable workspace or global skills so SmolCode becomes faster and more accurate on recurring tasks.

## When to Create a Skill
- The user explicitly asks to turn a workflow, convention, or prompt into a skill.
- You discovered non-obvious project conventions, build/test commands, or domain invariants that future turns should reuse.

## Authoring Rules
1. Pick a short lowercase kebab-case slug (e.g. \`api-error-conventions\`, \`prisma-migrations\`).
2. Write a trigger-rich 1-sentence \`description\` stating **when** the agent should load the skill.
3. Keep \`content\` structured and token-compact for local models:
   - **When to Use** (2-3 bullets)
   - **Key Files & Commands** (exact paths/scripts verified in the workspace)
   - **Step-by-Step Workflow** (imperative numbered steps referencing SmolCode tools like \`read_symbol\`, \`patch_hashline\`, \`run_command\`)
   - **Verification & Pitfalls** (what must pass before \`finish_turn\`)
4. Use \`scope: "repo"\` for project-specific skills (\`.smolcode/skills/<slug>/SKILL.md\`) and \`scope: "global"\` for cross-project engineering workflows (\`~/.smolcode/skills/<slug>/SKILL.md\`).
5. Put bulky schemas, checklists, or long examples inside \`companionFiles\` (e.g. \`references/checklist.md\`) so \`SKILL.md\` stays crisp and progressive disclosure saves context.
6. Call \`save_skill\` once ready, then summarize the saved skill path and how to invoke it with \`/<slug>\`.`,
  },
  {
    id: 'builtin-bug-triage',
    name: 'bug-triage',
    description:
      'Systematic root-cause isolation workflow: locate symbols, reproduce failure, apply minimal anchored fix, and verify.',
    sourcePath: 'builtin://bug-triage/SKILL.md',
    scope: 'builtin',
    tags: ['debugging', 'diagnostics'],
    content: `## Workflow
1. **Locate:** Use \`repo_search\` or \`find_files\` to pinpoint the failing symbol or error message.
2. **Inspect Anchors:** Read the exact function via \`read_symbol\` or bounded \`read_range\` (note \`line:hash|\` anchors).
3. **Reproduce:** Run the narrowest failing test or check via \`run_command\` before editing so you have a baseline failure signal.
4. **Root Cause:** Identify why the invariant broke (null/edge input, off-by-one, async race, stale cache, bad type assumption)—never mask symptoms.
5. **Minimal Fix:** Patch surgically with \`patch_hashline\` (preferred) or \`patch_file\`, keeping diff minimal.
6. **Verify:** Re-run the targeted test, typecheck/lint, and full relevant checks before \`finish_turn\`.`,
  },
  {
    id: 'builtin-test-authoring',
    name: 'test-authoring',
    description:
      'Write deterministic, isolated unit and integration tests (Vitest, pytest, Cargo) without network or global state leaks.',
    sourcePath: 'builtin://test-authoring/SKILL.md',
    scope: 'builtin',
    tags: ['testing', 'quality'],
    content: `## Principles
1. Inspect existing tests in the repo via \`find_files\` (\`*test*\` / \`*spec*\`) and \`read_range\` to match runner, assertion style, and cleanup helpers.
2. **Isolation:** Use temporary directories (\`mkdtempSync\` / \`tmp_path\`), in-memory DBs (\`:memory:\`), or local loopback mock HTTP/stdio servers; always clean up resources in \`afterEach\` / \`finally\`.
3. **Behavioral Coverage:** Assert real contracts—happy path, boundary/empty inputs, error/denial paths, and state transitions—not trivial mocks.
4. **Run & Confirm:** Execute the newly added test file directly via \`run_command\` and confirm 100% pass with zero warnings before \`finish_turn\`.`,
  },
  {
    id: 'builtin-code-review',
    name: 'code-review',
    description:
      'Audit modified files or subsystems for correctness, edge cases, security boundaries, concurrency bugs, and missing tests.',
    sourcePath: 'builtin://code-review/SKILL.md',
    scope: 'builtin',
    tags: ['review', 'security', 'audit'],
    content: `## Review Checklist
1. **Scope:** List target files with \`list_dir\` / \`find_files\` and inspect symbols with \`read_symbol\` / \`read_range\`.
2. **Correctness & Edge Cases:** Check boundary inputs, error handling, resource cleanup (timers, watchers, child processes, file handles), and async race conditions.
3. **Security & Sandboxing:** Verify workspace path confinement, command/URL validation, and approval policy enforcement.
4. **Performance & Context:** Flag blocking sync I/O on hot paths, unbounded caches, or duplicated logic.
5. **Actionable Output:** Report concrete findings with \`file:line\` references, severity, and minimal fix recommendations.`,
  },
  {
    id: 'builtin-grill-me',
    name: 'grill-me',
    description:
      'Relentlessly interview the user about a plan, architecture, or design decision using request_user_input until every branch of the decision tree is resolved.',
    sourcePath: 'builtin://grill-me/SKILL.md',
    scope: 'builtin',
    tags: ['planning', 'architecture', 'interview'],
    content: `## Purpose
Stress-test a plan, design, or requirement before writing code by walking down every unsettled branch of the decision tree until you and the user reach shared understanding.

## Rules
1. **Inspect Codebase First:** Before asking any question, use \`repo_search\`, \`find_files\`, \`read_symbol\`, or \`read_range\` to verify every fact you can derive from the codebase yourself. Never ask the user about file paths, existing symbols, or current architecture you can inspect directly.
2. **Use \`request_user_input\`:** Present focused rounds (1–3 high-signal questions via \`questions[]\`) rather than prose lists. Provide 2–4 concrete options per question, placing your recommended option first prefixed with \`(Recommended)\`.
3. **Resolving Branches:** Cover requirements, data/state flow, edge cases, failure/rollback semantics, UI states, and verification criteria—resolving dependencies one frontier at a time.
4. **Hold Execution Until Aligned:** Keep interviewing until all meaningful design decisions are resolved; summarize the agreed decisions clearly before proposing a plan or editing files.`,
  },
  {
    id: 'builtin-image-gen',
    name: 'image-gen',
    description:
      'Generate local images (illustrations, UI mockups, icons, sprites, wallpapers, photos) via generate_image using the best available local backend.',
    sourcePath: 'builtin://image-gen/SKILL.md',
    scope: 'builtin',
    tags: ['image', 'media', 'creative'],
    content: `## Purpose
Generate high-quality images locally with \`generate_image\` using SmolCode's active local backend (\`Ollama\`, \`stable-diffusion.cpp\`, \`ComfyUI\`, or \`Automatic1111\`).

## Workflow
1. **Craft a Vivid Prompt:** Expand short user requests into a clear, descriptive prompt specifying subject, composition, lighting, medium/style, color palette, and framing. Keep \`negativePrompt\` concise (e.g. \`blurry, low quality, distorted, watermark\`) when helpful.
2. **Pick Dimensions:** Match the aspect ratio to the goal (\`1024x1024\` square default, \`1024x576\` landscape/banner/wallpaper, \`576x1024\` portrait/mobile, or \`768x768\`/\`512x512\` for fast drafts or icons).
3. **Generate:** Call \`generate_image\` once with the refined prompt. If the user asked to save an asset into the repository (e.g. \`public/hero.png\` or \`assets/logo.png\`), pass \`saveToRelPath\`.
4. **Report Cleanly:** Once \`generate_image\` succeeds, do NOT paste base64 or markdown \`![]()\` links—SmolCode renders the generated image card inline automatically. Summarize the prompt/style used, backend, and saved workspace path (if any) before \`finish_turn\`.
5. **If No Backend Is Ready:** Relay the exact diagnostic from \`generate_image\` clearly so the user can pull an Ollama image model (\`ollama pull x/flux2-klein\` or \`x/z-image-turbo\`) or configure \`sd-cli\` / ComfyUI / A1111 in Settings → Models & Inference.`,
  },
  {
    id: 'builtin-swarm',
    name: 'swarm',
    description:
      'Orchestrate an Antigravity-style multi-agent swarm with outcome threads, a shared message board, isolated worktree coders, and live Mission Control tracking.',
    sourcePath: 'builtin://swarm/SKILL.md',
    scope: 'builtin',
    tags: ['swarm', 'subagents', 'parallel', 'orchestration'],
    content: `## Purpose
Coordinate specialized parallel workers using SmolCode's Antigravity-style Swarm runtime and Mission Control pane.

## Swarm Protocol
1. **Initialize Overview (\`swarm_init\`):** Before spawning workers, call \`swarm_init\` with:
   - \`title\`: short swarm name (3–6 words)
   - \`goalTitle\`: 4–8 word goal headline
   - \`goalLine\`: concise 1-sentence objective (<= 14 words)
   - \`threads\`: 1–6 outcome-based workstreams (\`{ id, title, goal, workerNames }\`) grouped by deliverable, never just by role.
2. **Spawn Bounded Workers (\`swarm_spawn_worker\`):**
   - Pick lowercase worker names (\`auditor\`, \`api-coder\`, \`ui-polish\`, \`verifier\`) or pass \`tasks[]\` to shard homogeneous slices (\`<name>-1\`..\`<name>-n\`).
   - Always pass \`seedFiles[]\` (up to 4 workspace-relative file paths) when you already know the target files so workers skip redundant search steps.
   - Use \`workspace: "worktree"\` for \`coder\` workers that edit files concurrently so their diffs stay isolated for user review/merge.
   - Use \`workspace: "shared"\` for read-only \`scout\`, \`researcher\`, \`reviewer\`, and \`verifier\` workers.
   - Write self-contained \`brief\`s specifying exact file ownership, constraints, and what "done" looks like—workers run under strict step/token budgets with persistent Working Memory.
3. **Coordinate & Wake on the Shared Board (\`swarm_post_message\`):**
   - Direct follow-ups with \`to: "@<worker-name>"\` (wakes a finished worker with its preserved Working Memory) or \`to: "@all"\`. Avoid redundant status chatter.
4. **Wait, Verify & Synthesize (\`swarm_wait\`):**
   - Call \`swarm_wait\` once to collect concise structured results when parallel branches finish.
   - Review worker summaries and worktree modified files, run final verification if needed, and summarize ready-to-merge worktrees cleanly before \`finish_turn\`.`,
  },
  {
    id: 'builtin-emil-design-eng',
    name: 'emil-design-eng',
    description:
      "Emil Kowalski's design engineering philosophy for UI polish, component craft, animation decisions, springs, CSS transforms, and accessibility.",
    sourcePath: 'builtin://emil-design-eng/SKILL.md',
    scope: 'builtin',
    tags: ['ui', 'design', 'animation', 'polish', 'css'],
    content: `# Design Engineering (Emil Kowalski)

## Initial Response vs Task Execution
- If invoked alone without a specific UI task or question, reply only with:
  > I'm ready to help you build interfaces that feel right, my knowledge comes from Emil Kowalski's design engineering philosophy.
- Otherwise, apply these principles directly to the requested UI work.

## Core Philosophy
- **Taste is trained:** Study why great interfaces feel right—reverse-engineer animations and interactions.
- **Unseen details compound:** Invisible correctness (origin-aware popovers, press scale, hover media queries, edge-case handling) creates software users love.
- **Beauty is leverage:** Good defaults and crisp motion differentiate software.

## Review Format (Required When Reviewing UI Code)
Always output a single markdown table with exact columns—never a list of "Before:" / "After:" lines:

| Before | After | Why |
| --- | --- | --- |
| \`transition: all 300ms\` | \`transition: transform 200ms ease-out\` | Specify exact properties; avoid \`all\` |
| \`transform: scale(0)\` | \`transform: scale(0.95); opacity: 0\` | Nothing in the real world appears from nothing |
| \`ease-in\` on dropdown | \`ease-out\` with custom curve | \`ease-in\` feels sluggish; \`ease-out\` gives instant feedback |
| No \`:active\` state on button | \`transform: scale(0.97)\` on \`:active\` | Buttons must feel responsive to press |
| \`transform-origin: center\` on popover | \`transform-origin: var(--transform-origin)\` | Popovers scale from their trigger (modals stay centered) |

## Animation Decision Framework
1. **Should it animate at all?**
   - **100+ times/day** (keyboard shortcuts, command palette): **No animation. Ever.**
   - **Tens of times/day** (hover effects, list navigation): Remove or drastically reduce.
   - **Occasional** (modals, drawers, toasts): Standard animation (\`<= 300ms\`).
   - **Rare/first-time** (onboarding, celebrations): Can add delight.
2. **What is the purpose?** Spatial consistency, state indication, explanation, tactile feedback, or preventing jarring layout/visibility jumps. Never animate just "because it looks cool" on frequent actions.
3. **Easing curves (custom over weak defaults):**
   - Entering/exiting: \`cubic-bezier(0.23, 1, 0.32, 1)\` (\`--ease-out\`)
   - On-screen movement/morph: \`cubic-bezier(0.77, 0, 0.175, 1)\` (\`--ease-in-out\`)
   - iOS-like drawers: \`cubic-bezier(0.32, 0.72, 0, 1)\` (\`--ease-drawer\`)
   - Hover/color changes: \`ease\`; constant motion: \`linear\`. **Never use \`ease-in\` for UI interactions.**
4. **Durations & perceived speed:** Button press \`100–160ms\`, tooltips/small popovers \`125–200ms\`, dropdowns/selects \`150–250ms\`, modals/drawers \`200–500ms\`. Keep UI transitions \`<= 300ms\`. Use **asymmetric timing** (slow deliberate press like \`2s linear\`, fast snappy release \`200ms ease-out\`).

## Component, Transform & Spring Craft
- **Tactile press:** Add \`transition: transform 160ms ease-out\` + \`:active { transform: scale(0.97) }\` (subtle \`0.95–0.98\`).
- **Natural enter/exit:** Never animate from \`scale(0)\`; start from \`scale(0.95); opacity: 0\`. Popovers use trigger \`transform-origin\`; modals stay centered.
- **Instant subsequent tooltips:** Initial tooltip delays before opening; adjacent tooltips open with \`transition-duration: 0ms\` while one is already open.
- **Transitions over keyframes:** Use CSS transitions (or \`@starting-style\`) so rapid toggles interrupt and retarget smoothly instead of restarting from zero.
- **Springs:** Prefer \`{ type: "spring", duration: 0.5, bounce: 0.2 }\` (or subtle bounce \`0.1–0.3\`) for momentum/interruptible drag gestures.
- **Transforms & \`clip-path\`:** Use percentage \`translateY(100%)\` relative to own size; mask crossfades with subtle \`filter: blur(2px)\`; use \`clip-path: inset(...)\` for seamless tab highlight clips, hold-to-delete overlays, scroll reveals, and comparison sliders.
- **Gestures:** Support velocity-based dismissal (\`velocity > 0.11\`), boundary damping/friction, pointer capture, and multi-touch guards.
- **Staggers:** Keep stagger delays short (\`30–80ms\` per item) and purely decorative—never block interaction.

## Performance & Accessibility Rules
- **Animate only \`transform\` and \`opacity\`** (GPU-composited; never animate \`width\`, \`height\`, \`padding\`, or \`margin\`).
- **Avoid animating inherited CSS variables on parent containers** (update \`transform\` directly on the target element).
- **Framer Motion caveat:** Use \`animate={{ transform: "translateX(100px)" }}\` instead of shorthand \`x\`/\`y\` for GPU acceleration under load; prefer CSS animations/WAAPI over rAF when the main thread is busy.
- **\`prefers-reduced-motion: reduce\`:** Replace transform/position motion with gentle opacity fades (\`0.2s ease\`) rather than stripping comprehension.
- **Touch hover parity:** Wrap hover transforms in \`@media (hover: hover) and (pointer: fine)\` so touch taps don't get stuck in hover states.`,
  },
];
