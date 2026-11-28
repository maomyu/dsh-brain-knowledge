import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const result = await build({
  entryPoints: ['src/client.jsx'],
  bundle: true,
  format: 'cjs',
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  outdir: 'dist',
  platform: 'browser',
  target: 'es2022',
  // Keep JS minified, but not CSS-module names: minified local names (.vr, .md, .t …) are
  // global in the shared page and clash with other plugins. Readable local names carry the file name.
  minifyWhitespace: process.env.BRAIN_BENCH_UNMINIFIED !== '1',
  minifySyntax: process.env.BRAIN_BENCH_UNMINIFIED !== '1',
  minifyIdentifiers: false,
  keepNames: true,
  external: ['react', 'react-dom'],
  loader: { '.css': 'text', '.module.css': 'local-css' },
  alias: {
    '@deepseek-ai/dsh-client-ui-primitives': './src/primitives.jsx',
    '@deepseek-ai/dsh-util-crypto': './src/primitives.jsx',
  },
  plugins: [{
    name: 'offline-document-renderers',
    setup(builder) {
      builder.onResolve({ filter: /\?raw$/ }, ({ path }) => ({
        path: fileURLToPath(import.meta.resolve(path.slice(0, -4))), namespace: 'raw-document',
      }))
      builder.onLoad({ filter: /.*/, namespace: 'raw-document' }, async ({ path }) => {
        // A blob-based offline reader cannot resolve docx-preview's bare JSZip import.
        const contents = path.endsWith('/docx-preview.mjs')
          ? (await build({ entryPoints: [path], bundle: true, write: false, platform: 'browser',
            format: 'esm', target: 'es2022', minify: true, legalComments: 'inline' })).outputFiles[0].text
          : await readFile(path, 'utf8')
        return { contents, loader: 'text' }
      })
    },
  }],
  inject: ['src/react-runtime.js'],
  legalComments: 'none',
  write: false,
})
await mkdir('dist', { recursive: true })
await writeFile('dist/client.js', [
  "window.__ModuleLoader__.load({ id: 'dsh-brain-knowledge', factory(require) {",
  'const module = { exports: {} }; let exports = module.exports;',
  'const workflowStyles = ' + JSON.stringify(result.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '') + ';',
  result.outputFiles.find(file => file.path.endsWith('.js')).text,
  'return module.exports;',
  '} });',
].join('\n'))
