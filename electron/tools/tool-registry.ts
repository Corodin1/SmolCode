import type { InteractionMode, McpServerConfig, ToolSystemMode } from '../../src/shared/types';
import type { OllamaToolDef } from '../ollama/client';
import { EXECUTE_CODE_TOOL } from './codemode-executor';

export const CORE_READ_ONLY_TOOLS: OllamaToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: 'List directory tree entries inside the workspace up to maxDepth (default 2).',
      parameters: {
        type: 'object',
        properties: {
          dirPath: { type: 'string' },
          maxDepth: { type: 'integer' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_files',
      description: 'Find files by glob or filename pattern across code, config, and asset files.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          pathPrefix: { type: 'string' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'repo_search',
      description: 'Search indexed code/text files and symbols by pattern. Returns file:line:hash| hits.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          pathPrefix: { type: 'string' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_symbol',
      description: 'Read AST symbol body with line:hash| anchors.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          symbolName: { type: 'string' },
        },
        required: ['filePath', 'symbolName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_range',
      description: 'Read bounded line slice (max 180 lines) with line:hash| anchors.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          startLine: { type: 'integer' },
          endLine: { type: 'integer' },
        },
        required: ['filePath', 'startLine', 'endLine'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_skill',
      description:
        'Load full SKILL.md instructions (or a companion reference/script file) for a skill listed in Available Skills.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          referencePath: { type: 'string' },
        },
        required: ['name'],
      },
    },
  },
];

export const WEB_LOOKUP_TOOL: OllamaToolDef = {
  type: 'function',
  function: {
    name: 'web_lookup',
    description: 'Look up external documentation, library APIs, or web pages via Obscura (pass url or query).',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        query: { type: 'string' },
      },
    },
  },
};

export const READ_ONLY_TOOLS: OllamaToolDef[] = [
  ...CORE_READ_ONLY_TOOLS,
  WEB_LOOKUP_TOOL,
];

export const READ_ONLY_TOOL_NAMES = new Set(
  READ_ONLY_TOOLS.map((t) => t.function.name),
);

export const MUTATING_TOOLS: OllamaToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'patch_hashline',
      description:
        'Apply line:hash anchored edits (e.g. startAnchor "42:a7" from read_range/read_symbol); auto-checks syntax. For multi-line edits or full files, prefer <file_write>, <replace_symbol>, or <replace_range> tags.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          edits: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                op: {
                  type: 'string',
                  enum: ['replace_range', 'insert_after', 'insert_before', 'delete_range'],
                },
                startAnchor: {
                  type: 'string',
                  description: 'Required "<line>:<2charHash>" anchor from read_range/read_symbol, e.g. "42:a7".',
                },
                endAnchor: {
                  type: 'string',
                  description: 'Optional inclusive end "<line>:<2charHash>" anchor, e.g. "48:f2".',
                },
                content: {
                  type: 'string',
                  description: 'Replacement or inserted code lines (omit for delete_range).',
                },
              },
              required: ['op', 'startAnchor'],
            },
          },
        },
        required: ['filePath', 'edits'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'patch_file',
      description: 'Replace short unique oldText with newText in a file (indent-tolerant); auto-checks syntax.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          oldText: { type: 'string', description: 'Exact existing lines to replace.' },
          newText: { type: 'string', description: 'Replacement lines.' },
        },
        required: ['filePath', 'oldText', 'newText'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_file',
      description: 'Create new file and check syntax.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['filePath', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Delete a file inside the active workspace.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
        },
        required: ['filePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'move_file',
      description: 'Move or rename a file inside the active workspace.',
      parameters: {
        type: 'object',
        properties: {
          fromPath: { type: 'string' },
          toPath: { type: 'string' },
          overwrite: { type: 'boolean' },
        },
        required: ['fromPath', 'toPath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'copy_file',
      description: 'Copy and paste a file or directory inside the active workspace.',
      parameters: {
        type: 'object',
        properties: {
          fromPath: { type: 'string' },
          toPath: { type: 'string' },
          overwrite: { type: 'boolean' },
        },
        required: ['fromPath', 'toPath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        process.platform === 'win32'
          ? 'Run command in Windows cmd.exe inside workspace (no bash/POSIX sleep, cat, head, grep, ls); returns digested output.'
          : 'Run shell command in workspace; returns digested output.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_skill',
      description:
        'Create or update a reusable SKILL.md (and optional companionFiles under references/ or scripts/) in .smolcode/skills (repo) or ~/.smolcode/skills (global).',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          content: { type: 'string' },
          scope: { type: 'string', enum: ['repo', 'global'] },
          tags: { type: 'array', items: { type: 'string' } },
          companionFiles: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                content: { type: 'string' },
              },
              required: ['path', 'content'],
            },
          },
        },
        required: ['name', 'description', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_image',
      description:
        'Generate an image locally using the configured local image backend (Ollama, sd.cpp, ComfyUI, or A1111) and render it inline in the thread.',
      parameters: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: 'Detailed visual prompt describing subject, style, lighting, and composition.',
          },
          negativePrompt: {
            type: 'string',
            description: 'Optional artifacts or elements to avoid.',
          },
          size: {
            type: 'string',
            enum: ['512x512', '768x768', '1024x1024', '1024x576', '576x1024'],
            description: 'Output image dimensions (defaults to user Image Gen setting).',
          },
          steps: {
            type: 'integer',
            description: 'Optional inference steps (1-60).',
          },
          seed: {
            type: 'integer',
            description: 'Optional deterministic random seed.',
          },
          saveToRelPath: {
            type: 'string',
            description: 'Optional workspace-relative path (e.g. "assets/hero.png") to also save the PNG inside the project.',
          },
        },
        required: ['prompt'],
      },
    },
  },
];

