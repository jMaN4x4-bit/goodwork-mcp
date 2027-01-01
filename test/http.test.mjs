import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { scanGithubBountiesRest } from '../src/github-rest.mjs';
import { createMcpHttpServer } from '../src/http.mjs';

function makeJsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return data;
    },
    async text() {
      return JSON.stringify(data);
    },
  };
}

function makeFakeFetch() {
  const seen = [];
  const goodIssue = {
    number: 14,
    title: '[BOUNTY $200] Testing — CLI test suite',
    body: 'Clear acceptance criteria.',
    html_url: 'https://github.com/acme/cli-toolkit/issues/14',
    created_at: '2026-12-27T10:00:00Z',
    updated_at: '2026-12-27T15:43:50Z',
    repository_url: 'https://api.github.com/repos/acme/cli-toolkit',
    labels: [{ name: 'bounty' }, { name: 'good first issue' }],
  };
  const spamIssue = {
    number: 4573,
    title: '[Bounty] [BOUNTY $25] bad-antics/lateralus-lang#2882 — Python port',
    body: 'Reposted issue.',
    html_url: 'https://github.com/spammer/bounty-plaza/issues/4573',
    created_at: '2026-12-27T12:00:00Z',
    updated_at: '2026-12-27T15:45:45Z',
    repository_url: 'https://api.github.com/repos/spammer/bounty-plaza',
    labels: [{ name: 'bounty' }],
  };
  const crowdedIssue = {
    number: 111,
    title: 'Bounty P1 (25 USDC): MCP integration',
    body: 'MCP bounty.',
    html_url: 'https://github.com/crowded/mcp-escrow/issues/111',
    created_at: '2026-12-25T15:43:02Z',
    updated_at: '2026-12-27T15:43:02Z',
    repository_url: 'https://api.github.com/repos/crowded/mcp-escrow',
    labels: [{ name: 'bounty' }],
  };

  const fetchFn = async (url, init = {}) => {
    seen.push({ url: String(url), headers: init.headers || {} });
    const u = String(url);

    if (u.includes('/search/issues?') && u.includes('sort=created')) {
      return makeJsonResponse({ items: [goodIssue, spamIssue] });
    }
    if (u.includes('/search/issues?') && u.includes('sort=updated')) {
      return makeJsonResponse({ items: [goodIssue, crowdedIssue] });
    }
    if (u.includes('/search/issues?') && u.includes('type%3Apr')) {
      if (u.includes('crowded%2Fmcp-escrow') && u.includes('%22%23111%22')) {
        return makeJsonResponse({ total_count: 41, items: [] });
      }
      return makeJsonResponse({ total_count: 0, items: [] });
    }
    if (u.endsWith('/repos/acme/cli-toolkit')) {
      return makeJsonResponse({
        stargazers_count: 145,
        archived: false,
        pushed_at: '2026-12-26T12:00:00Z',
        license: { spdx_id: 'MIT' },
      });
    }
    if (u.endsWith('/repos/crowded/mcp-escrow')) {
      return makeJsonResponse({
        stargazers_count: 15,
        archived: false,
        pushed_at: '2026-12-26T10:00:00Z',
        license: { spdx_id: 'MIT' },
      });
    }
    return makeJsonResponse({ message: 'Not found' }, 404);
  };

  return { fetchFn, seen };
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve) => server.close(() => resolve()));
}

describe('scanGithubBountiesRest', () => {
  it('fetches created & updated REST searches, skips spam repo enrichment, checks competing PRs, and sends Bearer token', async () => {
    const { fetchFn, seen } = makeFakeFetch();
    const res = await scanGithubBountiesRest({
      limit: 10,
      maxTokenBudgetUsd: 2,
      minNetEvUsd: 5,
      token: 'ghp_test_token',
      fetchFn,
      now: new Date('2026-12-27T16:00:00Z'),
    });

    assert.ok(seen.some((s) => s.url.includes('sort=created')));
    assert.ok(seen.some((s) => s.url.includes('sort=updated')));
    assert.ok(seen.every((s) => s.headers.Authorization === 'Bearer ghp_test_token'));
    assert.ok(!seen.some((s) => s.url.endsWith('/repos/spammer/bounty-plaza')));

    assert.equal(res.summary.totalUnique, 3);
    assert.equal(res.summary.vettedCount, 1);
    assert.equal(res.summary.blockedCount, 2);
    assert.equal(res.vetted[0].repository, 'acme/cli-toolkit');
    assert.equal(res.vetted[0].verdict, 'GO');
    assert.equal(res.vetted[0].openPrCount, 0);

    const crowded = res.blocked.find((i) => i.repository === 'crowded/mcp-escrow');
    assert.ok(crowded);
    assert.equal(crowded.openPrCount, 41);
    assert.equal(crowded.verdict, 'SKIP');
  });
});

