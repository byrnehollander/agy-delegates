#!/usr/bin/env node
// Stands in for `claude` and `codex`. The prompt text picks the behavior, because
// the server passes the CLIs only an allowlisted environment.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const args = process.argv.slice(2);
const bin = process.argv[1];
const provider = basename(bin);
let prompt = '';
for await (const data of process.stdin) prompt += data;
const report = JSON.stringify({
  prompt,
  args,
  cwd: process.cwd(),
  depth: process.env.AGY_DELEGATE_DEPTH,
  inheritedKey: Boolean(process.env.ANTHROPIC_API_KEY),
});
const line = (event) => console.log(JSON.stringify(event));

if (prompt.includes('wait-for-cancel')) {
  const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 10000)'], {
    stdio: 'ignore',
  });
  writeFileSync(join(dirname(bin), 'running.json'), JSON.stringify([process.pid, worker.pid]));
  setInterval(() => {}, 10000);
} else if (prompt.includes('incomplete-response')) {
  line({ type: 'thread.started' });
} else if (prompt.includes('signed-out')) {
  line({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' });
  process.exitCode = 1;
} else if (prompt.includes('turn-failed')) {
  line({ type: 'turn.failed', error: { message: 'usage limit reached' } });
  process.exitCode = 1;
} else if (provider === 'claude') {
  line({ type: 'result', result: report, is_error: false });
} else {
  if (prompt.includes('transient-error')) line({ type: 'error', message: 'Reconnecting... 1/5' });
  line({ type: 'item.completed', item: { type: 'agent_message', text: report } });
  console.log('');
  line({ type: 'turn.completed' });
}