export const PLANNING_TOOLS: OllamaToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'request_user_input',
      description:
        'Ask the user 1-3 clarifying questions (single question or structured questions[] round) with 2-4 concise options and optional multiSelect before finalizing a plan or making ambiguous design choices.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                description: { type: 'string' },
              },
              required: ['label'],
            },
          },
          allowCustom: { type: 'boolean' },
          multiSelect: { type: 'boolean' },
          questions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                question: { type: 'string' },
                multiSelect: { type: 'boolean' },
                allowCustom: { type: 'boolean' },
                options: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      description: { type: 'string' },
                    },
                    required: ['label'],
                  },
                },
              },
              required: ['question', 'options'],
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_plan',
      description:
        'Publish a structured project fundamentals plan (architecture, components, stack, design notes, and milestone steps) for user review and approval.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          summary: { type: 'string' },
          architecture: {
            type: 'string',
            description: 'High-level project architecture and data/control flow summary.',
          },
          components: {
            type: 'array',
            items: { type: 'string' },
            description: 'Core modules, views, or subsystems that make up the project.',
          },
          stack: {
            type: 'array',
            items: { type: 'string' },
            description: 'Key technologies, libraries, or runtime choices.',
          },
          designNotes: {
            type: 'array',
            items: { type: 'string' },
            description: 'Important trade-offs, invariants, or edge-case decisions.',
          },
          steps: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['title', 'summary', 'steps'],
      },
    },
  },
];

export const UPDATE_PLAN_STEP_TOOL: OllamaToolDef = {
  type: 'function',
  function: {
    name: 'update_plan_step',
    description:
      'Update progress status (pending, in_progress, done) of a step in the active approved plan.',
    parameters: {
      type: 'object',
      properties: {
        stepId: { type: 'string' },
        status: {
          type: 'string',
          enum: ['pending', 'in_progress', 'done'],
        },
      },
      required: ['stepId', 'status'],
    },
  },
};

export const SPAWN_SUBAGENT_TOOL: OllamaToolDef = {
  type: 'function',
  function: {
    name: 'spawn_subagent',
    description:
      'Delegate focused read-only codebase scouting or verification to an isolated subagent (runs on fast scout/verify model).',
    parameters: {
      type: 'object',
      properties: {
        role: { type: 'string', enum: ['scout', 'verifier'] },
        task: { type: 'string', description: 'Concrete research or verification question.' },
      },
      required: ['role', 'task'],
    },
  },
};

