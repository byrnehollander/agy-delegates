---
name: delegate-review
description: Review the current diff with Claude Code or Codex when the developer asks for that provider's second opinion.
---

Use the provider the developer chose. When the choice is open, ask which provider may receive the code. The review runs with the selected CLI's local sign-in.

Collect the actual diff for the requested scope, including staged or new files when relevant. Include the applicable repo review instructions and the smallest surrounding code or callers that explain the change. Keep credentials and patient data out of the review. If it exceeds the tool's input limit, select a coherent file or behavior and disclose the reduced scope.

Call review_diff with the diff, context, and review instructions. The helper receives only the supplied review material as its brief. Inspect the cited lines and callers in the checkout before reporting each finding. Explain its consequence, distinguish confirmed findings from unresolved disagreements, and give your own conclusion. The original response is in the tool result.
