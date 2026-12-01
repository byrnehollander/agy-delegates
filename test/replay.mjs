import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// Pass a local clone of sindresorhus/p-limit. Only the original public PR goes to the providers.
const repo = process.argv[2];
if (!repo) throw new Error('Usage: node test/replay.mjs /path/to/p-limit [claude|codex]');
const commit = 'd76231b44ec6693212bcf245e57b7b95cfc93297';
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
const diff = git('diff', commit + '^', commit);
const context = git('show', commit + ':index.js')
  .trimEnd()
  .split('\n')
  .map((line, i) => i + 1 + '\t' + line)
  .join('\n');
const client = new Client({ name: 'blind-review-replay', version: '1' });
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) =>
    ['PATH', 'HOME', 'TMPDIR', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'].includes(key),
  ),
);
const path = fileURLToPath(new URL('../dist/agy-delegates/server.cjs', import.meta.url));
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path], env }));
try {
  const providers = process.argv[3] ? [process.argv[3]] : ['claude', 'codex'];
  for (const provider of providers) {
    const result = await client.callTool(
      {
        name: 'review_diff',
        arguments: {
          provider,
          diff,
          context: 'index.js\n' + context,
          instructions: 'Report only material issues introduced by this change.',
        },
      },
      undefined,
      { timeout: 190_000 },
    );
    console.log(result.content[0].text);
    if (result.isError) process.exitCode = 1;
  }
} finally {
  await client.close();
}
