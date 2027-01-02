# Deploying & Monetizing GoodWork MCP

`goodwork-mcp` speaks **MCP Streamable HTTP** (`2025-03-26` and `2024-11-05`) using pure Node.js 22 built-ins — zero `npm install`, zero supply-chain bloat, built-in **5-minute TTL caching** (`GOODWORK_CACHE_TTL_MS=300000`), **multi-source scanning** (`scan_all_bounties`: GitHub + `make.fun` + `Opire`), and optional **Apify Pay-Per-Event (PPE)** billing (`src/apify.mjs`).

## Open-Core Licensing Clarity

- **Free & MIT-licensed core:** All source code, CLI, prompts, and local `stdio` usage are open source under MIT.
- **What users pay for when hosted:** Zero-setup remote HTTPS MCP endpoint, multi-source aggregation with shared 5-minute TTL caching, higher GitHub REST throughput (`GITHUB_TOKEN`), uptime, and priority support.

## 1. Local Quickstart & `curl` Smoke Test

```bash
npm start
# listening on http://0.0.0.0:3000/mcp (health: /health, cacheTtlMs: 300000)

# Health check (5 tools, 3 prompts)
curl http://127.0.0.1:3000/health

# Multi-source CLI scan (GitHub + make.fun + Opire)
node bin/goodwork.mjs scan --all --limit 10 --budget 2

# Initialize session
curl -X POST http://127.0.0.1:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
```

## 2. 5-Minute Launch on MCPize (`$0` Free Tier, 80% Developer Share)

`mcpize.yaml` is pre-configured at the repo root (`runtime: typescript`, zero-dependency `build.install: node -v`, HTTP start command `node bin/goodwork.mjs http`).

1. Sign in to https://mcpize.com and connect **`jMaN4x4-bit/goodwork-mcp`** (GitHub auto-detects `mcpize.yaml`; `Dockerfile` is also included as an alternative).
2. Optional environment variables:
   - `GITHUB_TOKEN` — raises GitHub REST limits from 60/hr to 5,000/hr for `scan_github_bounties` & `scan_all_bounties`.
   - `GOODWORK_CACHE_TTL_MS` — defaults to `300000` (5 min) to keep responses instant and protect upstream quotas.
   - `GOODWORK_RATE_LIMIT_PER_MIN` — defaults to `60` requests/min per IP.
   - `GOODWORK_API_KEY` — protects `/mcp` directly (leave unset if MCPize gateway enforces auth/billing).
3. Turn on monetization (**80% developer share**):
   - **Fiat route (Stripe Connect):** Complete Stripe Connect onboarding and offer Freemium + e.g. `$5–$9/mo` Pro subscription (monthly payouts on the 15th once balance reaches `$50`), **or**
   - **Crypto route (x402 USDC):** Price individual tool calls (e.g., `scan_all_bounties` at `$0.01–$0.05` USDC on Base) with no Stripe account needed.

## 3. Launch as a Multi-Tenant Apify Server Actor (Pay-Per-Event, 80% Share, `mcp.apify.com` Store)

`.actor/actor.json` configures `goodwork-mcp` as a standby Streamable HTTP MCP Server Actor (`usesStandbyMode: true`, `webServerMcpPath: "/mcp"`, `128–256 MB` RAM) using the root `Dockerfile`.

- **Built-in runtime compatibility:** Reads `ACTOR_WEB_SERVER_PORT` / `ACTOR_STANDBY_PORT` / `PORT`, answers `x-apify-container-server-readiness-probe` with `200 Ready\n` on `/`, `/health`, and `GET /mcp`, and charges via Apify's `/v2/actor-runs/<runId>/charge` API before sending tool responses (zero external SDK dependency).
- **Safe default for free/trial deploys:** `GOODWORK_APIFY_PPE` defaults to off so initial deployments never fail with HTTP 400 charge errors. Once your PPE events are configured in Apify Console, set **`GOODWORK_APIFY_PPE=1`** in the Actor's environment variables.

