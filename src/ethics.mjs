import { detectPromptInjectionHoneypot } from './scoring.mjs';

export const OSI_LICENSES = Object.freeze([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  'MPL-2.0',
  'GPL-2.0',
  'GPL-3.0',
  'LGPL-2.1',
  'LGPL-3.0',
  'AGPL-3.0',
  'Unlicense',
  '0BSD',
  'CC0-1.0',
]);

export function preflightEthicsCheck(context = {}) {
  const checks = [];
  const reasons = [];
  let hasBlock = false;
  let hasHold = false;

  const addCheck = (id, label, status, detail) => {
    checks.push({ id, label, status, detail });
    if (status === 'BLOCK') {
      hasBlock = true;
      reasons.push(detail);
    } else if (status === 'HOLD') {
      hasHold = true;
      reasons.push(detail);
    }
  };

  const issueText = `${context.title || context.issueTitle || ''}\n${context.body || context.issueBody || ''}`;
  if (detectPromptInjectionHoneypot(issueText)) {
    addCheck(
      'prompt_injection_honeypot',
      'No prompt-injection honeypot',
      'BLOCK',
      'Issue text attempts prompt/secret exfiltration; hard-blocked as a honeypot.',
    );
  } else {
    addCheck(
      'prompt_injection_honeypot',
      'No prompt-injection honeypot',
      'PASS',
      'No prompt-injection or secret-exfiltration lure detected.',
    );
  }

  if (context.archived === true) {
    addCheck('repo_active', 'Repository is active', 'BLOCK', 'Repository is archived; do not open PRs.');
  } else {
    addCheck('repo_active', 'Repository is active', 'PASS', 'Repository accepts contributions.');
  }

  const competing = Number(context.competingOpenPrs ?? 0);
  if (competing > 0) {
    addCheck(
      'no_duplicate_pr',
      'No duplicate/competing open PRs',
      'BLOCK',
      `Detected ${competing} competing open PR(s) referencing this issue; avoid duplicate noise.`,
    );
  } else {
    addCheck('no_duplicate_pr', 'No duplicate/competing open PRs', 'PASS', 'No competing open PRs found.');
  }

  if (context.testsPassing === false) {
    addCheck('tests_verified', 'Automated tests verified', 'BLOCK', 'Tests are not passing or unverified; fix locally first.');
  } else {
    addCheck('tests_verified', 'Automated tests verified', 'PASS', 'Automated tests verified green.');
  }

  const entryFee = Number(context.entryFeeUsd ?? 0);
  const maxSpend = Number(context.maxSpendUsd ?? 0);
  if (entryFee > maxSpend) {
    addCheck(
      'spend_cap',
      'Spend within cap',
      'BLOCK',
      `Entry fee/spend ($${entryFee.toFixed(2)}) exceeds approved cap ($${maxSpend.toFixed(2)}).`,
    );
  } else {
    addCheck(
      'spend_cap',
      'Spend within cap',
      'PASS',
      `Spend ($${entryFee.toFixed(2)}) is within cap ($${maxSpend.toFixed(2)}).`,
    );
  }

  const license = context.license ? String(context.license) : null;
  if (!license || !OSI_LICENSES.includes(license)) {
    addCheck(
      'osi_license',
      'OSI-approved license',
      'HOLD',
      `Repository license (${license || 'missing'}) is not verified OSI-approved; hold for human review.`,
    );
  } else {
    addCheck('osi_license', 'OSI-approved license', 'PASS', `Verified OSI license: ${license}.`);
  }

  if (context.aiDisclosure === false) {
    addCheck(
      'ai_disclosure',
      'Transparent AI disclosure',
      'HOLD',
      'AI assistance disclosure is disabled; confirm repository policy and disclose transparently.',
    );
  } else {
    addCheck('ai_disclosure', 'Transparent AI disclosure', 'PASS', 'AI assistance will be transparently disclosed.');
  }

  if (context.humanApprovedWrite === false) {
    addCheck(
      'human_signoff',
      'Human approval for external writes',
      'HOLD',
      'External write (PR/publish/payout claim) awaits explicit human sign-off.',
    );
  } else {
    addCheck('human_signoff', 'Human approval for external writes', 'PASS', 'Human sign-off confirmed.');
  }

  const status = hasBlock ? 'BLOCK' : hasHold ? 'HOLD_FOR_HUMAN' : 'APPROVE';
  return { status, checks, reasons };
}
