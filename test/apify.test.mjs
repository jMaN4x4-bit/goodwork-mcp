import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  APIFY_TOOL_EVENTS,
  resolveApifyEventName,
  createApifyCharger,
  createApifyChargerFromEnv,
} from '../src/apify.mjs';
import { createMcpHttpServer } from '../src/http.mjs';

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

async function closeServer(server) {
  if (!server) return;
  await new Promise((resolve) => server.close(() => resolve()));
}

function makeOkResponse(data = {}) {
  return {
    ok: true,
    status: 201,
    async text() {
      return JSON.stringify(data);
    },
  };
}

describe('resolveApifyEventName', () => {
  it('maps each GoodWork MCP tool to its Apify pay-per-event name', () => {
    assert.equal(resolveApifyEventName('scan_all_bounties'), 'bounty-scan-all');
    assert.equal(resolveApifyEventName('scan_github_bounties'), 'bounty-scan-github');
    assert.equal(resolveApifyEventName('score_opportunity'), 'opportunity-score');
    assert.equal(resolveApifyEventName('preflight_ethics_check'), 'ethics-check');
    assert.equal(resolveApifyEventName('generate_mission_prompt'), 'mission-prompt');
    assert.equal(Object.isFrozen(APIFY_TOOL_EVENTS), true);
  });

  it('returns null for unknown tool names', () => {
    assert.equal(resolveApifyEventName('nonexistent_tool'), null);
    assert.equal(resolveApifyEventName(''), null);
  });
});