Suggested Pay-Per-Event pricing (80% creator share minus platform compute for paid users):

| Event Name | MCP Tool | Suggested Price | Primary? |
| --- | --- | --- | --- |
| `bounty-scan-all` | `scan_all_bounties` | `$0.02` | Yes |
| `bounty-scan-github` | `scan_github_bounties` | `$0.01` | No |
| `opportunity-score` | `score_opportunity` | `$0.002` | No |
| `ethics-check` | `preflight_ethics_check` | `$0.002` | No |
| `mission-prompt` | `generate_mission_prompt` | `$0.002` | No |

1. Create an Actor in Apify Console connected to **`jMaN4x4-bit/goodwork-mcp`** (GitHub auto-reads `.actor/actor.json` and `Dockerfile`).
2. Add the 5 custom events above under **Publication → Monetization → Pay per event** and mark `bounty-scan-all` as the primary event.
3. Add env vars `GOODWORK_APIFY_PPE=1` (and optional `GITHUB_TOKEN`) and switch tenancy to **Multi-tenant** so callers get shared warm runs and instant `mcp.apify.com` store discovery.

## 4. Publish OCI Package (`ghcr.io`) & Official MCP Registry (`registry.modelcontextprotocol.io`)

`server.json` follows the Official MCP Registry **`2025-12-11`** schema pointing to `ghcr.io/jman4x4-bit/goodwork-mcp:1.0.0`, and `Dockerfile` carries the matching `LABEL io.modelcontextprotocol.server.name="io.github.jMaN4x4-bit/goodwork-mcp"` ownership proof.

1. **Publish the Docker package (zero external secrets needed):**
   - Go to **Actions → Publish Docker Image (GHCR) → Run workflow** (or publish a `v1.0.0` GitHub Release).
   - Under **Packages → `goodwork-mcp` → Package settings**, change visibility to **Public** so the registry and users can pull `ghcr.io/jman4x4-bit/goodwork-mcp:1.0.0`.
2. **Register once upstream (feeds downstream catalogs like Glama, PulseMCP & agentage):**
   ```bash
   brew install mcp-publisher   # or grab a release binary from modelcontextprotocol/registry
   mcp-publisher validate
   mcp-publisher login github
   mcp-publisher publish
   ```

## 5. Free Directory Discovery on Glama

`glama.json` is included at the repo root — submit `https://github.com/jMaN4x4-bit/goodwork-mcp` at https://glama.ai/mcp/servers to pick up free organic search traffic pointing to your hosted MCPize or Apify URL.

> **Note on Smithery:** Smithery shut down managed MCP proxy/connection hosting on October 31, 2026 (remaining a non-proxied registry), so `smithery.yaml` is intentionally omitted.

## 6. Deploy with Docker Anywhere

```bash
docker build -t goodwork-mcp .
docker run -p 3000:3000 \
  -e GITHUB_TOKEN=your_optional_token \
  -e GOODWORK_API_KEY=your_optional_key \
  -e GOODWORK_CACHE_TTL_MS=300000 \
  goodwork-mcp
```

## 7. Connect Any Remote MCP Client

```json
{
  "mcpServers": {
    "goodwork": {
      "url": "https://<your-deployed-host>/mcp",
      "headers": {
        "Authorization": "Bearer <optional-api-key>"
      }
    }
  }
}
```

## Endpoints

| Route | Method | Purpose |
| --- | --- | --- |
| `/mcp` | `POST` | Streamable HTTP JSON-RPC 2.0 (single & batch, JSON or SSE) |
| `/mcp` | `DELETE` | Stateless session close (`204`) |
| `/mcp` | `OPTIONS` | CORS preflight (`204`) |
| `/health` | `GET` | Unauthenticated liveness probe (`200`, `tools: 5`, `prompts: 3`) |
| `/` & `/.well-known/mcp.json` | `GET` | Server discovery metadata |
