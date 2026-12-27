---
name: goodwork
description: Screen coding bounties, open-source issues, and agent tool ideas under the GoodWork Protocol (Make Profits, Have Fun, Do Good, Be Good) using hard ROI math, spam filtering, TDD, and preflight ethics gates before any external write.
---

# GoodWork Skill

Use this skill whenever an operator asks you to **find profitable work, enter coding bounties, pick an open-source contribution, or build an AI-agent tool** with maximum ROI and minimum risk.

## Core Loop

1. **Discover before building.** Run `goodwork scan --limit 15 --budget 2` (or call MCP tool `scan_github_bounties`) to inspect live opportunities.
2. **Filter ruthlessly.** Drop any item flagged `aggregator-bot-repo`, `intake-queue-noise`, `reposted-cross-reference`, `archived-repo`, `ghost-zero-star-cash-claim`, or `stale-repo-over-180d`.
3. **Check real Expected Value.** Require positive `netEvUsd = rewardUsd * winProbability - tokenBudgetUsd >= minNetEvUsd`. Remember Dec 2026 baseline reality: `make.fun` median payout is `$1.50` (max `$1,000`), so filter strictly for escrowed, low-congestion tasks or compounding MCP tools (80% dev share on Apify/MCPize).
4. **Run the Be Good Ethics Preflight.** Before writing code for an external PR, pushing, posting comments, paying an entry fee, or claiming rewards, run `goodwork check --repo owner/repo --issue N` (or MCP tool `preflight_ethics_check`).
   - `BLOCK`: Stop immediately (archived repo, competing open PRs, failing tests, or spend > cap).
   - `HOLD_FOR_HUMAN`: Ask the human operator (missing/non-OSI license, AI disclosure disabled, or external write approval missing).
   - `APPROVE`: Proceed cleanly.
5. **Build with TDD & evidence.** Write a failing test first, watch it fail, implement the minimal clean solution, verify the full suite passes with zero warnings, and preserve unedited build transcripts where required.
6. **Report honestly.** Always report actual test output, realistic reward upside vs. compute spent, and wait for explicit human sign-off on irreversible public writes.
