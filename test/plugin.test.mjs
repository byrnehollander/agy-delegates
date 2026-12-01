import assert from 'node:assert/strict';
import { access, chmod, copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function connect(t, extra = {}) {
  const bin = await mkdtemp(join(tmpdir(), 'fake-review-cli-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  for (const name of ['claude', 'codex']) {
    const path = join(bin, name);
    await copyFile(new URL('./fixtures/fake-cli.mjs', import.meta.url), path);
    await chmod(path, 0o700);
  }
  const client = new Client({ name: 'test', version: '1' });
  const server = fileURLToPath(new URL('../dist/agy-delegates/server.cjs', import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [server],
    env: { PATH: bin + ':' + process.env.PATH, ANTHROPIC_API_KEY: 'fixture', ...extra },
  });
  await client.connect(transport);
  t.after(() => client.close());
  return { client, bin };
}

function request(client, provider, diff = '+return 5', options) {
  return client.callTool(
    {
      name: 'review_diff',
      arguments: {
        provider,
        diff,
        context: 'rates.js:2',
        instructions: 'Check the changed return value.',
      },
    },
    undefined,
    options,
  );
}

for (const provider of ['claude', 'codex']) {
  test(provider + ' returns the original answer and gets the selected evidence', async (t) => {
    const { client } = await connect(t);
    assert.deepEqual(
      (await client.listTools()).tools.map((tool) => tool.name),
      ['review_diff'],
    );
    const result = await request(client, provider);
    assert.ok(!result.isError, result.content[0].text);
    const { elapsedMs, answer } = JSON.parse(result.content[0].text);
    assert.ok(elapsedMs >= 0);
    const { prompt, args, depth, cwd, inheritedKey } = JSON.parse(answer);
    assert.match(prompt, /rates.js:2/);
    assert.match(prompt, /Check the changed return value/);
    assert.match(prompt, /\+return 5/);
    assert.equal(depth, '1');
    assert.equal(inheritedKey, false);
    assert.ok(
      args.includes(provider === 'claude' ? '--strict-mcp-config' : '--ignore-user-config'),
    );
    assert.ok(args.includes(provider === 'claude' ? 'dontAsk' : 'read-only'));
    if (provider === 'codex') assert.ok(args.includes('agents.enabled=false'));
    assert.notEqual(cwd, process.cwd());
    await assert.rejects(access(cwd), { code: 'ENOENT' });
  });
}

test('incomplete responses, unknown providers and nested calls fail', async (t) => {
  const { client } = await connect(t);
  assert.ok((await request(client, 'codex', 'incomplete-response')).isError);
  assert.ok((await request(client, 'other')).isError);
  const nested = await connect(t, { AGY_DELEGATE_DEPTH: '1' });
  assert.match((await request(nested.client, 'claude')).content[0].text, /Nested delegation/);
});

async function eventually(check) {
  for (let i = 0; i < 100; i++) {
    try {
      return await check();
    } catch (err) {
      if (i === 99) throw err;
    }
    await delay(25);
  }
}
for (const action of ['cancel', 'disconnect']) {
  test(action + ' terminates the CLI process and its child', async (t) => {
    const { client, bin } = await connect(t);
    const controller = new AbortController();
    const pending = request(client, 'claude', 'wait-for-cancel', { signal: controller.signal });
    const rejection = assert.rejects(pending);
    const pids = await eventually(async () =>
      JSON.parse(await readFile(join(bin, 'running.json'), 'utf8')),
    );
    if (action === 'cancel') controller.abort();
    else await client.close();
    await rejection;
    await eventually(() => {
      for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    });
  });
}
