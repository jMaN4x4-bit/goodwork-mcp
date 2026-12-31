import { detectSpamSignals, scoreOpportunity } from './scoring.mjs';

const GITHUB_API = 'https://api.github.com';

// Match src/scoring.mjs hard-block flags without modifying src/scoring.mjs (keeps zero overlap with PR #1).
const PRE_ENRICH_BLOCK_FLAGS = new Set([
  'aggregator-bot-repo',
  'intake-queue-noise',
  'reposted-cross-reference',
  'archived-repo',
  'ghost-zero-star-cash-claim',
]);

function buildHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'goodwork-mcp/1.0.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function repoFromApiUrl(apiUrl) {
  if (!apiUrl || typeof apiUrl !== 'string') return 'unknown/repo';
  const match = apiUrl.match(/\/repos\/([^/]+\/[^/]+)$/);
  return match ? match[1] : 'unknown/repo';
}

function isBountyProposal(title) {
  return /^\s*\[bounty\s+proposal\]/i.test(String(title || ''));
}

async function fetchJson(url, headers, fetchFn) {
  const res = await fetchFn(url, { headers });
  if (!res.ok) {
    throw new Error(`GitHub REST ${res.status} for ${url}`);
  }
  return res.json();
}

async function countCompetingOpenPrsRest(repo, issueNumber, headers, fetchFn) {
  const num = Number(issueNumber);
  if (!repo || !Number.isInteger(num) || num <= 0) return 0;
  try {
    const q = encodeURIComponent(`repo:${repo} type:pr state:open "#${num}"`);
    const data = await fetchJson(`${GITHUB_API}/search/issues?q=${q}&per_page=1`, headers, fetchFn);
    return Number(data.total_count ?? 0);
  } catch {
    return 0;
  }
}

export async function scanGithubBountiesRest({
  limit = 15,
  maxTokenBudgetUsd = 2,
  minNetEvUsd = 5,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
  fetchFn = fetch,
  now = new Date(),
} = {}) {
  const perPage = Math.max(5, Math.min(30, Number(limit) || 15));
  const headers = buildHeaders(token);
  const q = encodeURIComponent('label:bounty is:issue is:open');

  const urls = [
    `${GITHUB_API}/search/issues?q=${q}&sort=created&order=desc&per_page=${perPage}`,
    `${GITHUB_API}/search/issues?q=${q}&sort=updated&order=desc&per_page=${perPage}`,
  ];

  const byUrl = new Map();
  const warnings = [];

  for (const url of urls) {
    try {
      const data = await fetchJson(url, headers, fetchFn);
      const items = Array.isArray(data?.items) ? data.items : [];
      for (const item of items) {
        if (item?.html_url && !byUrl.has(item.html_url)) {
          byUrl.set(item.html_url, item);
        }
      }
    } catch (err) {
      warnings.push(`Search warning: ${err.message}`);
    }
  }

  const uniqueIssues = [...byUrl.values()];
  const uniqueRepos = [];
  const seenRepos = new Set();

  for (const issue of uniqueIssues) {
    const repoName = repoFromApiUrl(issue.repository_url);
    if (repoName === 'unknown/repo' || seenRepos.has(repoName)) continue;
    const preFlags = detectSpamSignals(
      { repository: repoName, title: issue.title || '', body: issue.body || '' },
      now,
    );
    if (isBountyProposal(issue.title) || preFlags.some((f) => PRE_ENRICH_BLOCK_FLAGS.has(f))) {
      continue;
    }
    seenRepos.add(repoName);
    uniqueRepos.push(repoName);
  }

  // Enrich up to 12 unique non-spam repositories via REST API.
  const repoCache = new Map();
  for (const repoName of uniqueRepos.slice(0, 12)) {
    try {
      const data = await fetchJson(`${GITHUB_API}/repos/${repoName}`, headers, fetchFn);
      repoCache.set(repoName, {
        stars: Number.isFinite(data.stargazers_count) ? data.stargazers_count : 0,
        archived: Boolean(data.archived),
        pushedAt: data.pushed_at || null,
        license: data.license?.spdx_id || null,
      });
    } catch {
      // Gracefully skip repos that fail enrichment (403/404).
    }
  }

  const candidates = uniqueIssues.map((issue) => {
    const repoName = repoFromApiUrl(issue.repository_url);
    const meta = repoCache.get(repoName) || {};
    const labels = Array.isArray(issue.labels)
      ? issue.labels.map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean)
      : [];

    const rawInput = {
      repository: repoName,
      title: issue.title || '',
      body: issue.body || '',
      url: issue.html_url || '',
      createdAt: issue.created_at || null,
      updatedAt: issue.updated_at || null,
      labels,
      stars: meta.stars ?? 0,
      archived: meta.archived ?? false,
      pushedAt: meta.pushedAt ?? issue.updated_at ?? null,
      license: meta.license ?? null,
      openPrCount: 0,
    };

    const entry = scoreOpportunity(rawInput, { maxTokenBudgetUsd, minNetEvUsd, now });
    if (isBountyProposal(issue.title) && !entry.riskFlags.includes('bounty-proposal-not-open')) {
      entry.riskFlags.push('bounty-proposal-not-open');
      entry.verdict = 'SKIP';
    }

    return {
      number: issue.number ?? null,
      enriched: repoCache.has(repoName),
      rawInput,
      entry,
    };
  });

  // Check competing open PR counts for up to 6 shortlisted non-blocked reward candidates.
  const shortlist = candidates
    .filter((c) => c.entry.verdict !== 'SKIP' && (c.entry.reward?.approximateUsd ?? 0) > 0 && c.number)
    .sort((a, b) => b.entry.overall - a.entry.overall)
    .slice(0, 6);

  for (const item of shortlist) {
    const openPrCount = await countCompetingOpenPrsRest(
      item.rawInput.repository,
      item.number,
      headers,
      fetchFn,
    );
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
