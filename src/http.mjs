import http from 'node:http';
import crypto from 'node:crypto';
import {
  SERVER_INFO,
  PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  TOOLS,
  PROMPT_CATALOG,
  handleRpcMessage,
} from './mcp.mjs';
import { scanGithubBountiesRest } from './github-rest.mjs';
import { scanAllBounties } from './sources.mjs';
import { resolveApifyEventName } from './apify.mjs';

function timingSafeMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractApiKey(req) {
  const xKey = req.headers['x-api-key'];
  if (typeof xKey === 'string' && xKey.trim()) return xKey.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function setCorsHeaders(res, corsOrigin) {
  res.setHeader('Access-Control-Allow-Origin', corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization, x-api-key, MCP-Protocol-Version, Mcp-Session-Id, X-Actor-Request-ID, X-Apify-Authorization');
  res.setHeader('Access-Control-Expose-Headers', 'MCP-Protocol-Version, Mcp-Session-Id, Retry-After');
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendSse(res, status, payload, extraHeaders = {}) {
  const body = `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
  res.writeHead(status, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readBody(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > maxBodyBytes) {
        tooLarge = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

function createRateLimiter(rateLimitPerMin) {
  const buckets = new Map();
  const windowMs = 60_000;

  return function check(ip) {
    if (!Number.isFinite(rateLimitPerMin) || rateLimitPerMin <= 0) {
      return { allowed: true, retryAfterSec: 0 };
    }
    const now = Date.now();
    const key = ip || 'unknown';
    const existing = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (existing.length >= rateLimitPerMin) {
      const oldest = existing[0];
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      buckets.set(key, existing);
      return { allowed: false, retryAfterSec };
    }
    existing.push(now);
    buckets.set(key, existing);
    if (buckets.size > 1000) {
      for (const [k, list] of buckets.entries()) {
        if (!list.length || now - list[list.length - 1] >= windowMs) {
          buckets.delete(k);
        }
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  };
}

function prefersSseOnly(acceptHeader) {
  const accept = String(acceptHeader || '').toLowerCase();
  return accept.includes('text/event-stream') && !accept.includes('application/json');
}

function createTtlCache(ttlMs) {
  const store = new Map();
  return {
    get(key) {
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) return null;
      const entry = store.get(key);
      if (!entry) return null;
      if (Date.now() >= entry.expiresAt) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key, value) {
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) return;
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      if (store.size > 200) {
        const now = Date.now();
        for (const [k, v] of store.entries()) {
          if (now >= v.expiresAt) store.delete(k);
        }
      }
    },
  };
}

function stableCacheKey(toolName, args = {}) {
  const sorted = Object.keys(args || {})
    .sort()
    .reduce((acc, k) => {
      acc[k] = args[k];
      return acc;
    }, {});
  return `${toolName}:${JSON.stringify(sorted)}`;
}

async function handleOneRpc(msg, { scanFn, scanAllFn, cache }) {
  if (
    msg
    && typeof msg === 'object'
    && msg.method === 'tools/call'
    && (msg.params?.name === 'scan_github_bounties' || msg.params?.name === 'scan_all_bounties')
    && Object.prototype.hasOwnProperty.call(msg, 'id')
    && msg.id !== undefined
  ) {
    try {
      const toolName = msg.params.name;
      const a = msg.params.arguments || {};
      const key = stableCacheKey(toolName, a);
      let scan = cache.get(key);
      if (!scan) {
        scan = toolName === 'scan_all_bounties'
          ? await scanAllFn({
              sources: a.sources,
              limit: a.limit,
              maxTokenBudgetUsd: a.maxTokenBudgetUsd,
              minNetEvUsd: a.minNetEvUsd,
              allowEntryFees: a.allowEntryFees,
            })
          : await scanFn({
              limit: a.limit,
              maxTokenBudgetUsd: a.maxTokenBudgetUsd,
              minNetEvUsd: a.minNetEvUsd,
            });
        cache.set(key, scan);
      }
      return {
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: JSON.stringify(scan, null, 2) }] },
      };
    } catch (e) {
      return {
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32000, message: e.message || 'Scan failed' },
      };
    }
  }
  return handleRpcMessage(msg);
}

function buildDiscoveryDocument() {
  return {
    name: SERVER_INFO.name,
    version: SERVER_INFO.version,
    description: 'Zero-dependency MCP server for ethical AI bounty hunting and value creation (Make Profits, Have Fun, Do Good, Be Good).',
    transport: 'streamable-http',
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    endpoints: {
      mcp: '/mcp',
      health: '/health',
      discovery: '/.well-known/mcp.json',
    },
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
    prompts: PROMPT_CATALOG.map((p) => ({ name: p.name, description: p.description })),
  };
}

async function chargeIfNeeded(reqItem, resItem, { chargeEventFn, requestId, callIndex }) {
  if (
    !chargeEventFn
    || !resItem
    || reqItem?.method !== 'tools/call'
    || resItem.error
    || resItem.result?.isError
  ) {
    return resItem;
  }

  const eventName = resolveApifyEventName(reqItem.params?.name);
  if (!eventName) return resItem;

  const idempotencyKey = `${requestId || crypto.randomUUID()}:${eventName}:${callIndex}`;
  try {
    const chargeResult = await chargeEventFn({
      eventName,
      requestId,
      idempotencyKey,
      count: 1,
    });
    if (
      chargeResult?.data?.eventChargeLimitReached === true
      && Number(chargeResult?.data?.chargedCount ?? 0) === 0
    ) {
      return {
        jsonrpc: '2.0',
        id: reqItem.id ?? null,
        error: { code: -32002, message: 'Apify spending limit reached for tool call.' },
      };
    }
    return resItem;
  } catch {
    return {
      jsonrpc: '2.0',
      id: reqItem.id ?? null,
      error: { code: -32002, message: 'Apify pay-per-event charge failed; result withheld.' },
    };
  }
}

export function createMcpHttpServer({
  apiKey = '',
  corsOrigin = '*',
  rateLimitPerMin = 60,
  maxBodyBytes = 1048576,
  cacheTtlMs = 300_000,
  scanFn = scanGithubBountiesRest,
  scanAllFn = scanAllBounties,
  chargeEventFn = null,
} = {}) {
  const checkRateLimit = createRateLimiter(rateLimitPerMin);
  const cache = createTtlCache(cacheTtlMs);
  const configuredKey = String(apiKey || '').trim();
  const dispatchCtx = { scanFn, scanAllFn, cache };

  return http.createServer(async (req, res) => {
    setCorsHeaders(res, corsOrigin);

    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = reqUrl.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (
      (req.method === 'GET' || req.method === 'HEAD')
      && req.headers['x-apify-container-server-readiness-probe']
    ) {
      const body = 'Ready\n';
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        server: SERVER_INFO.name,
        transport: 'streamable-http',
        tools: TOOLS.length,
        prompts: PROMPT_CATALOG.length,
      });
      return;
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '/.well-known/mcp.json')) {
      sendJson(res, 200, buildDiscoveryDocument());
      return;
    }

    if (pathname !== '/mcp') {
      sendJson(res, 404, { error: 'Not found', endpoints: { mcp: '/mcp', health: '/health' } });
      return;
    }

    if (req.method === 'GET') {
      res.writeHead(405, { Allow: 'POST, DELETE, OPTIONS' });
      res.end();
      return;
    }

    if (req.method === 'DELETE') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE, OPTIONS' });
      res.end();
      return;
    }

    if (configuredKey) {
      const provided = extractApiKey(req);
      if (!timingSafeMatch(provided, configuredKey)) {
        sendJson(res, 401, { error: 'Unauthorized: valid API key required via Authorization Bearer or x-api-key.' });
        return;
      }
    }

    const clientIp = req.socket?.remoteAddress || 'unknown';
    const rl = checkRateLimit(clientIp);
    if (!rl.allowed) {
      sendJson(
        res,
        429,
        { error: 'Rate limit exceeded. Retry later.' },
        { 'Retry-After': String(rl.retryAfterSec) },
      );
      return;
    }

    let rawBody;
    try {
      rawBody = await readBody(req, maxBodyBytes);
    } catch (err) {
      if (err.statusCode === 413) {
        sendJson(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Payload too large' } });
        return;
      }
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Failed to read body' } });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }

    const headerProto = req.headers['mcp-protocol-version'];
    const requestId = typeof req.headers['x-actor-request-id'] === 'string'
      ? req.headers['x-actor-request-id'].trim()
      : '';
    let responseProto = SUPPORTED_PROTOCOL_VERSIONS.includes(headerProto) ? headerProto : PROTOCOL_VERSION;
    let payload = null;

    if (Array.isArray(parsed)) {
      const results = [];
      for (let i = 0; i < parsed.length; i += 1) {
        const item = parsed[i];
        const rawOut = await handleOneRpc(item, dispatchCtx);
        if (rawOut !== null) {
          const out = await chargeIfNeeded(item, rawOut, { chargeEventFn, requestId, callIndex: i });
          if (out.result?.protocolVersion) responseProto = out.result.protocolVersion;
          results.push(out);
        }
      }
      payload = results.length > 0 ? results : null;
    } else {
      const rawOut = await handleOneRpc(parsed, dispatchCtx);
      payload = await chargeIfNeeded(parsed, rawOut, { chargeEventFn, requestId, callIndex: 0 });
      if (payload?.result?.protocolVersion) {
        responseProto = payload.result.protocolVersion;
      }
    }

    const protoHeaders = { 'MCP-Protocol-Version': responseProto };

    if (payload === null) {
      res.writeHead(202, protoHeaders);
      res.end();
      return;
    }

    if (prefersSseOnly(req.headers.accept)) {
      sendSse(res, 200, payload, protoHeaders);
      return;
    }

    sendJson(res, 200, payload, protoHeaders);
  });
}

export function startMcpHttpServer({
  port = 3000,
  host = '0.0.0.0',
  apiKey = '',
  corsOrigin = '*',
  rateLimitPerMin = 60,
  maxBodyBytes = 1048576,
  cacheTtlMs = 300_000,
  scanFn = scanGithubBountiesRest,
  scanAllFn = scanAllBounties,
  chargeEventFn = null,
} = {}) {
  const server = createMcpHttpServer({
    apiKey,
    corsOrigin,
    rateLimitPerMin,
    maxBodyBytes,
    cacheTtlMs,
    scanFn,
    scanAllFn,
    chargeEventFn,
  });
  server.listen(port, host, () => {
    const addr = server.address();
    const shownPort = typeof addr === 'object' && addr ? addr.port : port;
    process.stderr.write(
      `goodwork-mcp Streamable HTTP listening on http://${host}:${shownPort}/mcp (health: /health, cacheTtlMs: ${cacheTtlMs})\n`,
    );
  });
  return server;
}
