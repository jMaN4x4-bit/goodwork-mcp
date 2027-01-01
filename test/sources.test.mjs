import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  scanMakeFunBounties,
  scanOpireBounties,
  scanAllBounties,
} from '../src/sources.mjs';

function jsonRes(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return data;
    },
  };
}

describe('scanMakeFunBounties', () => {
  it('parses wrapped and array payloads, tags source, flags unescrowed and paid-entry-fee contests', async () => {
    const now = new Date('2027-01-01T12:00:00Z');
    const fetchFn = async (url) => {
      assert.ok(String(url).includes('make.fun/api/competitions'));
      return jsonRes({
        competitions: [
          {
            slug: 'mcp-tool-build',
            title: 'Build an MCP verification tool',
            prizePoolUsdc: 500,
            escrowed: true,
            entryCount: 1,
            entryFeeUsdc: 0,
            deadline: '2027-01-10T00:00:00Z',
          },
          {
            slug: 'paid-entry-contest',
            title: 'Paid entry coding challenge',
            rewardUsdc: 200,
            escrowed: false,
            entryCount: 0,
            entryFeeUsdc: 5,
            deadline: '2027-01-09T00:00:00Z',
          },
        ],
      });
    };

    const res = await scanMakeFunBounties({
      fetchFn,
      maxTokenBudgetUsd: 2,
      minNetEvUsd: 5,
      allowEntryFees: false,
      now,
    });

    assert.equal(res.length, 2);
    const clean = res.find((i) => i.url.includes('mcp-tool-build'));
    assert.ok(clean);
    assert.equal(clean.source, 'make.fun');
    assert.equal(clean.reward.approximateUsd, 500);
    assert.equal(clean.verdict, 'GO');
    assert.ok(!clean.riskFlags.includes('paid-entry-fee'));
    assert.ok(!clean.riskFlags.includes('unescrowed-commitment'));

    const paid = res.find((i) => i.url.includes('paid-entry-contest'));
    assert.ok(paid);
    assert.equal(paid.source, 'make.fun');
    assert.ok(paid.riskFlags.includes('paid-entry-fee'));
    assert.ok(paid.riskFlags.includes('unescrowed-commitment'));
    assert.equal(paid.verdict, 'SKIP');
  });

  it('handles raw array payloads cleanly', async () => {
    const fetchFn = async () => jsonRes([
      {
        slug: 'cli-sprint',
        title: 'CLI tool speedrun',
        rewardUsdc: 100,
        escrow: true,
        entryCount: 0,
      },
    ]);
    const res = await scanMakeFunBounties({ fetchFn });
    assert.equal(res.length, 1);
    assert.equal(res[0].source, 'make.fun');
    assert.equal(res[0].reward.approximateUsd, 100);
  });
});

describe('scanOpireBounties', () => {
  it('parses rewards, skips pending/zero amounts, and tags source as opire', async () => {
    const fetchFn = async (url) => {
      assert.ok(String(url).includes('api.opire.dev/rewards'));
      return jsonRes({
        rewards: [
          {
            issue_url: 'https://github.com/acme/editor/issues/42',
            title: 'Fix keymap regression',
            amount: 120,
            currency: 'USD',
          },
          {
            issue_url: 'https://github.com/acme/editor/issues/43',
            title: 'Pending price issue',
            amount: 0,
            currency: 'USD',
          },
        ],
      });
    };

    const res = await scanOpireBounties({ fetchFn, maxTokenBudgetUsd: 2, minNetEvUsd: 5 });
    assert.equal(res.length, 1);
    assert.equal(res[0].source, 'opire');
    assert.equal(res[0].repository, 'acme/editor');
    assert.equal(res[0].number, 42);
    assert.equal(res[0].reward.approximateUsd, 120);
  });
});

describe('scanAllBounties', () => {
  it('combines GitHub, make.fun, and Opire, deduplicates by URL, sorts descending, and isolates per-source failures', async () => {
    const now = new Date('2027-01-01T12:00:00Z');
    const sharedUrl = 'https://github.com/acme/shared/issues/10';

    const githubFn = async () => ({
      scannedAt: now.toISOString(),
      summary: { totalUnique: 1, reposEnriched: 1, vettedCount: 1, goCount: 1, cautionCount: 0, blockedCount: 0, warnings: [] },
      vetted: [
        {
          source: 'github',
          repository: 'acme/shared',
          number: 10,
          title: '[BOUNTY $150] CLI test helper',
          url: sharedUrl,
          stars: 120,
          license: 'MIT',
          openPrCount: 0,
          reward: { amount: 150, currency: 'USD', approximateUsd: 150, raw: '$150' },
          netEvUsd: 58,
          overall: 95,
          pillars: { roi: 95, trust: 98, doGood: 90, fun: 90 },
          riskFlags: [],
          verdict: 'GO',
        },
      ],
      blocked: [],
    });

    const fetchFn = async (url) => {
      if (String(url).includes('make.fun')) {
        throw new Error('ECONNREFUSED make.fun');
      }
      if (String(url).includes('api.opire.dev')) {
        return jsonRes([
          { issue_url: sharedUrl, title: 'Duplicate from Opire', amount: 150, currency: 'USD' },
          { issue_url: 'https://github.com/acme/opire-only/issues/7', title: 'Add tests', amount: 90, currency: 'USD' },
        ]);
      }
      return jsonRes([]);
    };

    const res = await scanAllBounties({
      sources: ['github', 'makefun', 'opire'],
      limit: 10,
      maxTokenBudgetUsd: 2,
      minNetEvUsd: 5,
      githubFn,
      fetchFn,
      now,
    });

    assert.equal(res.sourceStatus.github.ok, true);
    assert.equal(res.sourceStatus.makefun.ok, false);
    assert.ok(res.sourceStatus.makefun.error.includes('ECONNREFUSED'));
    assert.equal(res.sourceStatus.opire.ok, true);
    assert.equal(res.summary.totalUnique, 2);
    assert.equal(res.vetted[0].url, sharedUrl);
    assert.equal(res.vetted[0].source, 'github');
    assert.ok(res.vetted[0].overall >= (res.vetted[1]?.overall ?? 0));
    assert.ok(res.vetted.concat(res.blocked).some((i) => i.url === 'https://github.com/acme/opire-only/issues/7'));
  });
});
