import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { review, reviewInput } from './review.mjs';

const server = new McpServer({ name: 'agy-delegates', version: '0.1.0' });
server.registerTool(
  'review_diff',
  {
    description:
      'Send a selected diff and context to the chosen vendor CLI for a second opinion. Verify the returned findings against the checkout.',
    inputSchema: reviewInput,
  },
  async (request, { signal }) => {
    const result = await review(request, signal);
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  },
);
server.connect(new StdioServerTransport()).catch(() => {
  process.exitCode = 1;
});
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => server.close());
process.stdin.once('end', () => server.close());
