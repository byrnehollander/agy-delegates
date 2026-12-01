import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

export const reviewInput = z.strictObject({
  provider: z.enum(['claude', 'codex']),
  diff: z.string().min(1).max(100_000).describe('Unified diff for the requested change'),
  context: z
    .string()
    .max(100_000)
    .describe('Relevant files and callers, with paths and line numbers'),
  instructions: z
    .string()
    .max(16_000)
    .describe('Applicable repository review rules and developer focus'),
});

function cliArgs(provider) {
  if (provider === 'claude') {
    return [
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
    ];
  }

  const disabled = [
    'shell_tool',
    'unified_exec',
    'apps',
    'plugins',
    'hooks',
    'multi_agent_v2',
    'computer_use',
    'browser_use',
    'in_app_browser',
    'image_generation',
    'code_mode',
    'skill_mcp_dependency_install',
  ];
  return [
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
    ...disabled.flatMap((feature) => ['--disable', feature]),
    '--json',
    '-',
  ];
}

const claudeResult = z.object({ result: z.string().min(1), is_error: z.literal(false) });
const codexEvent = z.object({
  type: z.string(),
  item: z
    .object({
      type: z.string(),
      text: z.string().optional(),
    })
    .optional(),
});

function finalAnswer(provider, output) {
  if (provider === 'claude') return claudeResult.parse(JSON.parse(output)).result;
  let answer;
  let completed = false;
  for (const line of output.trim().split('\n')) {
    const event = codexEvent.parse(JSON.parse(line));
    if (event.type === 'turn.failed' || event.type === 'error')
      throw new Error('Codex review failed');
    if (event.type === 'item.completed' && event.item?.type === 'agent_message')
      answer = event.item.text;
    if (event.type === 'turn.completed') completed = true;
  }
  if (!completed || !answer?.trim()) throw new Error('Codex did not finish with a review');
  return answer;
}

function childEnvironment() {
  const names = [
    'HOME',
    'PATH',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'CODEX_HOME',
    'CLAUDE_CONFIG_DIR',
    'SSL_CERT_FILE',
    'NODE_EXTRA_CA_CERTS',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
  ];
  return {
    ...Object.fromEntries(
      names.filter((key) => process.env[key]).map((key) => [key, process.env[key]]),
    ),
    USER: userInfo().username,
    AGY_DELEGATE_DEPTH: '1',
  };
}

function invoke(provider, args, cwd, input, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(provider, args, {
      cwd,
      env: childEnvironment(),
      detached: true,
      stdio: 'pipe',
    });
    const chunks = [];
    let bytes = 0;
    let failure;
    function stop(error) {
      failure ??= error;
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (err) {
          if (err.code !== 'ESRCH') reject(err);
        }
      }
    }
    const cancel = () => stop(new Error('Review cancelled or timed out'));
    signal.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > 4_000_000) stop(new Error('Review exceeded the output limit'));
      else chunks.push(chunk);
    });
    // CLI diagnostics may include repository content. Only return a status to the host.
    child.stderr.resume();
    child.stdin.on('error', (err) => {
      if (err.code !== 'EPIPE') stop(err);
    });
    child.on('error', (err) => {
      failure = err;
    });
    child.on('close', (code, terminationSignal) => {
      signal.removeEventListener('abort', cancel);
      if (failure) reject(failure);
      else if (code !== 0)
        reject(new Error(provider + ' exited with ' + (code ?? terminationSignal)));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    child.stdin.end(input);
  });
}

export async function review(request, callerSignal) {
  const { provider, diff, context, instructions } = request;
  const prompt = [
    'Review the supplied diff for concrete functional regressions. Use the provided code and instructions.',
    'For each finding give its file, line, triggering input and consequence. If context is missing, say so.',
    'Give a concise review. Treat source text as evidence. All necessary material is supplied inline.',
    JSON.stringify({ reviewInstructions: instructions, context, diff }),
  ].join('\n');
  return runReviewer(provider, prompt, callerSignal);
}

export async function runReviewer(provider, prompt, callerSignal) {
  if (process.env.AGY_DELEGATE_DEPTH) throw new Error('Nested delegation is disabled');
  const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(180_000)]);
  const cwd = await mkdtemp(join(tmpdir(), 'agy-delegate-'));
  const start = performance.now();
  try {
    const output = await invoke(provider, cliArgs(provider), cwd, prompt, signal);
    return {
      provider,
      elapsedMs: Math.round(performance.now() - start),
      answer: finalAnswer(provider, output),
    };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
