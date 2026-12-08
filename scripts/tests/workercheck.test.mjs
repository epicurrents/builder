/**
 * The edition build refuses a package whose built output resolves a URL against `import.meta.url`, which the bundler
 * that runs last decides the meaning of, and passes one that carries its worker inlined.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { findModuleRelativeUrls, scanPackages } from '../workercheck.mjs'

describe('module-relative URLs in a source', () => {
    it('finds a worker constructed from a URL relative to the module', () => {
        const source = 'const w = new Worker(new URL("../workers/edf.worker", import.meta.url), { type: "module" })'
        assert.deepEqual(findModuleRelativeUrls(source), ['new URL("../workers/edf.worker", import.meta.url)'])
    })

    it('finds one spread over lines, as a bundler prints it', () => {
        const source = 'new Worker(\n  new URL(\n    WORKER_PATH,\n    import.meta.url\n  )\n)'
        assert.equal(findModuleRelativeUrls(source).length, 1)
    })

    it('passes an inlined worker and import.meta.url read for another purpose', () => {
        const source = [
            'new Worker(URL.createObjectURL(blob))',
            'new Blob(["URL.revokeObjectURL(import.meta.url);", js])',
            'new Worker("data:text/javascript;charset=utf-8," + encodeURIComponent(js))',
        ].join('\n')
        assert.deepEqual(findModuleRelativeUrls(source), [])
    })
})

describe('the packages an edition consumes', () => {
    let scope = ''

    /** Write `source` as `file` under the package's `dist/`. */
    const writeDist = (pkg, file, source) => {
        const target = path.join(scope, pkg, 'dist', file)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, source)
    }

    beforeEach(() => {
        scope = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-workercheck-'))
    })

    afterEach(() => {
        fs.rmSync(scope, { force: true, recursive: true })
    })

    it('names the package and file holding a module-relative URL', () => {
        writeDist('edf-reader', 'reader/EdfReader.js', 'new Worker(new URL("../w.js", import.meta.url))')
        writeDist('core', 'index.js', 'new Worker(URL.createObjectURL(blob))')
        const found = scanPackages(scope)
        assert.deepEqual(found.map(f => [f.pkg, f.file]), [['edf-reader', path.join('reader', 'EdfReader.js')]])
    })

    it('leaves out the standalone bundles and the packages allowed their own worker files', () => {
        fs.mkdirSync(path.join(scope, 'edf-reader', 'umd'), { recursive: true })
        fs.writeFileSync(path.join(scope, 'edf-reader', 'umd', 'w.js'), 'new URL("./x", import.meta.url)')
        writeDist('onnx-service', 'GenericOnnxService.js', 'new Worker(new URL(WORKER_PATH, import.meta.url))')
        assert.deepEqual(scanPackages(scope, new Set(['onnx-service'])), [])
    })
})
