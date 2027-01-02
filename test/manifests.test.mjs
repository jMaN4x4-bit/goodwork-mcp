import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function readJson(relPath) {
  return JSON.parse(readText(relPath));
}

describe('Distribution & registry manifests', () => {
  it('declares mcpName and zero runtime dependencies in package.json', () => {
    const pkg = readJson('package.json');
    assert.equal(pkg.mcpName, 'io.github.jMaN4x4-bit/goodwork-mcp');
    assert.ok(pkg.version);
    assert.equal(pkg.dependencies, undefined);
  });

  it('conforms server.json to Official MCP Registry 2025-12-11 OCI schema', () => {
    const pkg = readJson('package.json');
    const server = readJson('server.json');

    assert.equal(
      server.$schema,
      'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    );
    assert.equal(server.name, pkg.mcpName);
    assert.equal(server.version, pkg.version);
    assert.ok(server.title.length <= 100);
    assert.ok(server.description.length <= 100);

    assert.equal(server.transports, undefined);
    assert.equal(server.tools, undefined);
    assert.equal(server.prompts, undefined);

    assert.ok(Array.isArray(server.packages) && server.packages.length === 1);
    const oci = server.packages[0];
    assert.equal(oci.registryType, 'oci');
    assert.equal(oci.identifier, `ghcr.io/jman4x4-bit/goodwork-mcp:${pkg.version}`);
    assert.equal(oci.identifier, oci.identifier.toLowerCase());
    assert.equal(oci.transport.type, 'streamable-http');
  });

  it('labels Dockerfile with MCP Registry ownership and Apify port env var', () => {
    const dockerfile = readText('Dockerfile');
    assert.ok(
      dockerfile.includes('LABEL io.modelcontextprotocol.server.name="io.github.jMaN4x4-bit/goodwork-mcp"'),
    );
    assert.ok(dockerfile.includes('ACTOR_WEB_SERVER_PORT'));
  });

  it('configures .actor/actor.json for standby Streamable HTTP MCP Server Actor', () => {
    const actor = readJson('.actor/actor.json');
    assert.equal(actor.actorSpecification, 1);
    assert.equal(actor.usesStandbyMode, true);
    assert.equal(actor.webServerMcpPath, '/mcp');
    assert.equal(actor.dockerfile, '../Dockerfile');
    assert.equal(actor.dockerContextDir, '..');
    assert.ok(actor.minMemoryMbytes <= actor.maxMemoryMbytes);
  });

  it('keeps glama.json and mcpize.yaml consistent with 5 tools and HTTP start command', () => {
    const glama = readJson('glama.json');
    assert.ok(Array.isArray(glama.maintainers) && glama.maintainers.includes('jMaN4x4-bit'));
    assert.equal(glama.tools, 5);

    const mcpize = readText('mcpize.yaml');
    assert.ok(mcpize.includes('bin/goodwork.mjs http'));
  });

  it('defines repo-scoped .agents/environment.json with non-empty install command', () => {
    const envCfg = readJson('.agents/environment.json');
    assert.equal(typeof envCfg.install, 'string');
    assert.ok(envCfg.install.trim().length > 0);
  });

  it('hardens publish-ghcr.yml and ci.yml with timeouts, single release trigger, version guard, and error annotations', () => {
    const publishYml = readText('.github/workflows/publish-ghcr.yml');
    assert.ok(!/^\s+tags:/m.test(publishYml), 'publish-ghcr.yml must not duplicate push.tags alongside release');
    assert.ok(publishYml.includes('release:'), 'publish-ghcr.yml must trigger on release');
    assert.ok(publishYml.includes('timeout-minutes:'), 'publish-ghcr.yml must set timeout-minutes');
    assert.ok(publishYml.includes('Version Mismatch'), 'publish-ghcr.yml must guard release tag vs package.json version');
    assert.ok(publishYml.includes('::error title='), 'publish-ghcr.yml must emit ::error annotations on failure');

    const ciYml = readText('.github/workflows/ci.yml');
    const timeoutMatches = ciYml.match(/timeout-minutes:/g) || [];
    assert.equal(timeoutMatches.length, 2, 'ci.yml must set timeout-minutes on both test and docker jobs');
  });

  it('wires .github/FUNDING.yml and README Support section with exact Solana SOL/USDC address', () => {
    const funding = readText('.github/FUNDING.yml');
    assert.ok(funding.includes('https://github.com/jMaN4x4-bit/goodwork-mcp#support'));

    const readme = readText('README.md');
    assert.ok(readme.includes('## Support'));
    assert.ok(readme.includes('BnquP4h2Hp2CMBu8k1CGVz5jeskZkVsAsqc2hcDor6Hj'));
  });
});