describe('Streamable HTTP MCP server', () => {
  const servers = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await closeServer(servers.pop());
    }
  });

  it('serves health, discovery, CORS, initialize negotiation, notifications, tools, batches, SSE, errors, GET 405, and DELETE 204', async () => {
    const fakeScan = async (args) => ({
      scannedAt: '2026-12-31T05:00:00.000Z',
      summary: { totalUnique: 1, reposEnriched: 1, vettedCount: 1, goCount: 1, cautionCount: 0, blockedCount: 0, warnings: [] },
      vetted: [{ repository: 'acme/live', limitEcho: args.limit, verdict: 'GO' }],
      blocked: [],
    });

    const server = createMcpHttpServer({ scanFn: fakeScan, rateLimitPerMin: 100 });
    servers.push(server);
    const base = await listen(server);

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      status: 'ok',
      server: 'goodwork-mcp',
      transport: 'streamable-http',
      tools: 5,
      prompts: 3,
    });

    const root = await fetch(`${base}/`);
    assert.equal(root.status, 200);
    const rootJson = await root.json();
    assert.equal(rootJson.endpoints.mcp, '/mcp');
    assert.equal(rootJson.endpoints.health, '/health');

    const wk = await fetch(`${base}/.well-known/mcp.json`);
    assert.equal(wk.status, 200);

    const opts = await fetch(`${base}/mcp`, { method: 'OPTIONS' });
    assert.equal(opts.status, 204);
    assert.ok(opts.headers.get('access-control-allow-origin'));

    const init = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      }),
    });
    assert.equal(init.status, 200);
    assert.equal(init.headers.get('mcp-protocol-version'), '2025-03-26');
    const initJson = await init.json();
    assert.equal(initJson.result.protocolVersion, '2025-03-26');

    const notif = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notif.status, 202);
    assert.equal(await notif.text(), '');

    const toolsRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    const toolsJson = await toolsRes.json();
    assert.equal(toolsJson.result.tools.length, 5);

    const promptsRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'prompts/list' }),
    });
    const promptsJson = await promptsRes.json();
    assert.equal(promptsJson.result.prompts.length, 3);

    const scanCall = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'scan_github_bounties', arguments: { limit: 7 } },
      }),
    });
    const scanCallJson = await scanCall.json();
    assert.equal(JSON.parse(scanCallJson.result.content[0].text).vetted[0].limitEcho, 7);

    const scoreCall = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'score_opportunity',
          arguments: { repository: 'acme/tool', title: '$150 tool', stars: 100, license: 'MIT' },
        },
      }),
    });
    const scoreCallJson = await scoreCall.json();
    assert.equal(JSON.parse(scoreCallJson.result.content[0].text).verdict, 'GO');

    const batchRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 6, method: 'ping' },
        { jsonrpc: '2.0', id: 7, method: 'tools/list' },
      ]),
    });
    assert.equal(batchRes.status, 200);
    const batchJson = await batchRes.json();
    assert.equal(batchJson.length, 2);
    assert.deepEqual(batchJson[0].result, {});
    assert.equal(batchJson[1].result.tools.length, 5);

    const sseRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'ping' }),
    });
    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));
    const sseText = await sseRes.text();
    assert.match(sseText, /^event: message\ndata: .+\n\n$/);

    const badJson = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    assert.equal(badJson.status, 400);
    const badJsonBody = await badJson.json();
    assert.equal(badJsonBody.error.code, -32700);

    const getMcp = await fetch(`${base}/mcp`, { method: 'GET' });
    assert.equal(getMcp.status, 405);
    assert.ok(getMcp.headers.get('allow'));

    const delMcp = await fetch(`${base}/mcp`, { method: 'DELETE' });
    assert.equal(delMcp.status, 204);
  });

  it('enforces constant-time API key auth while keeping /health public', async () => {
    const server = createMcpHttpServer({ apiKey: 'secret-test-key', rateLimitPerMin: 100 });
    servers.push(server);
    const base = await listen(server);

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);

    const unauth = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    assert.equal(unauth.status, 401);

    const bearer = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-test-key' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    assert.equal(bearer.status, 200);

    const xKey = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'secret-test-key' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
    });
    assert.equal(xKey.status, 200);
  });

  it('enforces per-IP sliding rate limiting with 429 and Retry-After', async () => {
    const server = createMcpHttpServer({ rateLimitPerMin: 2 });
    servers.push(server);
    const base = await listen(server);

    const call = () => fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });

    assert.equal((await call()).status, 200);
    assert.equal((await call()).status, 200);
    const third = await call();
    assert.equal(third.status, 429);
    assert.ok(third.headers.get('retry-after'));
  });

  it('dispatches scan_all_bounties and caches repeated identical scan calls within cacheTtlMs', async () => {
    let calls = 0;
    const scanAllFn = async (args) => {
      calls += 1;
      return {
        scannedAt: '2027-01-01T13:00:00.000Z',
        sourceStatus: { github: { ok: true, count: 1 } },
        summary: { totalUnique: 1, vettedCount: 1, goCount: 1, cautionCount: 0, blockedCount: 0, warnings: [] },
        vetted: [{ repository: 'acme/multi', sourcesEcho: args.sources, callNumber: calls, verdict: 'GO' }],
        blocked: [],
      };
    };

    const server = createMcpHttpServer({ scanAllFn, cacheTtlMs: 60_000, rateLimitPerMin: 100 });
    servers.push(server);
    const base = await listen(server);

    const reqBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'scan_all_bounties', arguments: { sources: ['github', 'opire'], limit: 5 } },
    });

    const first = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: reqBody,
    })).json();
    const second = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: reqBody,
    })).json();

    assert.equal(calls, 1);
    const d1 = JSON.parse(first.result.content[0].text);
    const d2 = JSON.parse(second.result.content[0].text);
    assert.equal(d1.vetted[0].callNumber, 1);
    assert.equal(d2.vetted[0].callNumber, 1);
    assert.deepEqual(d1.vetted[0].sourcesEcho, ['github', 'opire']);
  });
});
