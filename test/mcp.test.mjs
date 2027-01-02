import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { scanGithubBounties, fetchIssuePreflightContext } from '../src/github.mjs';
import { handleRpcMessage } from '../src/mcp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.resolve(__dirname, '../bin/goodwork.mjs');

function makeFakeExec() {
  const goodIssue = {
    number: 14,
    title: '[BOUNTY $200] Testing — CLI test suite',
    body: 'Clear acceptance criteria for unit tests.',
    url: 'https://github.com/acme/cli-toolkit/issues/14',
    updatedAt: '2026-12-27T15:43:50Z',
    repository: { name: 'cli-toolkit', nameWithOwner: 'acme/cli-toolkit' },
    labels: [{ name: 'bounty' }, { name: 'good first issue' }],
  };
  const spamIssue = {
    number: 4573,
    title: '[Bounty] [BOUNTY $25] bad-antics/lateralus-lang#2882 — Python port',
    body: 'Reposted issue',
    url: 'https://github.com/spammer/bounty-plaza/issues/4573',
    updatedAt: '2026-12-27T15:45:45Z',
    repository: { name: 'bounty-plaza', nameWithOwner: 'spammer/bounty-plaza' },
    labels: [{ name: 'bounty' }],
  };

  const crowdedIssue = {
    number: 111,
    title: 'Bounty P1 (25 USDC): MCP integration',
    body: 'Well-scoped integration.',
    url: 'https://github.com/crowded/mcp-escrow/issues/111',
    createdAt: '2026-12-25T15:43:02Z',
    updatedAt: '2026-12-27T15:43:02Z',
    repository: { name: 'mcp-escrow', nameWithOwner: 'crowded/mcp-escrow' },
    labels: [{ name: 'bounty' }],
  };

  const proposalIssue = {
    number: 40,
    title: '[Bounty Proposal] Vietnamese (vi) Network + Security — 50 USDT',
    body: 'Self-filed proposal.',
    url: 'https://github.com/D2-Xode/xode-wiki-site/issues/40',
    createdAt: '2026-12-30T15:00:00Z',
    updatedAt: '2026-12-30T15:00:00Z',
    repository: { name: 'xode-wiki-site', nameWithOwner: 'D2-Xode/xode-wiki-site' },
    labels: [{ name: 'bounty' }],
  };

  return (args) => {
    if (args[0] === 'search' && args[1] === 'issues') {
      const joined = args.join(' ');
      if (joined.includes('opire')) {
        // Return duplicate of goodIssue to test deduplication
        return JSON.stringify([goodIssue]);
      }
      if (joined.includes('--sort created')) {
        return JSON.stringify([proposalIssue, { ...goodIssue, createdAt: '2026-12-27T10:00:00Z' }]);
      }
      return JSON.stringify([goodIssue, crowdedIssue, spamIssue]);
    }
    if (args[0] === 'api' && args[1] === 'repos/acme/cli-toolkit') {
      return JSON.stringify({
        stargazers_count: 145,
        archived: false,
        pushed_at: '2026-12-26T12:00:00Z',
        license: { spdx_id: 'MIT' },
      });
    }
    if (args[0] === 'api' && args[1] === 'repos/crowded/mcp-escrow') {
      return JSON.stringify({
        stargazers_count: 15,
        archived: false,
        pushed_at: '2026-12-26T10:00:00Z',
        license: { spdx_id: 'MIT' },
      });
    }
    if (args[0] === 'api' && args[1] === 'repos/spammer/bounty-plaza') {
      return JSON.stringify({
        stargazers_count: 12,
        archived: false,
        pushed_at: '2026-12-27T10:00:00Z',
        license: { spdx_id: 'MIT' },
      });
    }
    if (args[0] === 'api' && args[1] === 'repos/D2-Xode/xode-wiki-site') {
      return JSON.stringify({
        stargazers_count: 20,
        archived: false,
        pushed_at: '2026-12-30T10:00:00Z',
        license: { spdx_id: 'MIT' },
      });
    }
    if (args[0] === 'api' && args[1] === 'repos/acme/cli-toolkit/issues/14') {
      return JSON.stringify({
        number: 14,
        title: goodIssue.title,
        state: 'open',
      });
    }
    if (args[0] === 'api' && args[1].startsWith('search/issues?q=')) {
      if (args[1].includes('crowded%2Fmcp-escrow') && args[1].includes('%22%23111%22')) {
        return JSON.stringify({ total_count: 41, items: [] });
      }
      return JSON.stringify({ total_count: 0, items: [] });
    }
    throw new Error(`Unexpected gh args: ${args.join(' ')}`);
  };
}

