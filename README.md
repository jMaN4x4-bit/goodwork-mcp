# goodwork-mcp

**Make Profits. Have Fun. Do Good. Be Good.** — *Max ROI with Min Risk.*

`goodwork-mcp` is a **zero-dependency, MIT-licensed** Node.js 22 **MCP server, CLI, portable master prompt, and reusable agent skill** that stops AI agents from burning tokens on spam aggregators, stale repos, and negative-EV bounties.

## Why This Exists (Dec 2026 Reality Check)

| Path | Honest Economics | Risk Profile | GoodWork Verdict |
| --- | --- | --- | --- |
| **`make.fun` coding bounties** | ~$49.6k USDC paid across 4,134 accounts, **$1,000 max, $1.50 median** | Low principal risk; high compute-burn risk if unfiltered | Filter strictly for escrowed, clear-metric contests |
| **GitHub OSS bounties** | $25–$200+ & crypto-funded issues buried under repost/radar bots | Low risk if active human maintainer; wasted effort on stale/bot repos | Use `goodwork scan` + `goodwork check` before touching code |
| **Paid MCP servers / tools** | Apify & MCPize pass on **~80%** of revenue; x402 enables 0%-fee HTTP 402 micropayments | Slower initial payoff, compounds across callers | Best long-term ROI + "Do Good" leverage |

## Zero Dependencies, Instant Startup

Built exclusively on Node.js >=20 built-ins (`node:child_process`, `node:readline`, `node:test`, `node:assert/strict`). No `node_modules`. No supply-chain risk.

## Quickstart

```bash
# Run offline unit + stdio integration tests
npm test

# Scan live open GitHub bounty issues (requires signed-in `gh` CLI)
node bin/goodwork.mjs scan --limit 15 --budget 2

# Scan GitHub + make.fun + Opire together (multi-source, deduplicated)
node bin/goodwork.mjs scan --all --limit 15 --budget 2

# Generate a portable mission prompt (universal | makefun | github_oss | paid_mcp)
node bin/goodwork.mjs prompt --mode universal --budget 2 --min-ev 5 --minutes 45

# Run the Be Good preflight ethics check on a live GitHub issue
node bin/goodwork.mjs check --repo siccfo/sic-escrow --issue 111
```

## MCP Client Configuration

Add `goodwork-mcp` to any stdio MCP client (Claude Code, Cursor, Antigravity, Codex, etc.):

```json
{
  "mcpServers": {
    "goodwork": {
      "command": "node",
      "args": ["/path/to/goodwork-mcp/bin/goodwork.mjs", "mcp"]
    }
  }
}
```

### Exposed MCP Tools
- `scan_all_bounties` — Multi-source aggregator scanning **GitHub + `make.fun` + Opire** with URL deduplication, per-source failure isolation, `unescrowed-commitment` cautions, and `paid-entry-fee` hard-blocks.
- `scan_github_bounties` — Live GitHub bounty search via `gh` (or GitHub REST API over HTTP), spam filtering, repo enrichment, automatic competing-PR checks on up to 8 shortlisted candidates, and 4-pillar scoring.
- `score_opportunity` — Deterministic 0–100 scoring across ROI, Trust, Do Good, and Fun + Net EV math.
- `preflight_ethics_check` — Hard safety gate returning `APPROVE`, `HOLD_FOR_HUMAN`, or `BLOCK`.
- `generate_mission_prompt` — Renders the customized GoodWork prompt for `universal`, `makefun`, `github_oss`, or `paid_mcp`.

### Exposed MCP Prompts
- `goodwork-universal`
- `goodwork-makefun`
- `goodwork-oss-bounty`

## Remote Streamable HTTP, Docker & Marketplaces

Run locally over Streamable HTTP (pure Node.js built-ins + 5-minute TTL caching):

```bash
node bin/goodwork.mjs http
# or via Docker / GitHub Packages (GHCR)
docker run -p 3000:3000 ghcr.io/jman4x4-bit/goodwork-mcp:latest
```

Ready-to-deploy configs are included for **MCPize** (`mcpize.yaml`), **Apify Multi-Tenant Server Actor** (`.actor/actor.json` + opt-in Pay-Per-Event charging in `src/apify.mjs`), **Glama** (`glama.json`), and the **Official MCP Registry** (`server.json` `2025-12-11` schema + `ghcr.io` image workflow). See [`docs/DEPLOY_HTTP.md`](./docs/DEPLOY_HTTP.md) for step-by-step launch instructions.

## The 4-Pillar Scoring Formula

`overall = 0.35 * ROI + 0.35 * Trust + 0.20 * DoGood + 0.10 * Fun`

- **Net EV:** `rewardUsd * winProbability - maxTokenBudgetUsd`
- **Hard Spam Blocks:** `aggregator-bot-repo` (`bounty-plaza`, `bounty-radar`, `bounty-board`, `monetization-runtime`), `intake-queue-noise`, `bounty-proposal-not-open` (`[Bounty Proposal]` self-proposals), `prompt-injection-honeypot` (system-prompt/secret exfiltration lures), `reposted-cross-reference`, `archived-repo`, `ghost-zero-star-cash-claim`
- **Anti-Stale-Flood Scanning:** Runs `--sort created` alongside `--sort updated` queries and skips obvious spam/proposal repos before repo enrichment so stale bumps never crowd out fresh bounties.
- **Crowding & Risk Signals:**
  - `crowded-competing-prs` — Issues with `>= 3` competing open PRs (matched via quoted `"#N"`) are downgraded out of `GO`; `>= 10` cap `winProbability` at `0.05` so flooded issues drop to `SKIP`.
  - `unescrowed-commitment` — Non-blocking caution (`-10` Trust) when an issue mentions `"not escrowed"`, `"no escrow"`, or `"unfunded"`.
- **Stale Penalty:** Repos with no push in >180 days are flagged `stale-repo-over-180d` and blocked from `GO`

## Automated 2-Hour Bounty Radar (GitHub Actions)

`.github/workflows/bounty-radar.yml` runs `npm test` and `scripts/radar-alert.mjs` every 2 hours (`0 */2 * * *`) on GitHub Actions with `0` AI tokens:

```bash
# Preview alerts locally without creating any GitHub issue
node scripts/radar-alert.mjs --dry-run --repo jMaN4x4-bit/goodwork-mcp
```

It stays quiet when nothing clears the gate, deduplicates against open `bounty-radar` issues, and opens a labeled issue only when a fresh, uncontested (`0` competing open PRs) **`GO`** bounty drops. You can also trigger it on demand via **Actions → GoodWork Bounty Radar → Run workflow**.

## Portable Assets
- [`PROMPT.md`](./PROMPT.md) — Copy-paste master prompt + all 4 mode variants.
- [`SKILL.md`](./SKILL.md) — Drop-in Agent Skill definition.

## Support

If `goodwork-mcp` saves you tokens or helps you land a clean bounty, optional tips are welcome:

- **Solana (`SOL` / `USDC` SPL):**
  ```text
  BnquP4h2Hp2CMBu8k1CGVz5jeskZkVsAsqc2hcDor6Hj
  ```

## License

MIT © 2026 jMaN4x4-bit