export const SWARM_TOOLS: OllamaToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'swarm_init',
      description:
        'Initialize or update the Antigravity-style Swarm Mission Control plan (goal, outcome threads, and worker task summary).',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short 3-6 word swarm title.' },
          goalTitle: { type: 'string', description: '4-8 word goal headline.' },
          goalLine: { type: 'string', description: 'Concise 1-sentence objective.' },
          threads: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                goal: { type: 'string' },
                workerNames: { type: 'array', items: { type: 'string' } },
              },
              required: ['id', 'title', 'goal', 'workerNames'],
            },
          },
          tasks: { type: 'object', description: 'Optional map of workerName -> short task label.' },
        },
        required: ['goalTitle', 'goalLine'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'swarm_spawn_worker',
      description:
        'Spawn parallel Swarm workers (or sharded workers via tasks[]). Pass seedFiles[] so workers skip discovery. Use workspace="worktree" for coders and "shared" for scouts/verifiers.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Lowercase worker roster name (e.g. "api-coder", "auditor").' },
          role: { type: 'string', enum: ['scout', 'researcher', 'coder', 'verifier', 'reviewer'] },
          brief: { type: 'string', description: 'Self-contained assignment: what the worker owns and what done looks like.' },
          workspace: { type: 'string', enum: ['worktree', 'shared'], description: 'Use "worktree" for file editors, "shared" for read-only/verifiers.' },
          threadGroupId: { type: 'string', description: 'Optional thread id from swarm_init.' },
          seedFiles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional workspace-relative file paths (up to 4) to prefetch into the worker initial context so it skips discovery.',
          },
          tasks: { type: 'array', items: { type: 'string' }, description: 'Optional per-worker slice descriptions to spawn <name>-1..<name>-n.' },
          wait: { type: 'boolean', description: 'If true, wait for spawned worker(s) to finish before returning.' },
        },
        required: ['name', 'role', 'brief'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'swarm_post_message',
      description: 'Post a message onto the Shared Swarm Board (@worker-name, @all, or @coordinator).',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient handle like "@api-coder" or "@all".' },
          kind: { type: 'string', enum: ['brief', 'update', 'question', 'blocker', 'result'] },
          content: { type: 'string' },
        },
        required: ['to', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'swarm_wait',
      description: 'Wait for active Swarm workers (or specific workerNames[]) to finish and collect their summaries & modified files.',
      parameters: {
        type: 'object',
        properties: {
          workerNames: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'swarm_status',
      description: 'Inspect current Swarm worker statuses and recent Shared Board posts without blocking.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'swarm_kill_worker',
      description: 'Stop an active Swarm worker and clean up its worktree.',
      parameters: {
        type: 'object',
        properties: {
          worker: { type: 'string', description: 'Worker name or ID.' },
        },
        required: ['worker'],
      },
    },
  },
];

export const FINISH_TOOL: OllamaToolDef = {
  type: 'function',
  function: {
    name: 'finish_turn',
    description: 'Complete turn with concise summary once verified.',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        needsUserInput: { type: 'boolean' },
      },
      required: ['summary'],
    },
  },
};

export const AGENT_TOOLS: OllamaToolDef[] = [
  ...READ_ONLY_TOOLS,
  ...MUTATING_TOOLS,
  ...PLANNING_TOOLS,
  UPDATE_PLAN_STEP_TOOL,
  FINISH_TOOL,
];

