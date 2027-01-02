import readline from 'node:readline';
import { scoreOpportunity } from './scoring.mjs';
import { preflightEthicsCheck } from './ethics.mjs';
import { generateMissionPrompt, PROMPT_MODES } from './prompts.mjs';
import { scanGithubBounties } from './github.mjs';
import { scanAllBounties } from './sources.mjs';

export const SERVER_INFO = { name: 'goodwork-mcp', version: '1.0.0' };
export const PROTOCOL_VERSION = '2024-11-05';
export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze(['2025-03-26', '2024-11-05']);

export const TOOLS = [
  {
    name: 'scan_all_bounties',
    description: 'Aggregate and score live open bounties across GitHub, make.fun, and Opire with per-source error isolation, spam filtering, and Net EV ranking.',
    inputSchema: {
      type: 'object',
      properties: {
        sources: {
          type: 'array',
          items: { type: 'string', enum: ['github', 'makefun', 'opire'] },
          description: 'Sources to scan (default: all three)',
        },
        limit: { type: 'number', description: 'Issues per GitHub query (5-30, default 15)' },
        maxTokenBudgetUsd: { type: 'number', description: 'Estimated compute/token cost per attempt in USD (default 2)' },
        minNetEvUsd: { type: 'number', description: 'Minimum required Net EV in USD (default 5)' },
        allowEntryFees: { type: 'boolean', description: 'Include paid-entry-fee contests (default false)' },
      },
    },
  },
  {
    name: 'scan_github_bounties',
    description: 'Scan live open GitHub bounty issues via gh CLI (or GitHub REST API over HTTP), filter out aggregator/spam bots, enrich top repos, and score candidates on ROI, Trust, Do Good, and Fun.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Issues per query (5-30, default 15)' },
        maxTokenBudgetUsd: { type: 'number', description: 'Estimated compute/token cost per attempt in USD (default 2)' },
        minNetEvUsd: { type: 'number', description: 'Minimum required Net EV in USD (default 5)' },
      },
    },
  },
  {
    name: 'score_opportunity',
    description: 'Score any bounty or project opportunity across ROI, Trust, Do Good, and Fun (0-100) with spam detection and Net EV math.',
    inputSchema: {
      type: 'object',
      required: ['repository', 'title'],
      properties: {
        repository: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
        url: { type: 'string' },
        stars: { type: 'number' },
        license: { type: 'string' },
        archived: { type: 'boolean' },
        pushedAt: { type: 'string' },
        openPrCount: { type: 'number' },
        labels: { type: 'array', items: { type: 'string' } },
        maxTokenBudgetUsd: { type: 'number' },
        minNetEvUsd: { type: 'number' },
        winProbability: { type: 'number' },
      },
    },
  },
  {
    name: 'preflight_ethics_check',
    description: 'Run the Be Good ethics and safety gate before external writes, PRs, publishes, or fund claims. Returns APPROVE, HOLD_FOR_HUMAN, or BLOCK.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        issueNumber: { type: 'number' },
        title: { type: 'string' },
        body: { type: 'string' },
        archived: { type: 'boolean' },
        license: { type: 'string' },
        competingOpenPrs: { type: 'number' },
        testsPassing: { type: 'boolean' },
        aiDisclosure: { type: 'boolean' },
        entryFeeUsd: { type: 'number' },
        maxSpendUsd: { type: 'number' },
        humanApprovedWrite: { type: 'boolean' },
      },
    },
  },
  {
    name: 'generate_mission_prompt',
    description: 'Generate a portable GoodWork mission prompt (Make Profits, Have Fun, Do Good, Be Good) customized with budget, EV floor, and mode.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: Object.keys(PROMPT_MODES) },
        maxTokenBudgetUsd: { type: 'number' },
        minNetEvUsd: { type: 'number' },
        maxMinutes: { type: 'number' },
        maxSpendUsd: { type: 'number' },
        discloseAi: { type: 'boolean' },
      },
    },
  },
];

export const PROMPT_CATALOG = [
  {
    name: 'goodwork-universal',
    mode: 'universal',
    description: 'Universal GoodWork master prompt (Make Profits, Have Fun, Do Good, Be Good).',
  },
  {
    name: 'goodwork-makefun',
    mode: 'makefun',
    description: 'Selective make.fun bounty hunter prompt with median-$1.50 honesty and transcript integrity.',
  },
  {
    name: 'goodwork-oss-bounty',
    mode: 'github_oss',
    description: 'Maintainer-first GitHub OSS bounty prompt with anti-spam and TDD gates.',
  },
];

