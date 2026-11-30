import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const versionedFiles = ['/style.css', '/app.js'];
const assetRevisions = await Promise.all(versionedFiles.map(async path => {
  const data = await readFile(`public${path}`);
  return [path, createHash('sha256').update(data).digest('hex').slice(0, 12)];
}));

const assets = {
  name: 'bancada-assets',
  setup(builder) {
    builder.onResolve({ filter: /^bancada-(asset|binary):/ }, ({ path }) => {
      const [type, file] = path.split(':');
      return { path: file, namespace: type };
    });
    builder.onLoad({ filter: /.*/, namespace: 'bancada-asset' }, async ({ path }) => {
      let contents = await readFile(path, 'utf8');
      if (path === 'public/index.html') {
        for (const [asset, revision] of assetRevisions) contents = contents.replace(`"${asset}"`, `"${asset}?v=${revision}"`);
      }
      return { contents, loader: 'text' };
    });
    builder.onLoad({ filter: /.*/, namespace: 'bancada-binary' }, async ({ path }) => ({
      contents: await readFile(path), loader: 'binary'
    }));
  }
};

await build({
  entryPoints: ['worker.mjs'], outfile: 'dist/server/index.js', bundle: true, format: 'esm',
  platform: 'browser', target: 'es2024', minify: true, legalComments: 'inline', plugins: [assets]
});
await mkdir('dist/.openai', { recursive: true });
await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