export function buildToolListForThread(
  interactionMode: InteractionMode,
  mcpServers: McpServerConfig[] = [],
  options?: {
    webLookupEnabled?: boolean;
    hasActivePlan?: boolean;
    userPrompt?: string;
    hasSkillChips?: boolean;
    hasImageGenSkill?: boolean;
    toolSystem?: ToolSystemMode;
    compactTier?: boolean;
    smallLocalTier?: boolean;
    hasSwarmSkill?: boolean;
    enableSubagents?: boolean;
  },
): OllamaToolDef[] {
  const requestInputTool = PLANNING_TOOLS.find(
    (t) => t.function.name === 'request_user_input',
  );
  const promptLowerForPlan = (options?.userPrompt ?? '').toLowerCase();
  const wantsExplicitPlan =
    /\b(make a plan|create a plan|propose a plan|draft a plan|plan before|grill me)\b/i.test(
      promptLowerForPlan,
    );
  const isSmallLocal = Boolean(options?.compactTier || options?.smallLocalTier);
  const allowSwarmAndSubagents =
    Boolean(options?.enableSubagents) && (!isSmallLocal || Boolean(options?.hasSwarmSkill));

  if (options?.toolSystem === 'codemode') {
    return interactionMode === 'plan'
      ? [
          EXECUTE_CODE_TOOL,
          ...PLANNING_TOOLS,
          FINISH_TOOL,
        ]
      : [
          EXECUTE_CODE_TOOL,
          ...(wantsExplicitPlan ? PLANNING_TOOLS : requestInputTool ? [requestInputTool] : []),
          ...(options?.hasActivePlan ? [UPDATE_PLAN_STEP_TOOL] : []),
          ...(allowSwarmAndSubagents ? [SPAWN_SUBAGENT_TOOL, ...SWARM_TOOLS] : []),
          FINISH_TOOL,
        ];
  }

  const readOnly =
    options?.webLookupEnabled === false ? CORE_READ_ONLY_TOOLS : READ_ONLY_TOOLS;

  const promptLower = (options?.userPrompt ?? '').toLowerCase();
  const wantsSkill =
    Boolean(options?.hasSkillChips) ||
    /\b(skill|skills|save_skill|skill-creator)\b/i.test(promptLower);
  const wantsFileOps =
    !options?.userPrompt ||
    /\b(delete|remove|unlink|move|rename|copy|paste|duplicate|clone|backup|cleanup|clean up)\b/i.test(
      promptLower,
    );
  const wantsImageGen =
    Boolean(options?.hasImageGenSkill) ||
    /\bimage[-_\s]?gen\b/i.test(promptLower) ||
    /\b(generate|create|draw|paint|sketch|render|make|design)\b.{0,32}\b(image|picture|photo|illustration|icon|logo|sprite|wallpaper|art|artwork|banner|portrait|poster|mockup)\b/i.test(
      promptLower,
    );

  const scopedMutating = MUTATING_TOOLS.filter((t) => {
    const name = t.function.name;
    if (name === 'save_skill') return wantsSkill;
    if (name === 'delete_file' || name === 'move_file' || name === 'copy_file') {
      return wantsFileOps;
    }
    if (name === 'generate_image') return wantsImageGen;
    return true;
  });

  const base =
    interactionMode === 'plan'
      ? [
          ...readOnly,
          ...PLANNING_TOOLS,
          FINISH_TOOL,
        ]
      : [
          ...readOnly,
          ...scopedMutating,
          ...(wantsExplicitPlan ? PLANNING_TOOLS : requestInputTool ? [requestInputTool] : []),
          ...(options?.hasActivePlan ? [UPDATE_PLAN_STEP_TOOL] : []),
          ...(allowSwarmAndSubagents ? [SPAWN_SUBAGENT_TOOL, ...SWARM_TOOLS] : []),
          FINISH_TOOL,
        ];

  const mcpTools: OllamaToolDef[] = [];
  const maxPerServer = isSmallLocal ? 4 : 12;
  const maxTotalMcp = isSmallLocal ? 6 : Number.POSITIVE_INFINITY;
  for (const srv of mcpServers) {
    if (!srv.enabled || !srv.tools?.length) continue;
    for (const t of srv.tools.slice(0, maxPerServer)) {
      if (mcpTools.length >= maxTotalMcp) break;
      const safeSrv = srv.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeTool = t.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      const shortDesc = (t.description || t.name).replace(/\s+/g, ' ').slice(0, 140);
      mcpTools.push({
        type: 'function',
        function: {
          name: `mcp__${safeSrv}__${safeTool}`,
          description: `[MCP ${srv.name}] ${shortDesc}`,
          parameters: t.inputSchema ?? {
            type: 'object',
            properties: {},
          },
        },
      });
    }
    if (mcpTools.length >= maxTotalMcp) break;
  }
  return [...base, ...mcpTools];
}

export const FAST_SCOUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    targets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          filePath: { type: 'string' },
          symbolName: { type: 'string' },
          startLine: { type: 'integer' },
          endLine: { type: 'integer' },
        },
        required: ['filePath'],
      },
    },
    searchQueries: {
      type: 'array',
      items: { type: 'string' },
    },
    directAnswerPossible: { type: 'boolean' },
  },
  required: ['targets', 'searchQueries', 'directAnswerPossible'],
};
