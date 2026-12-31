# Deploying GoodWork Streamable HTTP MCP

`goodwork-mcp` speaks **MCP Streamable HTTP** (`2025-03-26` and `2024-11-05`) using pure Node.js 22 built-ins — zero `npm install`, zero supply-chain bloat, and no `gh` CLI required in containers (`src/github-rest.mjs` uses native `fetch` against `https://api.github.com`).

## 1. Local Quickstart & `curl` Smoke Test

```bash
npm start
# listening on http://0.0.0.0:3000/mcp (health: /health)

# Health check
curl http://127.0.0.1:3000/health

# Discovery metadata
curl http://127.0.0.1:3000/.well-known/mcp.json

# Initialize session
curl -X POST http://127.0.0.1:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'

# List tools
curl -X POST http://127.0.0.1:3000/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

## 2. Deploy to MCPize (`$0` Free Tier, 80% Developer Share)

1. Connect your GitHub repository **`jMaN4x4-bit/goodwork-mcp`** on https://mcpize.com.
2. Start command: `node bin/goodwork.mjs http` (or let MCPize build the included `Dockerfile`).
3. Optional environment variables:
   - `GITHUB_TOKEN` — raises GitHub REST limits from 60/hr to 5,000/hr for `scan_github_bounties`.
   - `GOODWORK_API_KEY` — protects `/mcp` when exposing directly (MCPize gateway can also handle auth/billing).
   - `GOODWORK_RATE_LIMIT_PER_MIN` — defaults to `60` requests/min per IP.
4. Set pricing (e.g., freemium, `$5/mo` subscription, or x402 pay-per-call USDC) and connect Stripe for payouts.

## 3. Deploy with Docker Anywhere

```bash
docker build -t goodwork-mcp .
docker run -p 3000:3000 \
  -e GITHUB_TOKEN=your_optional_token \
  -e GOODWORK_API_KEY=your_optional_key \
  goodwork-mcp
```

## 4. Connect Any Remote MCP Client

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
| `/health` | `GET` | Unauthenticated liveness probe (`200`) |
| `/` & `/.well-known/mcp.json` | `GET` | Server discovery metadata |
