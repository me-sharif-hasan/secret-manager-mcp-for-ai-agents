import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { sandbox, childEnv, CLI } from './helpers.js';

sandbox();
const vault = await import('../src/core/vault.js');
const st = await import('../src/core/state.js');
const config = await import('../src/core/config.js');
const { agentScript } = await import('../src/shell/env.js');
const { buildApp } = await import('../src/server/api.js');

const SECRET = 'S3cr3t-Value-For-Test-1234';

function setup() {
  vault.createGroup('proj');
  vault.setVar('proj', 'API_KEY', { values: { dev: SECRET }, access: { dev: 'use' } });
}

const redact = (input) => spawnSync(process.execPath, [CLI, 'redact'], { input, env: childEnv(), encoding: 'utf8' });

test('redaction is on by default and replaces the value', () => {
  setup();
  assert.equal(config.isRedactionOn(), true);
  const r = redact(`token=${SECRET}\n`);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, 'token=[REDACTED:API_KEY]\n');
});

test('switched off: output passes through untouched', () => {
  config.writeConfig({ redactOutput: false });
  assert.equal(config.isRedactionOn(), false);
  const r = redact(`token=${SECRET}\n`);
  assert.equal(r.stdout, `token=${SECRET}\n`);
});

test('switched back on: redaction returns', () => {
  config.writeConfig({ redactOutput: true });
  assert.equal(redact(`x ${SECRET} y\n`).stdout, 'x [REDACTED:API_KEY] y\n');
});

test('a broken or odd config keeps redaction on', async () => {
  const fs = await import('node:fs');
  const { file } = await import('../src/core/paths.js');
  for (const bad of ['{not json', '[]', 'null', '"off"', '{"redactOutput":"false"}', '{"redactOutput":0}']) {
    fs.writeFileSync(file('config.json'), bad);
    assert.equal(config.isRedactionOn(), true, `config ${bad}`);
  }
  fs.rmSync(file('config.json'));
});

test('the banner on every agent command says when redaction is off', () => {
  st.activate('proj', 'dev', { primary: true });
  config.writeConfig({ redactOutput: true });
  assert.doesNotMatch(agentScript(), /redaction OFF/);
  config.writeConfig({ redactOutput: false });
  assert.match(agentScript(), /\[secretmgr env=[^\]]*; output redaction OFF\]/);
  config.writeConfig({ redactOutput: true });
});

test('dashboard API: read and change it; only a real boolean is accepted', async () => {
  const app = await buildApp({ token: 't'.repeat(32), staticDir: null });
  const headers = { authorization: `Bearer ${'t'.repeat(32)}` };
  const get = await app.inject({ method: 'GET', url: '/api/settings', headers });
  assert.deepEqual(get.json(), { redactOutput: true });
  for (const bad of ['false', 0, null, undefined]) {
    const r = await app.inject({ method: 'PUT', url: '/api/settings', headers, payload: { redactOutput: bad } });
    assert.equal(r.statusCode, 400, `value ${String(bad)}`);
  }
  assert.equal(config.isRedactionOn(), true);
  const off = await app.inject({ method: 'PUT', url: '/api/settings', headers, payload: { redactOutput: false } });
  assert.deepEqual(off.json(), { redactOutput: false });
  assert.equal(config.isRedactionOn(), false);
  config.writeConfig({ redactOutput: true });
  await app.close();
});

test('the agent has no way to change it: no MCP tool mentions the setting', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../src/mcp/server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /redactOutput|writeConfig|config\.json/);
});

test('MCP run_with_secrets follows the same switch', async () => {
  const { runScoped } = await import('../src/shell/runner.js');
  st.activate('proj', 'dev', { primary: true });
  config.writeConfig({ redactOutput: true });
  assert.equal((await runScoped('echo "v=$API_KEY"')).output, 'v=[REDACTED:API_KEY]');
  config.writeConfig({ redactOutput: false });
  assert.equal((await runScoped('echo "v=$API_KEY"')).output, `v=${SECRET}`);
  config.writeConfig({ redactOutput: true });
});
