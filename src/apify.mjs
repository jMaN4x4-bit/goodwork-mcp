import crypto from 'node:crypto';

export const APIFY_TOOL_EVENTS = Object.freeze({
  scan_all_bounties: 'bounty-scan-all',
  scan_github_bounties: 'bounty-scan-github',
  score_opportunity: 'opportunity-score',
  preflight_ethics_check: 'ethics-check',
  generate_mission_prompt: 'mission-prompt',
});

export function resolveApifyEventName(toolName) {
  if (typeof toolName !== 'string' || !toolName) return null;
  return Object.prototype.hasOwnProperty.call(APIFY_TOOL_EVENTS, toolName)
    ? APIFY_TOOL_EVENTS[toolName]
    : null;
}

export function createApifyCharger({
  enabled = true,
  token = '',
  actorRunId = '',
  apiBaseUrl = 'https://api.apify.com',
  fetchFn = fetch,
  timeoutMs = 8000,
} = {}) {
  const cleanToken = String(token || '').trim();
  const cleanRunId = String(actorRunId || '').trim();
  if (!enabled || !cleanToken || !cleanRunId) return null;

  const endpoint = `${String(apiBaseUrl).replace(/\/$/, '')}/v2/actor-runs/${encodeURIComponent(cleanRunId)}/charge`;

  return async function charge({
    eventName,
    requestId = '',
    idempotencyKey = '',
    count = 1,
  }) {
    const cleanRequestId = typeof requestId === 'string' ? requestId.trim() : '';
    const body = { eventName, count };
    if (cleanRequestId) body.requestId = cleanRequestId;

    const key = idempotencyKey || `${cleanRequestId || crypto.randomUUID()}:${eventName}`;
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanToken}`,
        'idempotency-key': key,
      },
      body: JSON.stringify(body),
      signal,
    });

    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`Apify charge failed (HTTP ${res.status}): ${text}`);
      err.status = res.status;
      throw err;
    }

    let data = {};
    if (text) {
      try {
        const parsed = JSON.parse(text);
        data = parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object'
          ? parsed.data
          : parsed;
      } catch {
        data = {};
      }
    }

    return {
      charged: true,
      eventName,
      status: res.status,
      data,
    };
  };
}

export function createApifyChargerFromEnv(env = process.env, fetchFn = fetch) {
  const enabled = ['1', 'true', 'yes'].includes(
    String(env.GOODWORK_APIFY_PPE || '').trim().toLowerCase(),
  );
  return createApifyCharger({
    enabled,
    token: env.APIFY_TOKEN || '',
    actorRunId: env.ACTOR_RUN_ID || '',
    apiBaseUrl: env.APIFY_API_BASE_URL || 'https://api.apify.com',
    fetchFn,
  });
}