const PROMPT_ARGS = [
  { name: 'maxTokenBudgetUsd', description: 'Token budget ceiling in USD', required: false },
  { name: 'minNetEvUsd', description: 'Minimum required Net EV in USD', required: false },
  { name: 'maxMinutes', description: 'Time box in minutes', required: false },
];

function ok(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function err(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function runTool(name, args = {}) {
  switch (name) {
    case 'scan_github_bounties': {
      const scan = scanGithubBounties({
        limit: args.limit,
        maxTokenBudgetUsd: args.maxTokenBudgetUsd,
        minNetEvUsd: args.minNetEvUsd,
      });
      return { content: [{ type: 'text', text: JSON.stringify(scan, null, 2) }] };
    }
    case 'score_opportunity': {
      const scored = scoreOpportunity(args, {
        maxTokenBudgetUsd: args.maxTokenBudgetUsd,
        minNetEvUsd: args.minNetEvUsd,
        winProbability: args.winProbability,
      });
      return { content: [{ type: 'text', text: JSON.stringify(scored, null, 2) }] };
    }
    case 'preflight_ethics_check': {
      const checked = preflightEthicsCheck(args);
      return { content: [{ type: 'text', text: JSON.stringify(checked, null, 2) }] };
    }
    case 'generate_mission_prompt': {
      const text = generateMissionPrompt(args);
      return { content: [{ type: 'text', text }] };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export function handleRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') {
    return err(null, -32600, 'Invalid Request');
  }

  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  const { id, method, params } = msg;

  // Notifications require no response.
  if (!hasId || (typeof method === 'string' && method.startsWith('notifications/'))) {
    return null;
  }

  try {
    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        const negotiated = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : PROTOCOL_VERSION;
        return ok(id, {
          protocolVersion: negotiated,
          capabilities: { tools: {}, prompts: {} },
          serverInfo: SERVER_INFO,
        });
      }
      case 'ping':
        return ok(id, {});
      case 'tools/list':
        return ok(id, { tools: TOOLS });
      case 'tools/call':
        if (!params?.name) return err(id, -32602, 'Missing tool name');
        return ok(id, runTool(params.name, params.arguments || {}));
      case 'prompts/list':
        return ok(id, {
          prompts: PROMPT_CATALOG.map(({ name, description }) => ({
            name,
            description,
            arguments: PROMPT_ARGS,
          })),
        });
      case 'prompts/get': {
        const entry = PROMPT_CATALOG.find((p) => p.name === params?.name);
        if (!entry) return err(id, -32602, `Unknown prompt: ${params?.name}`);
        const a = params?.arguments || {};
        const text = generateMissionPrompt({
          mode: entry.mode,
          maxTokenBudgetUsd: a.maxTokenBudgetUsd !== undefined ? Number(a.maxTokenBudgetUsd) : undefined,
          minNetEvUsd: a.minNetEvUsd !== undefined ? Number(a.minNetEvUsd) : undefined,
          maxMinutes: a.maxMinutes !== undefined ? Number(a.maxMinutes) : undefined,
        });
        return ok(id, {
          description: entry.description,
          messages: [{ role: 'user', content: { type: 'text', text } }],
        });
      }
      default:
        return err(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return err(id, -32000, e.message || 'Internal error');
  }
}

export function startMcpStdioServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(`${JSON.stringify(err(null, -32700, 'Parse error'))}\n`);
      return;
    }

    if (
      parsed
      && typeof parsed === 'object'
      && parsed.method === 'tools/call'
      && parsed.params?.name === 'scan_all_bounties'
      && Object.prototype.hasOwnProperty.call(parsed, 'id')
      && parsed.id !== undefined
    ) {
      try {
        const a = parsed.params.arguments || {};
        const scan = await scanAllBounties({
          sources: a.sources,
          limit: a.limit,
          maxTokenBudgetUsd: a.maxTokenBudgetUsd,
          minNetEvUsd: a.minNetEvUsd,
          allowEntryFees: a.allowEntryFees,
        });
        process.stdout.write(`${JSON.stringify(ok(parsed.id, { content: [{ type: 'text', text: JSON.stringify(scan, null, 2) }] }))}\n`);
      } catch (e) {
        process.stdout.write(`${JSON.stringify(err(parsed.id, -32000, e.message || 'Multi-source scan failed'))}\n`);
      }
      return;
    }

    const response = handleRpcMessage(parsed);
    if (response !== null) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}
