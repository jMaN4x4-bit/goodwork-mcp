#!/usr/bin/env node
import { startMcpStdioServer } from '../src/mcp.mjs';
import { scanGithubBounties, fetchIssuePreflightContext } from '../src/github.mjs';
import { preflightEthicsCheck } from '../src/ethics.mjs';
import { generateMissionPrompt, PROMPT_MODES } from '../src/prompts.mjs';

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return flags;
}

function printHelp() {
  console.log(`goodwork-mcp — Make Profits, Have Fun, Do Good, Be Good

Usage:
  goodwork mcp
      Start the newline-delimited JSON-RPC 2.0 MCP server over stdio.

  goodwork scan [--limit N] [--budget USD] [--min-ev USD] [--json]
      Scan live open GitHub bounty issues, filter spam, and score on 4 pillars.

  goodwork prompt [--mode MODE] [--budget USD] [--min-ev USD] [--minutes N] [--max-spend USD]
      Generate a portable GoodWork prompt. Modes: ${Object.keys(PROMPT_MODES).join(', ')}.

  goodwork check --repo owner/repo --issue N [--tests-passing] [--approved] [--max-spend USD]
      Run the Be Good ethics & safety preflight check on a live GitHub issue.
`);
}

function formatScanTable(scan) {
  const s = scan.summary;
  const lines = [
    `GoodWork Live Scan (${scan.scannedAt})`,
    `Unique: ${s.totalUnique} | Enriched repos: ${s.reposEnriched} | Vetted: ${s.vettedCount} (${s.goCount} GO, ${s.cautionCount} CAUTION) | Blocked: ${s.blockedCount}`,
    '',
  ];

  if (scan.vetted.length > 0) {
    lines.push('VETTED OPPORTUNITIES:');
    for (const item of scan.vetted) {
      const reward = item.reward ? `${item.reward.raw} (~$${item.reward.approximateUsd})` : 'unlisted';
      lines.push(
        `  [${item.verdict}] ${item.overall}/100 | Net EV $${item.netEvUsd.toFixed(2)} | ${reward} | ★${item.stars} | ${item.repository}#${item.number ?? '?'}`,
      );
      lines.push(`         ${item.title}`);
      lines.push(`         ${item.url}`);
    }
    lines.push('');
  } else {
    lines.push('VETTED OPPORTUNITIES: none met thresholds on this pass.');
    lines.push('');
  }

  if (scan.blocked.length > 0) {
    lines.push('BLOCKED / SKIPPED:');
    for (const item of scan.blocked.slice(0, 10)) {
      const why = item.riskFlags.length ? item.riskFlags.join(', ') : `low-ev ($${item.netEvUsd.toFixed(2)})`;
      lines.push(`  [SKIP] ${item.repository}#${item.number ?? '?'} (${why}) — ${item.title.slice(0, 72)}`);
    }
    if (scan.blocked.length > 10) {
      lines.push(`  ... and ${scan.blocked.length - 10} more skipped.`);
    }
  }

  return lines.join('\n');
}

const [, , cmd = 'help', ...rest] = process.argv;
const flags = parseFlags(rest);

try {
  switch (cmd) {
    case 'mcp':
      startMcpStdioServer();
      break;
    case 'scan': {
      const scan = scanGithubBounties({
        limit: flags.limit ? Number(flags.limit) : 15,
        maxTokenBudgetUsd: flags.budget ? Number(flags.budget) : 2,
        minNetEvUsd: flags['min-ev'] ? Number(flags['min-ev']) : 5,
      });
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(scan, null, 2)}\n`);
      } else {
        process.stdout.write(`${formatScanTable(scan)}\n`);
      }
      break;
    }
    case 'prompt': {
      const text = generateMissionPrompt({
        mode: flags.mode || 'universal',
        maxTokenBudgetUsd: flags.budget ? Number(flags.budget) : 2,
        minNetEvUsd: flags['min-ev'] ? Number(flags['min-ev']) : 5,
        maxMinutes: flags.minutes ? Number(flags.minutes) : 45,
        maxSpendUsd: flags['max-spend'] ? Number(flags['max-spend']) : 0,
      });
      process.stdout.write(`${text}\n`);
      break;
    }
    case 'check': {
      const ctx = fetchIssuePreflightContext(flags.repo, flags.issue);
      const result = preflightEthicsCheck({
        ...ctx,
        testsPassing: Boolean(flags['tests-passing']),
        aiDisclosure: true,
        entryFeeUsd: 0,
        maxSpendUsd: flags['max-spend'] ? Number(flags['max-spend']) : 0,
        humanApprovedWrite: Boolean(flags.approved),
      });
      process.stdout.write(`${JSON.stringify({ context: ctx, result }, null, 2)}\n`);
      break;
    }
    case 'help':
    case '--help':
    case '-h':
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      printHelp();
      process.exitCode = 1;
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
