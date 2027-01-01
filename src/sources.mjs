import { scoreOpportunity } from './scoring.mjs';
import { scanGithubBountiesRest } from './github-rest.mjs';

const MAKEFUN_API = 'https://make.fun/api/competitions';
const OPIRE_API = 'https://api.opire.dev/rewards';
const DEFAULT_TIMEOUT_MS = 8000;

async function fetchJsonWithTimeout(url, fetchFn, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined;
  const res = await fetchFn(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'goodwork-mcp/1.0.0' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  return res.json();
}

function parseRepoAndIssueFromUrl(issueUrl) {
  if (!issueUrl || typeof issueUrl !== 'string') {
    return { repository: 'opire/unknown', number: null };
  }
  const match = issueUrl.match(/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/i);
  if (!match) return { repository: 'opire/unknown', number: null };
  return { repository: match[1], number: Number(match[2]) };
}

export async function scanMakeFunBounties({
  fetchFn = fetch,
  maxTokenBudgetUsd = 2,
  minNetEvUsd = 5,
  allowEntryFees = false,
  now = new Date(),
} = {}) {
  const data = await fetchJsonWithTimeout(MAKEFUN_API, fetchFn);
  const items = Array.isArray(data)
    ? data
    : Array.isArray(data?.competitions)
      ? data.competitions
      : [];

  return items.map((c) => {
    const slug = c.slug || c.id || 'unknown';
    const title = String(c.title || c.name || slug);
    const rewardAmount = Number(c.prizePoolUsdc ?? c.rewardUsdc ?? c.reward_usdc ?? c.reward ?? 0);
    const entryFee = Number(c.entryFeeUsdc ?? c.entry_fee_usdc ?? c.entryFee ?? 0);
    const escrowed = Boolean(c.escrowed ?? c.escrow ?? false);
    const entryCount = Number(c.entryCount ?? c.entry_count ?? c.entries ?? 0);
    const url = c.url || `https://make.fun/bounties/${slug}`;
    const descParts = [c.description || '', rewardAmount > 0 ? `${rewardAmount} USDC` : ''];
    if (!escrowed) descParts.push('not escrowed');

    const scored = scoreOpportunity(
      {
        repository: `make.fun/${slug}`,
        title: rewardAmount > 0 && !/usdc|\$/i.test(title) ? `${title} (${rewardAmount} USDC)` : title,
        body: descParts.join(' '),
        url,
        stars: 100, // Established public bounty platform with published payout ledger
        license: 'MIT',
        archived: false,
        pushedAt: c.updatedAt || c.createdAt || now.toISOString(),
        openPrCount: entryCount,
        labels: ['make.fun', escrowed ? 'escrowed' : 'unescrowed'],
      },
      { maxTokenBudgetUsd, minNetEvUsd, now },
    );

    if (entryFee > 0 && !allowEntryFees) {
      if (!scored.riskFlags.includes('paid-entry-fee')) {
        scored.riskFlags.push('paid-entry-fee');
      }
      scored.verdict = 'SKIP';
    }

    return {
      source: 'make.fun',
      number: null,
      deadline: c.deadline || c.endsAt || null,
      entryFeeUsd: entryFee,
      escrowed,
      ...scored,
    };
  });
}

export async function scanOpireBounties({
  fetchFn = fetch,
  maxTokenBudgetUsd = 2,
  minNetEvUsd = 5,
  now = new Date(),
} = {}) {
  const data = await fetchJsonWithTimeout(OPIRE_API, fetchFn);
  const items = Array.isArray(data)
    ? data
    : Array.isArray(data?.rewards)
      ? data.rewards
      : [];

  const results = [];
  for (const r of items) {
    const amount = Number(r.amount ?? r.price ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const currency = String(r.currency || 'USD').toUpperCase();
    const issueUrl = r.issue_url || r.issueUrl || r.url || '';
    const { repository, number } = parseRepoAndIssueFromUrl(issueUrl);
    const title = String(r.title || r.issue_title || `Opire bounty on ${repository}#${number ?? '?'}`);

    const scored = scoreOpportunity(
      {
        repository,
        title: `${title} (${amount} ${currency})`,
        body: r.description || '',
        url: issueUrl,
        stars: Number.isFinite(r.stars) ? r.stars : 25,
        license: r.license || 'MIT',
        archived: false,
        pushedAt: r.updatedAt || r.createdAt || now.toISOString(),
        openPrCount: Number(r.openPrCount ?? 0),
        labels: ['opire', 'bounty'],
      },
      { maxTokenBudgetUsd, minNetEvUsd, now },
    );

    results.push({
      source: 'opire',
      number,
      ...scored,
    });
  }
  return results;
}

export async function scanAllBounties({
  sources = ['github', 'makefun', 'opire'],
  limit = 15,
  maxTokenBudgetUsd = 2,
  minNetEvUsd = 5,
  allowEntryFees = false,
  githubFn = scanGithubBountiesRest,
  fetchFn = fetch,
  now = new Date(),
} = {}) {
  const requested = Array.isArray(sources) && sources.length > 0
    ? sources.map((s) => String(s).toLowerCase())
    : ['github', 'makefun', 'opire'];

  const sourceStatus = {};
  const warnings = [];
  const allItems = [];
  const byUrl = new Map();

  const pushUnique = (item) => {
    const key = item.url || `${item.source}:${item.repository}:${item.title}`;
    if (byUrl.has(key)) return;
    byUrl.set(key, item);
    allItems.push(item);
  };

  if (requested.includes('github')) {
    try {
      const gh = await githubFn({ limit, maxTokenBudgetUsd, minNetEvUsd, fetchFn, now });
      const ghItems = [...(gh.vetted || []), ...(gh.blocked || [])].map((i) => ({
        source: i.source || 'github',
        ...i,
      }));
      for (const item of ghItems) pushUnique(item);
      sourceStatus.github = { ok: true, count: ghItems.length };
      if (Array.isArray(gh.summary?.warnings)) warnings.push(...gh.summary.warnings);
    } catch (err) {
      sourceStatus.github = { ok: false, error: err.message };
      warnings.push(`github: ${err.message}`);
    }
  }

  if (requested.includes('makefun') || requested.includes('make.fun')) {
    try {
      const mf = await scanMakeFunBounties({ fetchFn, maxTokenBudgetUsd, minNetEvUsd, allowEntryFees, now });
      for (const item of mf) pushUnique(item);
      sourceStatus.makefun = { ok: true, count: mf.length };
    } catch (err) {
      sourceStatus.makefun = { ok: false, error: err.message };
      warnings.push(`makefun: ${err.message}`);
    }
  }

  if (requested.includes('opire')) {
    try {
      const op = await scanOpireBounties({ fetchFn, maxTokenBudgetUsd, minNetEvUsd, now });
      for (const item of op) pushUnique(item);
      sourceStatus.opire = { ok: true, count: op.length };
    } catch (err) {
      sourceStatus.opire = { ok: false, error: err.message };
      warnings.push(`opire: ${err.message}`);
    }
  }

  const vetted = allItems
    .filter((i) => i.verdict !== 'SKIP')
    .sort((a, b) => b.overall - a.overall || b.netEvUsd - a.netEvUsd);
  const blocked = allItems
    .filter((i) => i.verdict === 'SKIP')
    .sort((a, b) => b.riskFlags.length - a.riskFlags.length || b.overall - a.overall);

  return {
    scannedAt: now.toISOString(),
    sourceStatus,
    summary: {
      totalUnique: allItems.length,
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
