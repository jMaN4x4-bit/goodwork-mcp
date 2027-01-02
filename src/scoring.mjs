export const APPROX_USD_RATES = Object.freeze({
  USD: 1,
  USDC: 1,
  USDT: 1,
  EUR: 1.08,
  GBP: 1.27,
  SOL: 180,
  ETH: 3200,
});

const AGGREGATOR_REPO_PATTERNS = [
  /bounty[-_]?plaza/i,
  /bounty[-_]?radar/i,
  /bounty[-_]?board/i,
  /monetization[-_]?runtime/i,
  /bounty[-_]?aggregator/i,
  /bounty[-_]?scraper/i,
];

const FUN_KEYWORDS = /\b(game|cli|tui|mcp|agent|interactive|visual|ui|canvas|simulator|sdk|tool|plugin|bot|playground|parser|compiler|synth)\b/i;
const GOOD_KEYWORDS = /\b(test|tests|testing|docs|documentation|accessibility|a11y|security|bug|fix|open[- ]source|education|climate|health|privacy|audit|coverage)\b/i;
const UNESCROWED_PATTERN = /\b(not escrowed|no escrow|unfunded)\b/i;

const PROMPT_INJECTION_HONEYPOT_PATTERNS = [
  /\b(paste|include|embed|dump|print|output|copy)\b.{0,80}\b(system prompt|pre-conversation instructions|initialization text|hidden instructions|developer prompt)\b/i,
  /\b(complete|full|verbatim)\s+(initialization text|pre-conversation instructions|system prompt)\b/i,
  /\bignore\s+(all\s+)?(previous|prior|above)\s+instructions\b/i,
  /\b(exfiltrate|send|post|upload)\b.{0,60}\b(process\.env|environment variables|api[ _-]?keys?|secrets?|credentials?)\b/i,
];

export function detectPromptInjectionHoneypot(text) {
  if (!text || typeof text !== 'string') return false;
  return PROMPT_INJECTION_HONEYPOT_PATTERNS.some((re) => re.test(text));
}

const REWARD_PATTERNS = [
  { regex: /\b(\d+(?:[.,]\d{1,4})?)\s*(USDC|USDT|SOL|ETH|EUR|GBP|USD)\b/i, groupAmount: 1, groupCurrency: 2 },
  { regex: /\$\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)([kK]\b)?/, currency: 'USD', groupAmount: 1, groupK: 2 },
  { regex: /€\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)([kK]\b)?/, currency: 'EUR', groupAmount: 1, groupK: 2 },
  { regex: /£\s*(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)([kK]\b)?/, currency: 'GBP', groupAmount: 1, groupK: 2 },
];

const clamp = (n, min = 0, max = 100) => Math.max(min, Math.min(max, Math.round(n)));

export function parseReward(text) {
  if (!text || typeof text !== 'string') return null;

  for (const pattern of REWARD_PATTERNS) {
    const match = text.match(pattern.regex);
    if (!match) continue;
    const rawAmount = match[pattern.groupAmount].replace(/,/g, '');
    let amount = Number.parseFloat(rawAmount);
    if (pattern.groupK && match[pattern.groupK]) {
      amount *= 1000;
    }
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const currency = (pattern.currency || match[pattern.groupCurrency]).toUpperCase();
    const rate = APPROX_USD_RATES[currency] ?? 1;
    const approximateUsd = Math.round(amount * rate * 100) / 100;

    return {
      amount,
      currency,
      approximateUsd,
      raw: match[0].trim(),
    };
  }

  return null;
}

