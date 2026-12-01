#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const args = process.argv.slice(2);
const bin = process.argv[1];
let prompt = '';
for await (const data of process.stdin) prompt += data;
const report = JSON.stringify({
  prompt,
  args,
  cwd: process.cwd(),
  depth: process.env.AGY_DELEGATE_DEPTH,
  inheritedKey: Boolean(process.env.ANTHROPIC_API_KEY),
});
if (prompt.includes('wait-for-cancel')) {
  const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 10000)'], {
    stdio: 'ignore',
  });
  writeFileSync(join(dirname(bin), 'running.json'), JSON.stringify([process.pid, worker.pid]));
  setInterval(() => {}, 10000);
} else if (prompt.includes('incomplete-response')) {
  console.log(JSON.stringify({ type: 'thread.started' }));
} else if (basename(bin) === 'claude') {
  console.log(JSON.stringify({ result: report, is_error: false }));
} else {
  console.log(
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: report } }),
  );
  console.log(JSON.stringify({ type: 'turn.completed' }));
}