describe('createApifyChargerFromEnv', () => {
  it('returns null when GOODWORK_APIFY_PPE is unset or disabled even with Apify creds', () => {
    assert.equal(createApifyChargerFromEnv({ APIFY_TOKEN: 'tok', ACTOR_RUN_ID: 'run1' }), null);
    assert.equal(
      createApifyChargerFromEnv({ GOODWORK_APIFY_PPE: '0', APIFY_TOKEN: 'tok', ACTOR_RUN_ID: 'run1' }),
      null,
    );
  });

  it('returns null when GOODWORK_APIFY_PPE=1 but token or run id is missing', () => {
    assert.equal(createApifyChargerFromEnv({ GOODWORK_APIFY_PPE: '1', ACTOR_RUN_ID: 'run1' }), null);
    assert.equal(createApifyChargerFromEnv({ GOODWORK_APIFY_PPE: '1', APIFY_TOKEN: 'tok' }), null);
  });

  it('returns a working charger when GOODWORK_APIFY_PPE=1, APIFY_TOKEN, and ACTOR_RUN_ID are set', async () => {
    const calls = [];
    const charger = createApifyChargerFromEnv(
      { GOODWORK_APIFY_PPE: '1', APIFY_TOKEN: 'tok-env', ACTOR_RUN_ID: 'run-env' },
      async (url, init) => {
        calls.push({ url, init });
        return makeOkResponse({ data: { chargedCount: 1 } });
      },
    );
    assert.equal(typeof charger, 'function');
    const result = await charger({ eventName: 'opportunity-score', requestId: 'req-1' });
    assert.equal(result.charged, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.apify.com/v2/actor-runs/run-env/charge');
  });
});

describe('createApifyCharger', () => {
  it('posts Bearer auth, idempotency-key, and requestId for multi-tenant requests', async () => {
    const calls = [];
    const charge = createApifyCharger({
      token: 'apify_secret',
      actorRunId: 'run/123',
      fetchFn: async (url, init) => {
        calls.push({ url, init });
        return makeOkResponse({ data: { chargedCount: 1, eventChargeLimitReached: false } });
      },
    });

    const out = await charge({
      eventName: 'bounty-scan-all',
      requestId: 'req-42',
      idempotencyKey: 'idem-42',
      count: 1,
    });

    assert.equal(out.charged, true);
    assert.equal(out.status, 201);
    assert.equal(out.eventName, 'bounty-scan-all');
    assert.deepEqual(out.data, { chargedCount: 1, eventChargeLimitReached: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.apify.com/v2/actor-runs/run%2F123/charge');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer apify_secret');
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
    assert.equal(calls[0].init.headers['idempotency-key'], 'idem-42');
    assert.deepEqual(JSON.parse(calls[0].init.body), {
      eventName: 'bounty-scan-all',
      count: 1,
      requestId: 'req-42',
    });
  });

  it('omits requestId when absent for single-tenant compatibility', async () => {
    let sentBody = null;
    let sentKey = '';
    const charge = createApifyCharger({
      token: 'apify_secret',
      actorRunId: 'run-single',
      fetchFn: async (_url, init) => {
        sentBody = JSON.parse(init.body);
        sentKey = init.headers['idempotency-key'];
        return makeOkResponse({});
      },
    });

    await charge({ eventName: 'ethics-check' });
    assert.deepEqual(sentBody, { eventName: 'ethics-check', count: 1 });
    assert.ok(sentKey.endsWith(':ethics-check'));
  });

  it('throws an error with status when Apify returns non-2xx', async () => {
    const charge = createApifyCharger({
      token: 'apify_secret',
      actorRunId: 'run-err',
      fetchFn: async () => ({
        ok: false,
        status: 400,
        async text() {
          return 'Invalid requestId';
        },
      }),
    });

    await assert.rejects(
      () => charge({ eventName: 'ethics-check', requestId: 'expired' }),
      (err) => err.status === 400 && /Invalid requestId/.test(err.message),
    );
  });
});

describe('Streamable HTTP Apify Server Actor integration', () => {
  const servers = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await closeServer(servers.pop());
    }
  });

  it('answers Apify readiness probes with 200 Ready on /, /health, and GET /mcp', async () => {
    const server = createMcpHttpServer({ apiKey: 'must-not-block-probe', rateLimitPerMin: 1 });
    servers.push(server);
    const base = await listen(server);

    for (const path of ['/', '/health', '/mcp']) {
      const res = await fetch(`${base}${path}`, {
        method: 'GET',
        headers: { 'x-apify-container-server-readiness-probe': '1' },
      });
      assert.equal(res.status, 200, `expected 200 for probe on ${path}`);
      assert.equal(await res.text(), 'Ready\n');

      const headRes = await fetch(`${base}${path}`, {
        method: 'HEAD',
        headers: { 'x-apify-container-server-readiness-probe': '1' },
      });
      assert.equal(headRes.status, 200, `expected 200 for HEAD probe on ${path}`);
      assert.equal(await headRes.text(), '');
    }

    const postServer = createMcpHttpServer({ rateLimitPerMin: 10 });
    servers.push(postServer);
    const postBase = await listen(postServer);
    const postRes = await fetch(`${postBase}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-apify-container-server-readiness-probe': '1',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' }),
    });
    assert.equal(postRes.status, 200);
    assert.deepEqual(await postRes.json(), { jsonrpc: '2.0', id: 99, result: {} });
  });

  it('charges successful tools/call requests before returning 200 and skips non-billable or failed calls', async () => {
    const charges = [];
    const scanAllFn = async () => ({
      scannedAt: '2027-01-01T18:00:00.000Z',
      sourceStatus: { github: { ok: true, count: 0 } },
      summary: { totalUnique: 0, vettedCount: 0, goCount: 0, cautionCount: 0, blockedCount: 0, warnings: [] },
      vetted: [],
      blocked: [],
    });

    const server = createMcpHttpServer({
      rateLimitPerMin: 100,
      scanAllFn,
      chargeEventFn: async (evt) => {
        charges.push(evt);
        return { charged: true, data: { chargedCount: 1, eventChargeLimitReached: false } };
      },
    });
    servers.push(server);
    const base = await listen(server);

    const post = (body, headers = {}) => fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Actor-Request-ID': 'req-abc', ...headers },
      body: JSON.stringify(body),
    });

    await fetch(`${base}/health`);
    await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    await post({ jsonrpc: '2.0', id: 2, method: 'ping' });
    await post({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    await post({ jsonrpc: '2.0', id: 4, method: 'prompts/list' });
    const badTool = await (await post({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'unknown_tool', arguments: {} },
    })).json();
    assert.ok(badTool.error);
    assert.equal(charges.length, 0);

    const scoreRes = await post({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'score_opportunity', arguments: { repository: 'acme/a', title: '$100 fix' } },
    });
    assert.equal(scoreRes.status, 200);
    assert.equal(charges.length, 1);
    assert.equal(charges[0].eventName, 'opportunity-score');
    assert.equal(charges[0].requestId, 'req-abc');
    assert.equal(charges[0].count, 1);
    assert.ok(charges[0].idempotencyKey);

    const scanRes = await post({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'scan_all_bounties', arguments: { limit: 5 } },
    });
    assert.equal(scanRes.status, 200);
    assert.equal(charges.length, 2);
    assert.equal(charges[1].eventName, 'bounty-scan-all');
    assert.equal(charges[1].requestId, 'req-abc');
  });

  it('withholds tool results with JSON-RPC -32002 when charge throws or spending limit is reached', async () => {
    const serverThrow = createMcpHttpServer({
      rateLimitPerMin: 100,
      chargeEventFn: async () => {
        throw new Error('charge API down');
      },
    });
    servers.push(serverThrow);
    const baseThrow = await listen(serverThrow);

    const thrownBody = await (await fetch(`${baseThrow}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Actor-Request-ID': 'req-err' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'score_opportunity', arguments: { repository: 'acme/a', title: '$100 fix' } },
      }),
    })).json();
    assert.equal(thrownBody.error.code, -32002);
    assert.equal(thrownBody.result, undefined);

    const serverLimit = createMcpHttpServer({
      rateLimitPerMin: 100,
      chargeEventFn: async () => ({
        charged: true,
        data: { chargedCount: 0, eventChargeLimitReached: true },
      }),
    });
    servers.push(serverLimit);
    const baseLimit = await listen(serverLimit);

    const limitBody = await (await fetch(`${baseLimit}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Actor-Request-ID': 'req-lim' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'score_opportunity', arguments: { repository: 'acme/a', title: '$100 fix' } },
      }),
    })).json();
    assert.equal(limitBody.error.code, -32002);
    assert.equal(limitBody.result, undefined);
  });

  it('unwraps Apify v2 { data } envelope when real createApifyCharger hits spending limit', async () => {
    const charger = createApifyCharger({
      token: 'apify_secret',
      actorRunId: 'run-v2',
      fetchFn: async () => makeOkResponse({
        data: { chargedCount: 0, eventChargeLimitReached: true },
      }),
    });
    const server = createMcpHttpServer({
      rateLimitPerMin: 100,
      chargeEventFn: charger,
    });
    servers.push(server);
    const base = await listen(server);

    const body = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Actor-Request-ID': 'req-v2-lim' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'score_opportunity', arguments: { repository: 'acme/a', title: '$100 fix' } },
      }),
    })).json();

    assert.equal(body.error.code, -32002);
    assert.equal(body.result, undefined);
  });

  it('charges both successful tools/call items in a batch with distinct idempotency keys', async () => {
    const charges = [];
    const server = createMcpHttpServer({
      rateLimitPerMin: 100,
      chargeEventFn: async (evt) => {
        charges.push(evt);
        return { charged: true, data: { chargedCount: 1, eventChargeLimitReached: false } };
      },
    });
    servers.push(server);
    const base = await listen(server);

    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Actor-Request-ID': 'req-batch' },
      body: JSON.stringify([
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'score_opportunity', arguments: { repository: 'acme/a', title: '$100 fix' } },
        },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'score_opportunity', arguments: { repository: 'acme/b', title: '$200 fix' } },
        },
      ]),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.length, 2);
    assert.equal(charges.length, 2);
    assert.notEqual(charges[0].idempotencyKey, charges[1].idempotencyKey);
  });
});
