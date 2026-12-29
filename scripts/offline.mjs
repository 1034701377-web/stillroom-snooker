/**
 * Build one file that can run directly from disk. Keep both background workers
 * and their simulation code distinct from the main thread (as in Vite).
 */
import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

const outdir = 'output/offline'
const [page, mark, credits] = await Promise.all([
  readFile('index.html', 'utf8'),
  readFile('public/mark.svg'),
  readFile('public/licenses.txt', 'utf8')
])

const compiler = { bundle: true, minify: true, write: false, target: ['es2020', 'safari15'], legalComments: 'inline' }
const asBlob = (data, type) => `URL.createObjectURL(new Blob([${JSON.stringify(data)}], {type: '${type}'}))`
const workers = new Set()
const portable = {
  name: 'portable',
  setup(builder) {
    // Keep the offline entry independent of which module creates a worker
    // or presents the credits, so moving a controller cannot drop either.
    builder.onLoad({ filter: /[\\/]src[\\/].*\.ts$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8')
      if (!source.includes('new Worker(') && !source.includes('href="/licenses.txt"')) return
      const worker = source.match(/new Worker\(new URL\('([^']+\.ts)', import\.meta\.url\), \{ type: 'module' \}\)/)
      if (worker) {
        const entry = resolve(dirname(path), worker[1])
        // file: documents can have opaque origins. Classic workers from
        // self-contained blobs avoid module fetches from that origin.
        const result = await build({ ...compiler, entryPoints: [entry], format: 'iife' })
        const url = asBlob(result.outputFiles[0].text, 'text/javascript')
        // Reuse the URL for subsequent shots until the document unloads.
        source = `const workerURL = ${url}\n` + source.replace(worker[0], 'new Worker(workerURL)')
        workers.add(entry)
      }
      if (source.includes('href="/licenses.txt"')) {
        const url = asBlob(credits, 'text/plain;charset=utf-8')
        source = `const creditsURL = ${url}\n` + source.replace('href="/licenses.txt"', 'href="${creditsURL}"')
      }
      return { contents: source, loader: 'ts' }
    })
  }
}

const { outputFiles } = await build({
  ...compiler,
  entryPoints: ['src/main.ts', 'src/ui/style.css'],
  format: 'esm', outdir,
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl' },
  plugins: [portable]
})
const script = outputFiles.find(f => f.path.endsWith('.js'))?.text
const style = outputFiles.find(f => f.path.endsWith('.css'))?.text
if (!script || !style || outputFiles.length !== 2 || workers.size !== 2) throw new Error('Incomplete offline bundle')

const html = page
  .replace('<title>Stillroom · Snooker</title>', '<title>Stillroom · Snooker · Offline</title>')
  .replace(/\s*<button data-do="private">Private Room<\/button>/, '')
  .replaceAll('/mark.svg', 'data:image/svg+xml;base64,' + mark.toString('base64'))
  .replace('<link rel="stylesheet" href="/src/ui/style.css">', () => `<style>${style}</style>`)
  .replace('<script type="module" src="/src/main.ts"></script>', () => `<script type="module">${script}</script>`)
if (/((?:src|href)="\/|<button data-do="private")/.test(html) || /<\/script/i.test(script)) {
  throw new Error('Unexpected asset link or embedded script terminator')
}
await mkdir(outdir, { recursive: true })
const path = outdir + '/Stillroom.html'
await writeFile(path, html)
console.log(path, Math.ceil(Buffer.byteLength(html) / 1024), 'KiB')
