import { build } from 'esbuild';
import { mkdir, readFile, copyFile } from 'node:fs/promises';
const metadata = JSON.parse(await readFile('manifest.json'));
if (metadata.version !== JSON.parse(await readFile('package.json')).version)
  throw Error('Package and manifest versions differ');
const dir = 'release/' + metadata.id;
await mkdir(dir, { recursive: true });
await build({
  bundle: true,
  entryPoints: ['src/plugin.ts'],
  format: 'cjs',
  platform: 'browser',
  outfile: dir + '/main.js',
  external: ['obsidian', '@codemirror/*'],
  target: 'chrome120',
  legalComments: 'inline',
});
for (const asset of ['styles.css', 'manifest.json', 'LICENSE'])
  await copyFile(asset, dir + '/' + asset);
