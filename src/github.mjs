import { execFileSync } from 'node:child_process';
import { detectSpamSignals, HARD_BLOCK_FLAGS, scoreOpportunity } from './scoring.mjs';

export function defaultExec(args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    timeout: 15000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function countCompetingOpenPrs(repo, issueNumber, execFn = defaultExec) {
  const num = Number(issueNumber);
  if (!repo || !Number.isInteger(num) || num <= 0) return 0;
  try {
    const query = encodeURIComponent(`repo:${repo} type:pr state:open "#${num}"`);
    const prSearch = safeJsonParse(execFn(['api', `search/issues?q=${query}`]), { total_count: 0 });
    return Number(prSearch.total_count ?? 0);
  } catch {
    return 0;
  }
}

export function scanGithubBounties({
  limit = 15,
  maxTokenBudgetUsd = 2,
  minNetEvUsd = 5,
  execFn = defaultExec,
  now = new Date(),
} = {}) {
  const perQuery = Math.max(5, Math.min(30, Number(limit) || 15));
  const jsonFields = 'number,title,body,url,createdAt,updatedAt,repository,labels';
  const queries = [
    [
      'search', 'issues',
      '--label', 'bounty',
      '--state', 'open',
      '--sort', 'created',
      '--limit', String(perQuery),
      '--json', jsonFields,
    ],
    [
      'search', 'issues',
      '--label', 'bounty',
      '--state', 'open',
      '--sort', 'updated',
      '--limit', String(perQuery),
      '--json', jsonFields,
    ],
    [
      'search', 'issues',
      '"/bounty" OR "opire"',
      '--state', 'open',
      '--sort', 'updated',
      '--limit', String(perQuery),
      '--json', jsonFields,
    ],
  ];

  const byUrl = new Map();
  const warnings = [];

  for (const args of queries) {
    try {
      const out = execFn(args);
      const items = safeJsonParse(out, []);
      if (Array.isArray(items)) {
        for (const item of items) {
          if (item?.url && !byUrl.has(item.url)) {
            byUrl.set(item.url, item);
          }
        }
      }
    } catch (err) {
      warnings.push(`Search warning (${args[2]}): ${err.message}`);
    }
  }

  const uniqueIssues = [...byUrl.values()];
  const uniqueRepos = [];
  const seenRepos = new Set();
  for (const issue of uniqueIssues) {
    const repoName = issue.repository?.nameWithOwner;
    if (!repoName || seenRepos.has(repoName)) continue;
    // Skip obvious aggregator/intake/repost/proposal issues before spending repo-enrichment API calls.
    const preFlags = detectSpamSignals(
      { repository: repoName, title: issue.title || '', body: issue.body || '' },
      now,
    );
    if (preFlags.some((f) => HARD_BLOCK_FLAGS.has(f))) continue;
    seenRepos.add(repoName);
    uniqueRepos.push(repoName);
  }

  // Enrich up to 15 unique non-spam repositories to stay lean on API calls.
  const repoCache = new Map();
  for (const repoName of uniqueRepos.slice(0, 15)) {
    try {
      const raw = execFn(['api', `repos/${repoName}`]);
      const data = safeJsonParse(raw, null);
      if (data) {
        repoCache.set(repoName, {
          stars: Number.isFinite(data.stargazers_count) ? data.stargazers_count : 0,
          archived: Boolean(data.archived),
          pushedAt: data.pushed_at || null,
          license: data.license?.spdx_id || null,
        });
      }
    } catch {
      // Swallow per-repo 404/403 gracefully.
    }
  }

  const candidates = uniqueIssues.map((issue) => {
    const repoName = issue.repository?.nameWithOwner || 'unknown/repo';
    const meta = repoCache.get(repoName) || {};
    const labels = Array.isArray(issue.labels)
      ? issue.labels.map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean)
      : [];

    const rawInput = {
      repository: repoName,
      title: issue.title || '',
      body: issue.body || '',
      url: issue.url || '',
      createdAt: issue.createdAt || null,
      updatedAt: issue.updatedAt || null,
      labels,
      stars: meta.stars ?? 0,
      archived: meta.archived ?? false,
      pushedAt: meta.pushedAt ?? issue.updatedAt ?? null,
      license: meta.license ?? null,
      openPrCount: 0,
    };

    const entry = scoreOpportunity(rawInput, { maxTokenBudgetUsd, minNetEvUsd, now });
    return {
      number: issue.number ?? null,
      enriched: repoCache.has(repoName),
      rawInput,
      entry,
    };
  });

  // Check real competing open PR counts for up to 8 shortlisted non-blocked candidates with a reward.
  const shortlist = candidates
    .filter((c) => c.entry.verdict !== 'SKIP' && (c.entry.reward?.approximateUsd ?? 0) > 0 && c.number)
    .sort((a, b) => b.entry.overall - a.entry.overall)
    .slice(0, 8);

  for (const item of shortlist) {
    const openPrCount = countCompetingOpenPrs(item.rawInput.repository, item.number, execFn);
    item.rawInput.openPrCount = openPrCount;
    item.entry = scoreOpportunity(item.rawInput, { maxTokenBudgetUsd, minNetEvUsd, now });
  }

  const scored = candidates.map(({ number, enriched, entry }) => ({
    number,
    enriched,
    ...entry,
  }));

  const vetted = scored
    .filter((item) => item.verdict !== 'SKIP')
    .sort((a, b) => b.overall - a.overall || b.netEvUsd - a.netEvUsd);

  const blocked = scored
    .filter((item) => item.verdict === 'SKIP')
    .sort((a, b) => b.riskFlags.length - a.riskFlags.length || b.overall - a.overall);

  return {
    scannedAt: now.toISOString(),
    summary: {
      totalUnique: scored.length,
      reposEnriched: repoCache.size,
      prChecksRun: shortlist.length,
      vettedCount: vetted.length,
      goCount: vetted.filter((i) => i.verdict === 'GO').length,
      cautionCount: vetted.filter((i) => i.verdict === 'CAUTION').length,
      blockedCount: blocked.length,
      warnings,
    },
    vetted,
    blocked,
  };
}

export function fetchIssuePreflightContext(repo, issueNumber, execFn = defaultExec) {
  if (!repo || !/^[^/]+\/[^/]+$/.test(repo)) {
    throw new Error(`Expected repo in owner/repo format, got "${repo}"`);
  }
  const num = Number(issueNumber);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Expected positive integer issue number, got "${issueNumber}"`);
  }

  const repoData = safeJsonParse(execFn(['api', `repos/${repo}`]), {});
  const issueData = safeJsonParse(execFn(['api', `repos/${repo}/issues/${num}`]), {});
  const competingOpenPrs = countCompetingOpenPrs(repo, num, execFn);

  return {
    repo,
    issueNumber: num,
    title: issueData.title || '',
    body: issueData.body || '',
    state: issueData.state || 'unknown',
    archived: Boolean(repoData.archived),
    license: repoData.license?.spdx_id || null,
    competingOpenPrs,
  };
}
