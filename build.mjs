import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = dirname(fileURLToPath(import.meta.url));

// Bundles the MCP server into one committed file, so the plugin runs straight
// from a GitHub install with no npm step.
export async function bundle(outfile) {
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ['src/server.mjs'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile,
    metafile: true,
  });
  return metafile;
}

// The bundle contains third-party code, so ship its license texts next to it.
async function writeNotices(metafile) {
  const packages = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const matches = [...input.matchAll(/node_modules\/((?:@[^/]+\/)?[^/]+)\//g)];
    if (matches.length) packages.add(input.slice(0, matches.at(-1).index) + 'node_modules/' + matches.at(-1)[1]);
  }
  const sections = [];
  for (const dir of [...packages].sort()) {
    const { name, version, license } = JSON.parse(await readFile(join(root, dir, 'package.json'), 'utf8'));
    const licenseFile = (await readdir(join(root, dir))).find((file) => /^licen[cs]e/i.test(file));
    const text = licenseFile ? await readFile(join(root, dir, licenseFile), 'utf8') : `License: ${license}`;
    sections.push(`## ${name} ${version} (${license})\n\n\`\`\`text\n${text.trim()}\n\`\`\``);
  }
  await writeFile(
    join(root, 'THIRD_PARTY_NOTICES.md'),
    `# Third-party notices\n\n\`server.cjs\` bundles the following packages.\n\n${sections.join('\n\n')}\n`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeNotices(await bundle(join(root, 'server.cjs')));
}
