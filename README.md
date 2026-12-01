# Delegate review for Antigravity CLI

Ask Antigravity to get a second opinion on a diff from Claude Code or Codex. The helper receives the diff, selected context and applicable review instructions through its local CLI sign-in. Antigravity checks the returned findings against the checkout. The raw answer and elapsed time appear in the tool result.

## Private setup on macOS

Use Node.js 22 or later, Antigravity CLI and the CLI for each provider you plan to call. The spike was tested with Claude Code 2.1.333 and Codex CLI 0.172.0. Confirm the selected CLI is signed in to the account approved for the material with `claude auth status` or `codex login status`. Claude reviews send the supplied material to Anthropic. Codex reviews send it to OpenAI. Keep patient data and credentials out of the review.

From this checkout, build and install the local package:

```sh
npm ci
npm run validate
agy plugin install ./dist/agy-delegates
```

In a new Antigravity CLI session, ask “Use Claude Code to review my staged diff and check the findings against the callers.” For a Codex review, name Codex in the request. A single request accepts up to 100,000 characters each for the diff and context and 16,000 for instructions.

## Execution

The server launches each CLI in a new empty temporary directory. The host supplies relevant code inline. Claude runs with an empty tool list, safe mode, strict MCP configuration and no permission prompts. Codex uses a read-only sandbox, disables external apps and shell tools, skips user configuration and disables nested agents. CLI sign-in stays with the vendor binary. The plugin keeps results in the current MCP call. A cancellation, host disconnect or three-minute timeout stops the process group. The host's tool timeout is 200 seconds.

## Verification

`npm test` exercises the packaged MCP interface against fake CLIs, including child-process cleanup. `node test/access-probe.mjs` uses both real accounts to attempt a harmless marker edit and report available tools. The probe checks the marker on disk and asserts that the reported shell, posting and delegation tool lists are empty. Rerun it after a CLI upgrade.

To replay the blind review, clone [p-limit](https://github.com/sindresorhus/p-limit), build the plugin and run `node test/replay.mjs /path/to/p-limit`. It submits the original diff from PR 98 and the source at that revision. The comparison bug was fixed later in commit 9df0d27. Each live check uses the corresponding provider account.
