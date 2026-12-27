import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PROMPT_MODES, generateMissionPrompt } from '../src/prompts.mjs';

describe('generateMissionPrompt', () => {
  it('supports universal, makefun, github_oss, and paid_mcp modes', () => {
    assert.deepEqual(
      Object.keys(PROMPT_MODES).sort(),
      ['github_oss', 'makefun', 'paid_mcp', 'universal'],
    );
  });

  it('injects all four pillars, budgets, and human-approval guardrails into universal mode', () => {
    const prompt = generateMissionPrompt({
      mode: 'universal',
      maxTokenBudgetUsd: 2.5,
      minNetEvUsd: 8,
      maxMinutes: 45,
    });
    for (const pillar of ['Make Profits', 'Have Fun', 'Do Good', 'Be Good']) {
      assert.ok(prompt.includes(pillar), `missing pillar: ${pillar}`);
    }
    assert.ok(prompt.includes('$2.50'));
    assert.ok(prompt.includes('$8.00'));
    assert.ok(prompt.includes('45 minutes'));
    assert.ok(/human approval|sign-off/i.test(prompt));
    assert.ok(/\$0\.00/.test(prompt));
  });

  it('includes honest economics and mode-specific safeguards for makefun, github_oss, and paid_mcp', () => {
    const mf = generateMissionPrompt({
      mode: 'makefun',
      maxTokenBudgetUsd: 1.5,
      minNetEvUsd: 5,
      maxMinutes: 30,
    });
    assert.ok(mf.includes('$1.50'));
    assert.ok(/median/i.test(mf));
    assert.ok(/transcript/i.test(mf));

    const oss = generateMissionPrompt({
      mode: 'github_oss',
      maxTokenBudgetUsd: 2,
      minNetEvUsd: 10,
      maxMinutes: 60,
    });
    assert.ok(/maintainer/i.test(oss));
    assert.ok(/spam/i.test(oss));

    const mcp = generateMissionPrompt({
      mode: 'paid_mcp',
      maxTokenBudgetUsd: 3,
      minNetEvUsd: 20,
      maxMinutes: 90,
    });
    assert.ok(/Apify|MCPize|x402/i.test(mcp));
    assert.ok(/80%/i.test(mcp));
  });

  it('throws on unsupported mode', () => {
    assert.throws(() => generateMissionPrompt({ mode: 'crypto_yolo' }), /unknown mode/i);
  });
});