describe('scanGithubBounties', () => {
  it('deduplicates, enriches only non-spam repos, runs --sort created, checks competing PRs, and blocks proposals', () => {
    const searchCalls = [];
    const enrichedRepos = [];
    const baseExec = makeFakeExec();
    const spyExec = (args) => {
      if (args[0] === 'search' && args[1] === 'issues') {
        searchCalls.push(args.join(' '));
      }
      if (args[0] === 'api' && /^repos\/[^/]+\/[^/]+$/.test(args[1])) {
        enrichedRepos.push(args[1]);
      }
      return baseExec(args);
    };

    const result = scanGithubBounties({
      limit: 10,
      maxTokenBudgetUsd: 2,
      minNetEvUsd: 5,
      execFn: spyExec,
      now: new Date('2026-12-27T16:00:00Z'),
    });

    assert.ok(searchCalls.some((c) => c.includes('--sort created') && c.includes('createdAt')), 'expected --sort created search with createdAt');
    assert.ok(!enrichedRepos.includes('repos/spammer/bounty-plaza'), 'should skip enriching obvious spam aggregator repos');
    assert.ok(!enrichedRepos.includes('repos/D2-Xode/xode-wiki-site'), 'should skip enriching [Bounty Proposal] repos');

    assert.equal(result.summary.totalUnique, 4);
    assert.equal(result.summary.vettedCount, 1);
    assert.equal(result.summary.blockedCount, 3);
    assert.equal(result.vetted[0].repository, 'acme/cli-toolkit');
    assert.equal(result.vetted[0].verdict, 'GO');
    assert.equal(result.vetted[0].openPrCount, 0);

    const crowded = result.blocked.find((i) => i.repository === 'crowded/mcp-escrow');
    assert.ok(crowded, 'crowded repo should be downgraded into blocked');
    assert.equal(crowded.openPrCount, 41);
    assert.ok(crowded.riskFlags.includes('crowded-competing-prs'));
    assert.equal(crowded.verdict, 'SKIP');

    const proposal = result.blocked.find((i) => i.repository === 'D2-Xode/xode-wiki-site');
    assert.ok(proposal, 'proposal issue should be blocked');
    assert.equal(proposal.createdAt, '2026-12-30T15:00:00Z');
    assert.ok(proposal.riskFlags.includes('bounty-proposal-not-open'));
    assert.equal(proposal.verdict, 'SKIP');

    const spam = result.blocked.find((i) => i.repository === 'spammer/bounty-plaza');
    assert.ok(spam);
    assert.equal(spam.verdict, 'SKIP');
  });

  it('fetches preflight context using quoted exact #N issue reference', () => {
    const seenUrls = [];
    const baseExec = makeFakeExec();
    const spyExec = (args) => {
      if (args[0] === 'api' && args[1].startsWith('search/issues?q=')) {
        seenUrls.push(args[1]);
      }
      return baseExec(args);
    };
    const ctx = fetchIssuePreflightContext('acme/cli-toolkit', 14, spyExec);
    assert.equal(ctx.repo, 'acme/cli-toolkit');
    assert.equal(ctx.issueNumber, 14);
    assert.equal(ctx.archived, false);
    assert.equal(ctx.license, 'MIT');
    assert.equal(ctx.competingOpenPrs, 0);
    assert.equal(seenUrls.length, 1);
    assert.ok(seenUrls[0].includes('%22%2314%22'), `Expected quoted #14 in ${seenUrls[0]}`);
  });
});

