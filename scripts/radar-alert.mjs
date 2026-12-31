#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { defaultExec, scanGithubBounties } from '../src/github.mjs';

const RADAR_LABEL = 'bounty-radar';

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function filterNewGoAlerts(scan, existingBodies = []) {
  const seenText = existingBodies.filter(Boolean).join('\n');
  const vetted = Array.isArray(scan?.vetted) ? scan.vetted : [];
  return vetted.filter((item) => (
    item?.verdict === 'GO'
    && Number(item.openPrCount ?? 0) === 0
    && typeof item.url === 'string'
    && item.url.length > 0
    && !seenText.includes(item.url)
  ));
}

export function formatRadarIssue(alerts, scannedAt) {
  const lines = [
    `GoodWork Bounty Radar detected **${alerts.length}** new uncontested \`GO\` candidate(s) at \`${scannedAt}\`.`,
    '',
    'All items passed spam/proposal filtering and had **0 competing open PRs** at scan time.',
    '',
  ];

  for (const item of alerts) {
    const reward = item.reward ? `${item.reward.raw} (~$${item.reward.approximateUsd})` : 'unlisted';
    const flags = Array.isArray(item.riskFlags) && item.riskFlags.length > 0
      ? item.riskFlags.join(', ')
      : 'none';
    const license = item.license || 'missing';
    const p = item.pillars || {};

    lines.push(
      `### ${item.repository}#${item.number ?? '?'} — ${item.overall}/100`,
      `- **Title:** ${item.title}`,
      `- **URL:** ${item.url}`,
      `- **Reward / Net EV:** ${reward} · Net EV **$${Number(item.netEvUsd ?? 0).toFixed(2)}**`,
      `- **Pillars:** ROI ${p.roi ?? '-'} · Trust ${p.trust ?? '-'} · Do Good ${p.doGood ?? '-'} · Fun ${p.fun ?? '-'}`,
      `- **License:** \`${license}\` · **Flags:** ${flags}`,
      '',
    );
  }

  lines.push(
    '---',
    'Before writing a PR, run `goodwork check --repo <owner/repo> --issue <N> --tests-passing` and confirm payout terms and human sign-off.',
  );

  return lines.join('\n');
}

export function runRadarAlert({
  repo,
  limit = 20,
  maxTokenBudgetUsd = 2,
  minNetEvUsd = 5,
  dryRun = false,
  scanFn = scanGithubBounties,
  execFn = defaultExec,
} = {}) {
  if (!repo || !/^[^/]+\/[^/]+$/.test(repo)) {
    throw new Error(`Expected target repo in owner/repo format, got "${repo || ''}"`);
  }

  const scan = scanFn({ limit, maxTokenBudgetUsd, minNetEvUsd });
  let existingBodies = [];
  try {
    const raw = execFn([
      'issue', 'list',
      '-R', repo,
      '--label', RADAR_LABEL,
      '--state', 'open',
      '--limit', '50',
      '--json', 'body',
    ]);
    const list = safeJsonParse(raw, []);
    if (Array.isArray(list)) {
      existingBodies = list.map((entry) => entry?.body || '');
    }
  } catch {
    existingBodies = [];
  }

  const newAlerts = filterNewGoAlerts(scan, existingBodies);
  if (newAlerts.length === 0) {
    return { created: false, dryRun, scanSummary: scan.summary, newAlerts: [] };
  }

  const dateStamp = String(scan.scannedAt || new Date().toISOString()).slice(0, 10);
  const title = `[Bounty Radar] ${newAlerts.length} new uncontested GO candidate${newAlerts.length === 1 ? '' : 's'} (${dateStamp})`;
  const body = formatRadarIssue(newAlerts, scan.scannedAt);

  if (dryRun) {
    return { created: false, dryRun: true, scanSummary: scan.summary, newAlerts, title, body };
  }

  try {
    execFn([
      'label', 'create', RADAR_LABEL,
      '-R', repo,
      '--description', 'Automated GoodWork Bounty Radar alerts',
      '--color', '0E8A16',
    ]);
  } catch {
    // Label likely already exists; safe to continue.
  }

  const url = String(execFn([
    'issue', 'create',
    '-R', repo,
    '--title', title,
    '--body', body,
    '--label', RADAR_LABEL,
  ]) || '').trim();

  return { created: true, dryRun: false, url, scanSummary: scan.summary, newAlerts };
}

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

const isDirectRun = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  try {
    const flags = parseFlags(process.argv.slice(2));
    const repo = flags.repo || process.env.GOODWORK_REPO;
    const res = runRadarAlert({
      repo,
      limit: flags.limit ? Number(flags.limit) : 20,
      maxTokenBudgetUsd: flags.budget ? Number(flags.budget) : 2,
      minNetEvUsd: flags['min-ev'] ? Number(flags['min-ev']) : 5,
      dryRun: Boolean(flags['dry-run']),
    });
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}
