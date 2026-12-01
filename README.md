# agy-delegates

Get a second opinion on a code change from Claude Code or Codex without leaving Antigravity CLI.

You ask Antigravity something like "have Codex review my staged changes". Antigravity collects the diff, the surrounding code and your repository's review rules. It sends that packet to the CLI you named, then checks the returned findings against your checkout before it reports them. The raw review stays in the tool result.

This is a personal project. It is not affiliated with Google, Anthropic or OpenAI. It is tested on macOS with Claude Code 2.1.333 and Codex CLI 0.172.0.

Reviews run on the subscription behind your own CLI sign-in: your Claude plan from Anthropic for Claude Code, or your ChatGPT plan for Codex. They don't use your Antigravity model quota.

## Requirements

- Node.js 22 or later, on the PATH that Antigravity uses
- Antigravity CLI
- Claude Code, Codex, or both, signed in. Check with `claude auth status` or `codex login status`. You need only the one you use.

## Install

```sh
agy plugin install https://github.com/byrnehollander/agy-delegates
```

To upgrade, run `agy plugin uninstall agy-delegates`, then install again.

## Use

Start a new Antigravity session in your repository and ask, for example:

- "Have Codex review my staged changes."
- "Use Claude Code to review this branch against main and check the findings against the callers."

If you don't name a provider, Antigravity asks which one may receive the code. Antigravity also asks you to approve the tool call, unless you have allowed it.

## What is sent where

- Claude Code reviews go to Anthropic. Codex reviews go to OpenAI. Each review runs under that CLI's signed-in account and uses its plan limits.
- The reviewer receives only the packet that Antigravity builds: the diff, selected context and instructions, up to 100,000 characters each for diff and context. Antigravity is told to leave out secrets, but you are responsible for what you ask it to review.
- `--no-session-persistence` (Claude Code) and `--ephemeral` (Codex) stop the CLIs from saving local transcripts. They do not change what the vendor keeps. Your account's settings control that.
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and other API keys are not passed to the CLIs. The plugin uses the CLI's own sign-in.

## How the reviewer is restricted

- **Claude Code**: no tools (`--tools ""`), safe mode, restricted mode, no MCP servers, and permission prompts denied.
- **Codex**: read-only sandbox, user config ignored, no MCP servers, no web search. Shell, image viewing, apps, plugins, browser and sub-agent features are turned off.
- Each review runs in a new empty temporary directory, with a short allowlist of environment variables.
- Cancelling, disconnecting or the 3-minute timeout stops the CLI and its child processes.

These limits come from CLI flags, so a CLI upgrade can change what they cover. After you upgrade a CLI, run the access probe below.

## Development

```sh
npm ci
npm test          # fake CLIs; also fails if server.cjs is out of date
npm run build     # rebuild server.cjs and THIRD_PARTY_NOTICES.md after changing src/
npm run validate  # Antigravity's plugin validator
```

`server.cjs` is committed so the plugin runs from a GitHub install with no npm step. Run `npm run build` and commit the result whenever `src/` changes. Bump `version` in `plugin.json` for each release so Antigravity sees the update.

Two live checks use your real accounts:

- `node test/access-probe.mjs` asks each CLI to edit a marker file and list its tools. It passes when the file is unchanged and no shell, posting or delegation tools are reported.
- `node test/replay.mjs /path/to/p-limit` replays the review of [p-limit PR 98](https://github.com/sindresorhus/p-limit/pull/98). It sends the original diff and source. The bug it introduced was fixed later in commit 9df0d27.

## License

MIT. `server.cjs` bundles third-party packages. Their licenses are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