describe('handleRpcMessage', () => {
  it('handles initialize, notifications/initialized, ping, tools/list, prompts/list, and unknown method', () => {
    const init = handleRpcMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    });
    assert.equal(init.result.protocolVersion, '2024-11-05');
    assert.equal(init.result.serverInfo.name, 'goodwork-mcp');

    const notif = handleRpcMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(notif, null);

    const ping = handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
    assert.deepEqual(ping.result, {});

    const tools = handleRpcMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const names = tools.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'generate_mission_prompt',
      'preflight_ethics_check',
      'scan_all_bounties',
      'scan_github_bounties',
      'score_opportunity',
    ]);

    const prompts = handleRpcMessage({ jsonrpc: '2.0', id: 4, method: 'prompts/list' });
    const promptNames = prompts.result.prompts.map((p) => p.name).sort();
    assert.deepEqual(promptNames, [
      'goodwork-makefun',
      'goodwork-oss-bounty',
      'goodwork-universal',
    ]);

    const err = handleRpcMessage({ jsonrpc: '2.0', id: 5, method: 'does/notExist' });
    assert.equal(err.error.code, -32601);
  });

  it('executes score_opportunity, preflight_ethics_check, generate_mission_prompt, and prompts/get', () => {
    const scored = handleRpcMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'score_opportunity',
        arguments: {
          repository: 'acme/cool-tool',
          title: '[BOUNTY $150] CLI plugin tests',
          stars: 200,
          license: 'MIT',
          maxTokenBudgetUsd: 2,
          minNetEvUsd: 5,
        },
      },
    });
    const parsedScore = JSON.parse(scored.result.content[0].text);
    assert.equal(parsedScore.verdict, 'GO');

    const ethics = handleRpcMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'preflight_ethics_check',
        arguments: {
          repo: 'acme/cool-tool',
          archived: false,
          license: 'MIT',
          competingOpenPrs: 0,
          testsPassing: true,
          aiDisclosure: true,
          entryFeeUsd: 0,
          maxSpendUsd: 0,
          humanApprovedWrite: false,
        },
      },
    });
    const parsedEthics = JSON.parse(ethics.result.content[0].text);
    assert.equal(parsedEthics.status, 'HOLD_FOR_HUMAN');

    const promptTool = handleRpcMessage({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'generate_mission_prompt',
        arguments: { mode: 'makefun', maxTokenBudgetUsd: 1.5, minNetEvUsd: 5, maxMinutes: 30 },
      },
    });
    assert.ok(promptTool.result.content[0].text.includes('$1.50'));

    const promptGet = handleRpcMessage({
      jsonrpc: '2.0',
      id: 13,
      method: 'prompts/get',
      params: { name: 'goodwork-oss-bounty', arguments: { maxTokenBudgetUsd: '2' } },
    });
    assert.ok(promptGet.result.messages[0].content.text.includes('GitHub Open-Source'));
  });
});

describe('MCP stdio end-to-end', () => {
  it('speaks valid newline-delimited JSON-RPC over stdio', async () => {
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'score_opportunity',
          arguments: { repository: 'acme/demo', title: '$100 tool', stars: 80, license: 'MIT' },
        },
      },
      { jsonrpc: '2.0', id: 4, method: 'prompts/get', params: { name: 'goodwork-universal' } },
    ];

    const stdout = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [BIN_PATH, 'mcp'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.stderr.on('data', (d) => { err += d.toString(); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(`Exited ${code}: ${err}`));
        else resolve(out);
      });
      for (const m of messages) {
        child.stdin.write(`${JSON.stringify(m)}\n`);
      }
      child.stdin.end();
    });

    const lines = stdout.trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(lines.length, 4);
    assert.equal(lines[0].id, 1);
    assert.equal(lines[0].result.serverInfo.name, 'goodwork-mcp');
    assert.equal(lines[1].id, 2);
    assert.equal(lines[1].result.tools.length, 5);
    assert.equal(lines[2].id, 3);
    assert.equal(JSON.parse(lines[2].result.content[0].text).verdict, 'GO');
    assert.equal(lines[3].id, 4);
    assert.ok(lines[3].result.messages[0].content.text.includes('Make Profits'));
  });
});
