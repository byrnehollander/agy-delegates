import { cp, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

const out = 'dist/agy-delegates';
await mkdir(out, { recursive: true });
for (const path of ['plugin.json', 'mcp_config.json', 'skills', 'README.md']) {
  await cp(path, out + '/' + path, { recursive: true });
}
await build({
  entryPoints: ['src/server.mjs'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: out + '/server.cjs',
});