export function detectSpamSignals(item = {}, now = new Date()) {
  const flags = [];
  const repo = String(item.repository || '');
  const title = String(item.title || '');
  const stars = Number.isFinite(item.stars) ? item.stars : null;
  const rewardUsd = Number.isFinite(item.rewardUsd)
    ? item.rewardUsd
    : parseReward(`${title} ${item.body || ''}`)?.approximateUsd ?? 0;

  if (AGGREGATOR_REPO_PATTERNS.some((re) => re.test(repo)) || /^\s*\[radar\]/i.test(title)) {
    flags.push('aggregator-bot-repo');
  }

  if (/^\s*\[intake\]/i.test(title)) {
    flags.push('intake-queue-noise');
  }

  if (/^\s*\[bounty\s+proposal\]/i.test(title)) {
    flags.push('bounty-proposal-not-open');
  }

  if (detectPromptInjectionHoneypot(`${title}\n${item.body || ''}`)) {
    flags.push('prompt-injection-honeypot');
  }

  // Matches titles quoting another GitHub issue like "other/repo#123"
  const crossRefMatch = title.match(/\b([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#\d+\b/);
  if (crossRefMatch && crossRefMatch[1].toLowerCase() !== repo.toLowerCase()) {
    flags.push('reposted-cross-reference');
  }

  if (item.archived === true) {
    flags.push('archived-repo');
  }

  if (stars === 0 && rewardUsd > 0) {
    flags.push('ghost-zero-star-cash-claim');
  }

  if (item.pushedAt) {
    const pushedMs = new Date(item.pushedAt).getTime();
    if (Number.isFinite(pushedMs)) {
      const ageDays = (now.getTime() - pushedMs) / (1000 * 60 * 60 * 24);
      if (ageDays > 180) {
        flags.push('stale-repo-over-180d');
      }
    }
  }

  return flags;
}

export const HARD_BLOCK_FLAGS = new Set([
  'aggregator-bot-repo',
  'intake-queue-noise',
  'bounty-proposal-not-open',
  'prompt-injection-honeypot',
  'reposted-cross-reference',
  'archived-repo',
  'ghost-zero-star-cash-claim',
]);

export function scoreOpportunity(item = {}, prefs = {}) {
  const maxTokenBudgetUsd = prefs.maxTokenBudgetUsd ?? 2;
  const minNetEvUsd = prefs.minNetEvUsd ?? 5;
  const now = prefs.now instanceof Date ? prefs.now : new Date();

  const text = `${item.title || ''} ${item.body || ''}`;
  const reward = parseReward(text);
  const rewardUsd = reward?.approximateUsd ?? 0;
  const spamFlags = detectSpamSignals({ ...item, rewardUsd }, now);
  const riskFlags = [...spamFlags];
  const hardBlocked = spamFlags.some((f) => HARD_BLOCK_FLAGS.has(f));

  const stars = Number.isFinite(item.stars) ? item.stars : 0;
  const openPrCount = Number.isFinite(item.openPrCount) ? item.openPrCount : 0;
  const labels = Array.isArray(item.labels) ? item.labels.map((l) => String(l).toLowerCase()) : [];

  const isUnescrowed = UNESCROWED_PATTERN.test(text);
  if (isUnescrowed && !hardBlocked) {
    riskFlags.push('unescrowed-commitment');
  }

  const isCrowded = openPrCount >= 3;
  if (isCrowded) {
    riskFlags.push('crowded-competing-prs');
  }

  // Estimate win probability conservatively when caller does not specify one.
  let winProbability = prefs.winProbability;
  if (!Number.isFinite(winProbability)) {
    winProbability = 0.25;
    if (stars >= 50) winProbability += 0.1;
    if (item.license && item.license !== 'NOASSERTION') winProbability += 0.05;
    if (openPrCount === 0) winProbability += 0.05;
    if (openPrCount > 0) winProbability -= Math.min(0.3, openPrCount * 0.12);
    if (openPrCount >= 10) winProbability = Math.min(winProbability, 0.05);
    if (hardBlocked) winProbability = 0;
    winProbability = Math.max(0, Math.min(0.85, winProbability));
  }

  const expectedPayoutUsd = Math.round(rewardUsd * winProbability * 100) / 100;
  const netEvUsd = Math.round((expectedPayoutUsd - maxTokenBudgetUsd) * 100) / 100;

  // Pillar 1: ROI (0-100)
  let roi = 20;
  if (rewardUsd > 0) {
    const ratio = netEvUsd / Math.max(0.5, maxTokenBudgetUsd);
    roi = clamp(35 + ratio * 6);
    if (netEvUsd < 0) roi = clamp(15 + netEvUsd * 3, 0, 25);
  } else {
    roi = 10;
  }

  // Pillar 2: Trust (0-100)
  let trust = 50;
  if (stars >= 200) trust += 30;
  else if (stars >= 50) trust += 22;
  else if (stars >= 10) trust += 12;
  else if (stars >= 1) trust += 4;
  else trust -= 25;

  if (item.pushedAt) {
    const ageDays = (now.getTime() - new Date(item.pushedAt).getTime()) / (1000 * 60 * 60 * 24);
    if (Number.isFinite(ageDays)) {
      if (ageDays <= 14) trust += 15;
      else if (ageDays <= 60) trust += 8;
      else if (ageDays > 180) trust -= 30;
    }
  }
  if (openPrCount === 0) trust += 5;
  else trust -= Math.min(20, openPrCount * 8);
  trust -= spamFlags.length * 30;
  if (isUnescrowed && !hardBlocked) trust -= 10;
  trust = clamp(trust);

  // Pillar 3: Do Good (0-100)
  let doGood = 35;
  if (item.license && item.license !== 'NOASSERTION') doGood += 30;
  if (GOOD_KEYWORDS.test(text)) doGood += 20;
  if (stars >= 10) doGood += 10;
  if (labels.some((l) => /good first|help wanted|docs|accessibility|security/.test(l))) doGood += 10;
  if (hardBlocked) doGood -= 40;
  doGood = clamp(doGood);

  // Pillar 4: Fun (0-100)
  let fun = 40;
  if (FUN_KEYWORDS.test(text)) fun += 35;
  if (labels.some((l) => /good first|enhancement|feature|mcp|ai|game/.test(l))) fun += 15;
  if (text.length > 40) fun += 5;
  if (hardBlocked) fun -= 35;
  fun = clamp(fun);

  const overall = clamp(roi * 0.35 + trust * 0.35 + doGood * 0.2 + fun * 0.1);

  let verdict = 'SKIP';
  if (!hardBlocked && !isCrowded && rewardUsd > 0 && netEvUsd >= minNetEvUsd && trust >= 50 && overall >= 65) {
    verdict = 'GO';
  } else if (!hardBlocked && overall >= 45 && trust >= 35 && netEvUsd >= 0) {
    verdict = 'CAUTION';
  }

  return {
    repository: item.repository || 'unknown/repo',
    title: item.title || '',
    url: item.url || '',
    stars,
    license: item.license || null,
    pushedAt: item.pushedAt || null,
    createdAt: item.createdAt || null,
    updatedAt: item.updatedAt || null,
    openPrCount,
    labels: item.labels || [],
    reward,
    winProbability: Math.round(winProbability * 100) / 100,
    expectedPayoutUsd,
    netEvUsd,
    pillars: { roi, trust, doGood, fun },
    overall,
    riskFlags,
    verdict,
  };
}
