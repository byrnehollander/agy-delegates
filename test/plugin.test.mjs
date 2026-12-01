import assert from 'node:assert/strict';
import {
  access,
  chmod,
  copyFile,
  mkdtemp,
  readFile,
  rm,
  symlink,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { bundle } from '../build.mjs';

const server = fileURLToPath(new URL('../server.cjs', import.meta.url));

// The exact flags are the isolation boundary, so any change to them must show up here.
const expectedArgs = {
  claude: [
    '-p',
    '--safe-mode',
    '--restricted',
    '--strict-mcp-config',
    '--permission-mode',
    'dontAsk',
    '--tools',
    '',
    '--permission-prompts',
    'none',
    '--no-session-persistence',
    '--output-format',
    'json',
  ],
  codex: [
    '--no-daemon',
    'exec',
    '--ignore-user-config',
    '--ephemeral',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '-c',
    'approval_policy="never"',
    '-c',
    'web_search="disabled"',
    '-c',
    'mcp_servers={}',
    '-c',
    'agents.enabled=false',
    '--enable',
    'skip_host_skill_discovery',
    ...[
      'shell_tool',
      'unified_exec',
      'view_image',
      'apps',
      'plugins',
      'hooks',
      'multi_agent',
      'multi_agent_v2',
      'computer_use',
      'browser_use',
      'in_app_browser',
      'image_generation',
      'code_mode',
      'skill_mcp_dependency_install',
    ].flatMap((feature) => ['--disable', feature]),
    '--json',
    '-',
  ],
};

async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Starts the committed server.cjs with fake CLIs. `providers` picks which fakes exist;
// PATH holds only them and node, so a real CLI on this machine is never reached.
async function connect(t, { providers = ['claude', 'codex'], env = {} } = {}) {
  const bin = await tempDir(t, 'fake-review-cli-');
  await symlink(process.execPath, join(bin, 'node'));
  for (const name of providers) {
    const path = join(bin, name);
    await copyFile(new URL('./fixtures/fake-cli.mjs', import.meta.url), path);
    await chmod(path, 0o700);
  }
  const client = new Client({ name: 'test', version: '1' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [server],
    env: { PATH: bin, ANTHROPIC_API_KEY: 'fixture', ...env },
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

function text(result) {
  return result.content.map((item) => item.text).join('\n');
}

test('the committed server.cjs matches the source', async (t) => {
  const fresh = join(await tempDir(t, 'agy-delegates-build-'), 'server.cjs');
  await bundle(fresh);
  assert.ok(
    (await readFile(fresh)).equals(await readFile(server)),
    'server.cjs is stale: run `npm run build` and commit the result',
  );
});

for (const provider of ['claude', 'codex']) {
  test(provider + ' gets the packet with the exact isolation flags and returns the answer', async (t) => {
    const { client } = await connect(t);
    assert.deepEqual(
      (await client.listTools()).tools.map((tool) => tool.name),
      ['review_diff'],
    );
    const result = await request(client, provider);
    assert.ok(!result.isError, text(result));
    assert.match(result.content[0].text, provider === 'claude' ? /^Claude Code review/ : /^Codex review/);
    const { prompt, args, depth, cwd, inheritedKey } = JSON.parse(result.content[1].text);
    assert.deepEqual(args, expectedArgs[provider]);
    assert.match(prompt, /BEGIN DIFF (\w+) -----\n\+return 5\n----- END DIFF \1/);
    assert.match(prompt, /BEGIN CONTEXT \w+ -----\nrates\.js:2\n/);
    assert.match(prompt, /BEGIN REVIEW INSTRUCTIONS \w+ -----\nCheck the changed return value\.\n/);
    assert.match(prompt, /VERDICT: insufficient-context/);
    assert.equal(depth, '1');
    assert.equal(inheritedKey, false);
    assert.notEqual(cwd, process.cwd());
    await assert.rejects(access(cwd), { code: 'ENOENT' });
  });
}

test('a Codex error event followed by a completed turn still returns the review', async (t) => {
  const { client } = await connect(t);
  const result = await request(client, 'codex', 'transient-error');
  assert.ok(!result.isError, text(result));
});

test('failures explain what the CLI said and how to check sign-in', async (t) => {
  const { client } = await connect(t);

  const signedOut = await request(client, 'claude', 'signed-out');
  assert.ok(signedOut.isError);
  assert.match(text(signedOut), /Not logged in/);
  assert.match(text(signedOut), /claude auth status/);

  const failed = await request(client, 'codex', 'turn-failed');
  assert.ok(failed.isError);
  assert.match(text(failed), /usage limit reached/);
  assert.match(text(failed), /codex login status/);

  assert.ok((await request(client, 'codex', 'incomplete-response')).isError);
  assert.ok((await request(client, 'other')).isError);
});

test('a missing CLI gets a clear message and the other provider still works', async (t) => {
  const { client } = await connect(t, { providers: ['claude'] });
  const missing = await request(client, 'codex');
  assert.ok(missing.isError);
  assert.match(text(missing), /Could not find the `codex` command/);
  assert.ok(!(await request(client, 'claude')).isError);
});

test('nested delegation is refused', async (t) => {
  const { client } = await connect(t, { env: { AGY_DELEGATE_DEPTH: '1' } });
  assert.match(text(await request(client, 'claude')), /Nested delegation/);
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
