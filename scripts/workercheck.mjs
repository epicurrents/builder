/**
 * Verify that no package an edition consumes resolves a URL against `import.meta.url` in its built output.
 *
 * Every package carries its workers inlined in `dist/` (`?worker&inline`), so the edition bundle constructs them from
 * a Blob. A package that publishes `new Worker(new URL('../workers/x', import.meta.url))` instead leaves the
 * specifier for whichever bundler runs last, and bundlers disagree about it. Rollup rewrites the construct into an
 * emitted worker; Rolldown substitutes `{}` for `import.meta` in a non-module output and logs `EMPTY_IMPORT_META`, so
 * an unresolved relative URL throws `Invalid URL` when the worker starts. Both builds succeed. This check makes the
 * construct fail the edition build whatever the bundler.
 *
 * The standalone `umd/` bundles are left out: they are the separate worker files a host serves when it cannot allow
 * `blob:` workers, and nothing bundles them again. The packages in `SEPARATE_WORKER_FILES` keep their workers as
 * files on purpose.
 *
 * Run standalone with `node scripts/workercheck.mjs`; the edition build runs it before bundling.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import fs from 'fs'
import path from 'path'
import { rootDir } from './env.mjs'

/**
 * Packages whose workers are separate files resolved against the module. The ONNX runtime fetches its WebAssembly at
 * run time from a path the host supplies, and inlining the workers would carry 24 MB of base64 in each bundle.
 */
export const SEPARATE_WORKER_FILES = new Set(['onnx-models', 'onnx-service'])

/** `new URL(<anything>, import.meta.url)`, across line breaks. */
const MODULE_RELATIVE_URL = /new\s+URL\(\s*[^()]*?,\s*import\.meta\.url\s*\)/g

/**
 * Every `new URL(…, import.meta.url)` in a source, as written.
 * @param {string} source - JavaScript source.
 * @returns {string[]}
 */
export function findModuleRelativeUrls (source) {
    return source.match(MODULE_RELATIVE_URL) ?? []
}

/** Every `.js` and `.mjs` file under `dir`, relative to it. */
function scriptFiles (dir, prefix = '') {
    const files = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const relative = path.join(prefix, entry.name)
        if (entry.isDirectory()) {
            files.push(...scriptFiles(path.join(dir, entry.name), relative))
        } else if (/\.m?js$/.test(entry.name)) {
            files.push(relative)
        }
    }
    return files
}

/**
 * The module-relative URLs in the built `dist/` of every package under a scope directory.
 * @param {string} scopeDir - The directory holding the packages, e.g. `node_modules/@epicurrents`.
 * @param {Set<string>} allowed - Packages left out of the scan.
 * @returns {{ pkg: string, file: string, url: string }[]} - One entry per URL, the file relative to `dist/`.
 */
export function scanPackages (scopeDir, allowed = SEPARATE_WORKER_FILES) {
    const found = []
    if (!fs.existsSync(scopeDir)) {
        return found
    }
    for (const pkg of fs.readdirSync(scopeDir).sort()) {
        const distDir = path.join(scopeDir, pkg, 'dist')
        if (allowed.has(pkg) || !fs.existsSync(distDir)) {
            continue
        }
        for (const file of scriptFiles(distDir).sort()) {
            for (const url of findModuleRelativeUrls(fs.readFileSync(path.join(distDir, file), 'utf8'))) {
                found.push({ file, pkg, url })
            }
        }
    }
    return found
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
    const found = scanPackages(path.join(rootDir, 'node_modules', '@epicurrents'))
    if (found.length) {
        console.error('✗ Built packages resolve URLs against import.meta.url, which the edition bundle cannot keep:')
        for (const { file, pkg, url } of found) {
            console.error(`    @epicurrents/${pkg}  dist/${file}  ${url.replace(/\s+/g, ' ')}`)
        }
        console.error(
            `\nImport the worker with \`?worker&inline\` and construct it from the imported class. A package that ` +
            `must keep its workers as files goes in SEPARATE_WORKER_FILES in scripts/workercheck.mjs, with the reason.`
        )
        process.exit(1)
    }
    console.info('✓ No built package resolves a URL against import.meta.url.')
}
