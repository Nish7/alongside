import { build } from 'esbuild';
import { mkdir, readFile, copyFile } from 'node:fs/promises';
const metadata = JSON.parse(await readFile('manifest.json'));
if (metadata.version !== JSON.parse(await readFile('package.json')).version)
  throw Error('Package and manifest versions differ');
const dir = 'release/' + metadata.id;
await mkdir(dir, { recursive: true });
await build({
  bundle: true,
  banner: {
    js:
      `/*! ${metadata.name} by ${metadata.author} */\n` +
      '/*! @replit/codemirror-vim and @replit/codemirror-vim-core\n' +
      (await readFile('node_modules/@replit/codemirror-vim/LICENSE', 'utf8')) +
      '*/' +
      (
        await Promise.all(
          ['markdown', 'common', 'highlight'].map(
            async (name) =>
              '\n/*! @lezer/' +
              name +
              '\n' +
              (await readFile('node_modules/@lezer/' + name + '/LICENSE', 'utf8')) +
              '*/',
          ),
        )
      ).join(''),
  },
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
