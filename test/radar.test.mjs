import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterNewGoAlerts,
  formatRadarIssue,
  runRadarAlert,
} from '../scripts/radar-alert.mjs';

const sampleScan = {
  scannedAt: '2026-12-31T04:00:00.000Z',
  summary: { totalUnique: 12, reposEnriched: 8, prChecksRun: 2, vettedCount: 2, goCount: 2, cautionCount: 0, blockedCount: 10, warnings: [] },
  vetted: [
    {
      repository: 'acme/devtools',
      number: 99,
      title: '[BOUNTY $150] Add JSON schema validator',
      url: 'https://github.com/acme/devtools/issues/99',
      stars: 210,
      license: 'MIT',
      openPrCount: 0,
      reward: { raw: '$150', approximateUsd: 150 },
      netEvUsd: 58,
      overall: 88,
      pillars: { roi: 95, trust: 92, doGood: 85, fun: 75 },
      riskFlags: ['unescrowed-commitment'],
      verdict: 'GO',
    },
    {
      repository: 'other/repo',
      number: 12,
      title: '[BOUNTY $80] Already reported',
      url: 'https://github.com/other/repo/issues/12',
      stars: 90,
      license: 'MIT',
      openPrCount: 0,
      reward: { raw: '$80', approximateUsd: 80 },
      netEvUsd: 30,
      overall: 76,
      pillars: { roi: 75, trust: 80, doGood: 80, fun: 60 },
      riskFlags: [],
      verdict: 'GO',
    },
    {
      repository: 'crowded/repo',
      number: 5,
      title: '[BOUNTY $60] Has open PR',
      url: 'https://github.com/crowded/repo/issues/5',
      stars: 50,
      license: 'MIT',
      openPrCount: 1,
      reward: { raw: '$60', approximateUsd: 60 },
      netEvUsd: 12,
      overall: 68,
      pillars: { roi: 60, trust: 70, doGood: 75, fun: 55 },
      riskFlags: [],
      verdict: 'GO',
    },
  ],
  blocked: [],
};

describe('filterNewGoAlerts', () => {
  it('keeps only GO issues with zero competing PRs not already present in existing issue bodies', () => {
    const existing = ['Previously alerted: https://github.com/other/repo/issues/12'];
    const alerts = filterNewGoAlerts(sampleScan, existing);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].url, 'https://github.com/acme/devtools/issues/99');
  });
});

describe('formatRadarIssue', () => {
  it('formats markdown digest with url, reward, Net EV, score, license, and risk flags', () => {
    const alerts = filterNewGoAlerts(sampleScan, ['https://github.com/other/repo/issues/12']);
    const body = formatRadarIssue(alerts, sampleScan.scannedAt);
    assert.ok(body.includes('https://github.com/acme/devtools/issues/99'));
    assert.ok(body.includes('$150'));
    assert.ok(body.includes('$58.00'));
    assert.ok(body.includes('88/100'));
    assert.ok(body.includes('MIT'));
    assert.ok(body.includes('unescrowed-commitment'));
    assert.ok(body.includes('2026-12-31T04:00:00.000Z'));
  });
});

describe('runRadarAlert', () => {
  it('stays quiet and never creates an issue when no new GO alerts exist', () => {
    const calls = [];
    const res = runRadarAlert({
      repo: 'jMaN4x4-bit/goodwork-mcp',
      dryRun: false,
      scanFn: () => ({ ...sampleScan, vetted: [] }),
      execFn: (args) => {
        calls.push(args);
        if (args[0] === 'issue' && args[1] === 'list') return '[]';
        throw new Error(`Unexpected gh call: ${args.join(' ')}`);
      },
    });
    assert.equal(res.created, false);
    assert.equal(res.newAlerts.length, 0);
    assert.ok(!calls.some((c) => c[0] === 'issue' && c[1] === 'create'));
  });

  it('creates a labeled issue via array args when new GO alerts exist', () => {
    const calls = [];
    const res = runRadarAlert({
      repo: 'jMaN4x4-bit/goodwork-mcp',
      dryRun: false,
      scanFn: () => sampleScan,
      execFn: (args) => {
        calls.push(args);
        if (args[0] === 'issue' && args[1] === 'list') {
          return JSON.stringify([{ body: 'https://github.com/other/repo/issues/12' }]);
        }
        if (args[0] === 'label' && args[1] === 'create') {
          throw new Error('label already exists');
        }
        if (args[0] === 'issue' && args[1] === 'create') {
          return 'https://github.com/jMaN4x4-bit/goodwork-mcp/issues/7\n';
        }
        throw new Error(`Unexpected gh call: ${args.join(' ')}`);
      },
    });

    assert.equal(res.created, true);
    assert.equal(res.url, 'https://github.com/jMaN4x4-bit/goodwork-mcp/issues/7');
    assert.equal(res.newAlerts.length, 1);

    const createCall = calls.find((c) => c[0] === 'issue' && c[1] === 'create');
    assert.ok(Array.isArray(createCall));
    assert.ok(createCall.includes('-R') && createCall.includes('jMaN4x4-bit/goodwork-mcp'));
    assert.ok(createCall.includes('--label') && createCall.includes('bounty-radar'));
    assert.ok(createCall.includes('--title') && createCall.includes('--body'));
  });

  it('returns preview payload without creating an issue in dryRun mode', () => {
    const calls = [];
    const res = runRadarAlert({
      repo: 'jMaN4x4-bit/goodwork-mcp',
      dryRun: true,
      scanFn: () => sampleScan,
      execFn: (args) => {
        calls.push(args);
        if (args[0] === 'issue' && args[1] === 'list') return '[]';
        throw new Error(`Unexpected write in dryRun: ${args.join(' ')}`);
      },
    });
    assert.equal(res.created, false);
    assert.equal(res.dryRun, true);
    assert.equal(res.newAlerts.length, 2);
    assert.ok(res.title.includes('2'));
    assert.ok(res.body.includes('acme/devtools#99'));
    assert.ok(!calls.some((c) => c[1] === 'create'));
  });
});
