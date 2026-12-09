/**
 * The root lock is written for the public workspace alone, whatever else the working tree holds.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { lockPublic, nestedWorkspaceCopies, publicWorkspaceDirs, stageLockTree } from '../lock.mjs'

const registry = new Map([
    ['util', { packages: [{ name: 'scoped-event-log' }], repository: 'https://example.invalid' }],
    ['epicurrents', {
        packages: [
            { name: 'core' },
            { name: 'meg-module', public: false },
            { name: 'big-viewer', external: true },
            { name: 'edf-reader' },
        ],
        repository: 'https://example.invalid',
    }],
    ['interface', { name: 'interface', rename: true, repository: 'https://example.invalid' }],
])

let root = ''

/** Write `data` as JSON to `file` under the root, creating its directory. */
const writeJson = (file, data) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), JSON.stringify(data, null, 4) + '\n')
}

/** A workspace of the registry above, every member on disk, the private one included. */
const writeWorkspace = () => {
    writeJson('package.json', {
        name: 'builder-fixture',
        private: true,
        workspaces: ['util/*', 'epicurrents/*', 'interface'],
    })
    writeJson('util/scoped-event-log/package.json', { name: 'scoped-event-log', version: '1.0.0' })
    writeJson('epicurrents/core/package.json', { name: '@epicurrents/core', version: '2.5.0' })
    writeJson('epicurrents/meg-module/package.json', {
        name: '@epicurrents/meg-module',
        version: '0.1.0',
        dependencies: { '@epicurrents/core': '^2.5.0' },
    })
    writeJson('epicurrents/edf-reader/package.json', {
        name: '@epicurrents/edf-reader',
        version: '1.2.0',
        dependencies: { '@epicurrents/core': '^2.5.0' },
    })
    writeJson('interface/package.json', { name: '@epicurrents/interface', version: '1.0.0' })
}

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-lock-'))
})

afterEach(() => {
    fs.rmSync(root, { force: true, recursive: true })
})

describe('the public workspace', () => {
    it('names every public package and leaves out the private and the external', () => {
        assert.deepEqual(publicWorkspaceDirs(registry), [
            'util/scoped-event-log',
            'epicurrents/core',
            'epicurrents/edf-reader',
            'interface',
        ])
    })
})

describe('staging the lock tree', () => {
    it('copies the root manifest, the lock and each public package manifest, and nothing else', () => {
        writeWorkspace()
        writeJson('package-lock.json', { lockfileVersion: 3 })
        fs.writeFileSync(path.join(root, 'epicurrents/core/index.js'), '')
        const dest = path.join(root, 'staged')
        stageLockTree(root, dest, publicWorkspaceDirs(registry))
        assert.ok(fs.existsSync(path.join(dest, 'package.json')))
        assert.ok(fs.existsSync(path.join(dest, 'package-lock.json')))
        assert.ok(fs.existsSync(path.join(dest, 'epicurrents/edf-reader/package.json')))
        assert.ok(!fs.existsSync(path.join(dest, 'epicurrents/meg-module')))
        assert.ok(!fs.existsSync(path.join(dest, 'epicurrents/core/index.js')))
    })

    it('refuses when a public package is not on disk', () => {
        writeWorkspace()
        fs.rmSync(path.join(root, 'epicurrents/edf-reader'), { recursive: true })
        assert.throws(
            () => stageLockTree(root, path.join(root, 'staged'), publicWorkspaceDirs(registry)),
            /epicurrents\/edf-reader/,
        )
    })
})

describe('writing the lock', () => {
    it('describes the public members only, though the private one is on disk', () => {
        writeWorkspace()
        const { changed } = lockPublic(root, { registry })
        assert.equal(changed, true)
        const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
        assert.ok(lock.packages['epicurrents/edf-reader'])
        assert.ok(lock.packages['interface'])
        assert.equal(lock.packages['epicurrents/meg-module'], undefined)
        assert.equal(lock.packages['node_modules/@epicurrents/meg-module'], undefined)
    })

    it('drops the private member from a lock an install in the wider tree wrote', () => {
        writeWorkspace()
        const wide = new Map(registry)
        wide.set('epicurrents', {
            ...registry.get('epicurrents'),
            packages: registry.get('epicurrents').packages.map(pkg => ({ ...pkg, public: true })),
        })
        lockPublic(root, { registry: wide })
        const before = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
        assert.ok(before.packages['epicurrents/meg-module'])
        const { changed } = lockPublic(root, { registry })
        assert.equal(changed, true)
        const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
        assert.equal(lock.packages['epicurrents/meg-module'], undefined)
        assert.equal(lock.packages['node_modules/@epicurrents/meg-module'], undefined)
        assert.ok(lock.packages['epicurrents/edf-reader'])
    })

    it('reports a current lock as unchanged and leaves it alone', () => {
        writeWorkspace()
        lockPublic(root, { registry })
        const before = fs.statSync(path.join(root, 'package-lock.json')).mtimeMs
        const { changed } = lockPublic(root, { registry })
        assert.equal(changed, false)
        assert.equal(fs.statSync(path.join(root, 'package-lock.json')).mtimeMs, before)
    })

    it('in check mode reports a stale lock without writing it', () => {
        writeWorkspace()
        lockPublic(root, { registry })
        writeJson('epicurrents/edf-reader/package.json', { name: '@epicurrents/edf-reader', version: '1.3.0' })
        const stale = fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')
        const { changed } = lockPublic(root, { check: true, registry })
        assert.equal(changed, true)
        assert.equal(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'), stale)
    })
})

describe('nested copies of workspace packages', () => {
    const lock = nested => ({
        packages: {
            '': { name: 'builder-fixture' },
            'epicurrents/core': { name: '@epicurrents/core', version: '3.0.0' },
            'epicurrents/edf-reader': { name: '@epicurrents/edf-reader', version: '1.2.0' },
            'node_modules/@epicurrents/core': { link: true, resolved: 'epicurrents/core' },
            'node_modules/@epicurrents/edf-reader': { link: true, resolved: 'epicurrents/edf-reader' },
            'node_modules/scoped-event-log': { link: true, resolved: 'util/scoped-event-log' },
            'node_modules/vite': { version: '7.3.1' },
            'epicurrents/edf-reader/node_modules/vite': { version: '6.0.0' },
            ...nested,
        },
    })

    it('finds none where every workspace package is only linked', () => {
        assert.deepEqual(nestedWorkspaceCopies(lock({})), [])
    })

    it('finds a registry copy inside a workspace member or an installed package', () => {
        assert.deepEqual(nestedWorkspaceCopies(lock({
            'node_modules/some-plugin/node_modules/scoped-event-log': { version: '1.0.0' },
            'epicurrents/edf-reader/node_modules/@epicurrents/core': { version: '2.5.0' },
        })), [
            'epicurrents/edf-reader/node_modules/@epicurrents/core',
            'node_modules/some-plugin/node_modules/scoped-event-log',
        ])
    })

    it('does not take a package whose name ends like a workspace package for one', () => {
        assert.deepEqual(nestedWorkspaceCopies(lock({
            'epicurrents/edf-reader/node_modules/not-scoped-event-log': { version: '1.0.0' },
        })), [])
    })
})
